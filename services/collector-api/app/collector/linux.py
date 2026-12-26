import hashlib
import ipaddress
import os
import pwd
import re
import socket
from pathlib import Path

from app.model.topology import NetworkEndpoint, ProcessInfo

SOCKET_LINK = re.compile(r"socket:\[(\d+)]")
TCP_STATES = {
    "01": "ESTABLISHED",
    "02": "SYN_SENT",
    "03": "SYN_RECV",
    "04": "FIN_WAIT1",
    "05": "FIN_WAIT2",
    "06": "TIME_WAIT",
    "07": "CLOSE",
    "08": "CLOSE_WAIT",
    "09": "LAST_ACK",
    "0A": "LISTEN",
    "0B": "CLOSING",
    "0C": "NEW_SYN_RECV",
}


def host_proc_root() -> Path:
    return Path(os.environ.get("HOST_PROC") or "/proc")


def _proc_entries(proc_root: Path) -> list[Path]:
    try:
        return [entry for entry in proc_root.iterdir() if entry.name.isdecimal()]
    except OSError:
        return []


def _parse_stat(stat_text: str) -> tuple[str, int | None, str | None]:
    closing_paren = stat_text.rfind(")")
    if closing_paren < 0:
        raise ValueError("invalid proc stat")
    name = stat_text[stat_text.find("(") + 1 : closing_paren]
    fields = stat_text[closing_paren + 1 :].split()
    if len(fields) < 2:
        raise ValueError("invalid proc stat")
    try:
        parent_pid = int(fields[1])
    except ValueError:
        parent_pid = None
    return name, parent_pid, fields[0]


def _username(uid: int | None) -> str | None:
    if uid is None:
        return None
    try:
        return pwd.getpwuid(uid).pw_name
    except KeyError:
        return None


def collect_processes(proc_root: Path | None = None) -> list[ProcessInfo]:
    proc_root = proc_root or host_proc_root()
    processes: list[ProcessInfo] = []
    for entry in _proc_entries(proc_root):
        try:
            stat = (entry / "stat").read_text()
            name, parent_pid, state = _parse_stat(stat)
            try:
                status = (entry / "status").read_text()
                uid_line = next(line for line in status.splitlines() if line.startswith("Uid:"))
                uid = int(uid_line.split()[1])
            except (OSError, StopIteration, ValueError, IndexError):
                uid = None
            try:
                executable = str((entry / "exe").resolve(strict=True))
            except OSError:
                executable = None
            processes.append(
                ProcessInfo(
                    pid=int(entry.name),
                    parent_pid=parent_pid,
                    name=name or entry.name,
                    executable=executable,
                    uid=uid,
                    username=_username(uid),
                    state=state,
                )
            )
        except (OSError, ValueError):
            continue
    return sorted(processes, key=lambda process: process.pid)


def _decode_address(value: str, ipv6: bool) -> str:
    raw = bytes.fromhex(value)
    if ipv6:
        raw = b"".join(raw[index : index + 4][::-1] for index in range(0, 16, 4))
        return str(ipaddress.IPv6Address(raw))
    return str(ipaddress.IPv4Address(raw[::-1]))


def _read_socket_inodes(proc_root: Path) -> dict[int, set[int]]:
    owners: dict[int, set[int]] = {}
    for process_dir in _proc_entries(proc_root):
        try:
            descriptors = (process_dir / "fd").iterdir()
            for descriptor in descriptors:
                try:
                    target = descriptor.resolve(strict=False).name
                except OSError:
                    continue
                match = SOCKET_LINK.fullmatch(target)
                if match:
                    owners.setdefault(int(match.group(1)), set()).add(int(process_dir.name))
        except OSError:
            continue
    return owners


def _internet_sockets(proc_root: Path) -> list[tuple[int, str, str, int, str, int, str]]:
    sockets = []
    for filename, protocol, ipv6 in (
        ("tcp", "tcp", False),
        ("tcp6", "tcp", True),
        ("udp", "udp", False),
        ("udp6", "udp", True),
    ):
        try:
            rows = (proc_root / "net" / filename).read_text().splitlines()[1:]
        except OSError:
            continue
        for row in rows:
            columns = row.split()
            if len(columns) <= 9:
                continue
            try:
                local_address, local_hex_port = columns[1].split(":")
                remote_address, remote_hex_port = columns[2].split(":")
                sockets.append(
                    (
                        int(columns[9]),
                        protocol,
                        _decode_address(local_address, ipv6),
                        int(local_hex_port, 16),
                        _decode_address(remote_address, ipv6),
                        int(remote_hex_port, 16),
                        (
                            TCP_STATES.get(columns[3], columns[3])
                            if protocol == "tcp"
                            else {"01": "ESTABLISHED", "07": "UNCONNECTED"}.get(
                                columns[3], columns[3]
                            )
                        ),
                    )
                )
            except (ValueError, IndexError):
                continue
    return sockets


def _unix_sockets(proc_root: Path) -> list[tuple[int, str]]:
    try:
        rows = (proc_root / "net" / "unix").read_text().splitlines()[1:]
    except OSError:
        return []
    sockets = []
    for row in rows:
        columns = row.split(maxsplit=7)
        if len(columns) < 7:
            continue
        try:
            inode = int(columns[6])
        except ValueError:
            continue
        path = columns[7] if len(columns) > 7 else f"unix:{inode}"
        sockets.append((inode, path))
    return sockets


def collect_endpoints(proc_root: Path | None = None) -> list[NetworkEndpoint]:
    proc_root = proc_root or host_proc_root()
    owners = _read_socket_inodes(proc_root)
    socket_rows: dict[str, NetworkEndpoint] = {}

    for inode, protocol, local, local_port, remote, remote_port, state in _internet_sockets(
        proc_root
    ):
        for pid in sorted(owners.get(inode, set())) or [None]:
            owner = str(pid) if pid is not None else "unowned"
            identifier = f"endpoint:{protocol}:{inode}:{owner}"
            if inode == 0:
                fingerprint = "\x00".join(
                    (protocol, local, str(local_port), remote, str(remote_port), state, owner)
                )
                suffix = hashlib.sha256(fingerprint.encode()).hexdigest()[:12]
                identifier = f"{identifier}:{suffix}"
            endpoint = NetworkEndpoint(
                id=identifier,
                protocol=protocol,
                local_address=local,
                local_port=local_port,
                remote_address=remote,
                remote_port=remote_port,
                state=state,
                pid=pid,
            )
            socket_rows[endpoint.id] = endpoint

    for inode, path in _unix_sockets(proc_root):
        for pid in sorted(owners.get(inode, set())) or [None]:
            endpoint = NetworkEndpoint(
                id=f"endpoint:unix:{inode}:{pid if pid is not None else 'unowned'}",
                protocol="unix",
                local_address=path,
                pid=pid,
            )
            socket_rows[endpoint.id] = endpoint

    return sorted(socket_rows.values(), key=lambda endpoint: endpoint.id)


def host_name() -> str:
    return socket.gethostname()
