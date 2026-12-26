from datetime import datetime, timezone
from pathlib import Path

from app.collector.linux import collect_endpoints, collect_processes, host_name
from app.model.topology import (
    NetworkEndpoint,
    ProcessInfo,
    TopologyEdge,
    TopologyNode,
    TopologySnapshot,
)


def build_topology(
    proc_root: Path | None = None,
    host: str | None = None,
) -> TopologySnapshot:
    processes = collect_processes(proc_root)
    endpoints = collect_endpoints(proc_root)
    process_by_pid = {process.pid: process for process in processes}

    nodes = [
        TopologyNode(
            id=f"process:{process.pid}",
            type="process",
            label=process.name,
            process=process,
        )
        for process in processes
    ]
    nodes.extend(
        TopologyNode(
            id=endpoint.id,
            type="endpoint",
            label=_endpoint_label(endpoint),
            endpoint=endpoint,
        )
        for endpoint in endpoints
    )

    edges = []
    for process in processes:
        if process.parent_pid in process_by_pid:
            edges.append(
                TopologyEdge(
                    id=f"parent:{process.parent_pid}:{process.pid}",
                    source=f"process:{process.parent_pid}",
                    target=f"process:{process.pid}",
                    type="parent",
                )
            )
    for endpoint in endpoints:
        if endpoint.pid in process_by_pid:
            edges.append(
                TopologyEdge(
                    id=f"owns:{endpoint.pid}:{endpoint.id}",
                    source=f"process:{endpoint.pid}",
                    target=endpoint.id,
                    type="owns",
                )
            )
    edges.extend(_network_relationships(endpoints, process_by_pid))

    return TopologySnapshot(
        host=host or host_name(),
        captured_at=datetime.now(timezone.utc),
        nodes=nodes,
        edges=edges,
    )


def _network_relationships(
    endpoints: list[NetworkEndpoint],
    process_by_pid: dict[int, ProcessInfo],
) -> list[TopologyEdge]:
    listeners = {
        (endpoint.pid, endpoint.local_address, endpoint.local_port)
        for endpoint in endpoints
        if endpoint.protocol == "tcp"
        and endpoint.state == "LISTEN"
        and endpoint.pid in process_by_pid
        and endpoint.local_port is not None
    }
    established = [
        endpoint
        for endpoint in endpoints
        if endpoint.protocol == "tcp"
        and endpoint.state == "ESTABLISHED"
        and endpoint.pid in process_by_pid
        and endpoint.local_port is not None
        and endpoint.remote_address is not None
        and endpoint.remote_port not in (None, 0)
    ]
    by_tuple: dict[tuple[str, int, str, int], list[NetworkEndpoint]] = {}
    for endpoint in established:
        key = (
            endpoint.local_address,
            endpoint.local_port,
            endpoint.remote_address,
            endpoint.remote_port,
        )
        by_tuple.setdefault(key, []).append(endpoint)

    def serves_connection(endpoint: NetworkEndpoint) -> bool:
        if endpoint.pid is None or endpoint.local_port is None:
            return False
        return any(
            pid == endpoint.pid
            and port == endpoint.local_port
            and address in (endpoint.local_address, "0.0.0.0", "::")
            for pid, address, port in listeners
        )

    relationships: dict[tuple[int, int], TopologyEdge] = {}
    for endpoint in established:
        if endpoint.remote_address is None or endpoint.remote_port is None:
            continue
        reverse_key = (
            endpoint.remote_address,
            endpoint.remote_port,
            endpoint.local_address,
            endpoint.local_port,
        )
        for peer in by_tuple.get(reverse_key, []):
            if endpoint.pid == peer.pid:
                continue
            endpoint_is_server = serves_connection(endpoint)
            peer_is_server = serves_connection(peer)
            if endpoint_is_server == peer_is_server:
                continue
            client, server = (peer, endpoint) if endpoint_is_server else (endpoint, peer)
            if client.pid is None or server.pid is None:
                continue
            relationships[(client.pid, server.pid)] = TopologyEdge(
                id=f"network:{client.pid}:{server.pid}",
                source=f"process:{client.pid}",
                target=f"process:{server.pid}",
                type="network",
            )
    return list(relationships.values())


def _endpoint_label(endpoint: NetworkEndpoint) -> str:
    if endpoint.protocol == "unix":
        return f"unix {endpoint.local_address}"
    local = f"{endpoint.local_address}:{endpoint.local_port}"
    if endpoint.remote_address in (None, "0.0.0.0", "::") and endpoint.remote_port == 0:
        return f"{endpoint.protocol} {local}"
    return (
        f"{endpoint.protocol} {local} → "
        f"{endpoint.remote_address}:{endpoint.remote_port}"
    )


def process_relationships(
    snapshot: TopologySnapshot, pid: int
) -> tuple[ProcessInfo, list[ProcessInfo], list[ProcessInfo], list[NetworkEndpoint]] | None:
    process_nodes = {
        node.process.pid: node.process
        for node in snapshot.nodes
        if node.type == "process" and node.process is not None
    }
    process = process_nodes.get(pid)
    if process is None:
        return None
    parents = [process_nodes[process.parent_pid]] if process.parent_pid in process_nodes else []
    children = sorted(
        (candidate for candidate in process_nodes.values() if candidate.parent_pid == pid),
        key=lambda candidate: candidate.pid,
    )
    endpoints = [
        node.endpoint
        for node in snapshot.nodes
        if node.type == "endpoint" and node.endpoint is not None and node.endpoint.pid == pid
    ]
    return process, parents, children, endpoints
