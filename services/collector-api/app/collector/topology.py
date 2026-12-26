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
    proc_root: Path = Path("/proc"),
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

    return TopologySnapshot(
        host=host or host_name(),
        captured_at=datetime.now(timezone.utc),
        nodes=nodes,
        edges=edges,
    )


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
