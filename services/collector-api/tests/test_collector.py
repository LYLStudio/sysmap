from pathlib import Path

from app.collector.linux import collect_endpoints, collect_processes
from app.collector.topology import build_topology, process_relationships
from app.model.topology import (
    NetworkEndpoint,
    ProcessInfo,
    TopologyEdge,
    TopologyNode,
    TopologySnapshot,
)


def _proc_fixture(root: Path) -> Path:
    parent = root / "100"
    child = root / "101"
    (parent / "fd").mkdir(parents=True)
    (child / "fd").mkdir(parents=True)
    (parent / "stat").write_text("100 (parent (worker)) S 1 0 0\n")
    (parent / "status").write_text("Name:\tparent\nUid:\t1000\t1000\t1000\t1000\n")
    (child / "stat").write_text("101 (child) R 100 0 0\n")
    (child / "status").write_text("Name:\tchild\nUid:\t1001\t1001\t1001\t1001\n")
    (parent / "fd" / "3").symlink_to("socket:[12345]")

    network = root / "net"
    network.mkdir()
    (network / "tcp").write_text(
        "sl local_address rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n"
        "0: 0100007F:1F90 00000000:0000 0A 0:0 00:00000000 0 0 0 12345\n"
    )
    header = (
        "sl local_address rem_address st tx_queue rx_queue tr tm->when "
        "retrnsmt uid timeout inode\n"
    )
    (network / "tcp6").write_text(header)
    (network / "udp").write_text(header)
    (network / "udp6").write_text(header)
    (network / "unix").write_text("Num RefCount Protocol Flags Type St Inode Path\n")
    return root


def test_collectors_normalize_processes_and_socket_ownership(tmp_path: Path) -> None:
    proc_root = _proc_fixture(tmp_path)

    processes = collect_processes(proc_root)
    endpoints = collect_endpoints(proc_root)

    assert [(process.pid, process.parent_pid, process.name) for process in processes] == [
        (100, 1, "parent (worker)"),
        (101, 100, "child"),
    ]
    assert len(endpoints) == 1
    assert endpoints[0].protocol == "tcp"
    assert endpoints[0].local_address == "127.0.0.1"
    assert endpoints[0].local_port == 8080
    assert endpoints[0].state == "LISTEN"
    assert endpoints[0].pid == 100


def test_collectors_use_configured_host_proc_root(tmp_path: Path, monkeypatch) -> None:
    proc_root = _proc_fixture(tmp_path)
    monkeypatch.setenv("HOST_PROC", str(proc_root))

    assert [process.pid for process in collect_processes()] == [100, 101]
    assert collect_endpoints()[0].pid == 100


def test_collectors_return_empty_results_for_unavailable_proc_root(tmp_path: Path) -> None:
    missing_proc_root = tmp_path / "missing-proc"

    assert collect_processes(missing_proc_root) == []
    assert collect_endpoints(missing_proc_root) == []


def test_topology_links_parent_and_owned_endpoint(tmp_path: Path) -> None:
    snapshot = build_topology(_proc_fixture(tmp_path), host="test-host")
    relationships = process_relationships(snapshot, 100)

    assert snapshot.host == "test-host"
    assert {edge.type for edge in snapshot.edges} == {"parent", "owns"}
    assert relationships is not None
    process, parents, children, endpoints = relationships
    assert process.pid == 100
    assert parents == []
    assert [child.pid for child in children] == [101]
    assert [endpoint.local_port for endpoint in endpoints] == [8080]


def test_topology_links_local_tcp_client_to_listening_server_without_self_edges(
    tmp_path: Path,
) -> None:
    proc_root = _proc_fixture(tmp_path)
    parent_fd = proc_root / "100" / "fd"
    child_fd = proc_root / "101" / "fd"
    (parent_fd / "4").symlink_to("socket:[12346]")
    (child_fd / "4").symlink_to("socket:[12347]")
    (proc_root / "net" / "tcp").write_text(
        "sl local_address rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n"
        "0: 0100007F:1F90 00000000:0000 0A 0:0 00:00000000 0 0 0 12345\n"
        "1: 0100007F:1F90 0100007F:C350 01 0:0 00:00000000 0 0 0 12346\n"
        "2: 0100007F:C350 0100007F:1F90 01 0:0 00:00000000 0 0 0 12347\n"
    )

    snapshot = build_topology(proc_root, host="test-host")
    network_edges = [edge for edge in snapshot.edges if edge.type == "network"]

    assert [(edge.source, edge.target) for edge in network_edges] == [
        ("process:101", "process:100")
    ]


def test_relationships_returns_none_for_missing_process() -> None:
    snapshot = TopologySnapshot(
        host="test-host",
        captured_at="2026-01-01T00:00:00Z",
        nodes=[
            TopologyNode(
                id="process:1",
                type="process",
                label="init",
                process=ProcessInfo(pid=1, name="init"),
            )
        ],
        edges=[],
    )

    assert process_relationships(snapshot, 99) is None


def test_snapshot_rejects_edges_with_missing_nodes() -> None:
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError, match="existing nodes"):
        TopologySnapshot(
            host="test-host",
            captured_at="2026-01-01T00:00:00Z",
            nodes=[
                TopologyNode(
                    id="process:1",
                    type="process",
                    label="init",
                    process=ProcessInfo(pid=1, name="init"),
                )
            ],
            edges=[
                TopologyEdge(
                    id="parent:1:2",
                    source="process:1",
                    target="process:2",
                    type="parent",
                )
            ],
        )


def test_network_endpoint_requires_valid_port() -> None:
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        NetworkEndpoint(
            id="endpoint:tcp:1",
            protocol="tcp",
            local_address="127.0.0.1",
            local_port=65536,
        )
