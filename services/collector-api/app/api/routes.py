import hmac
import os

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi import Path as ApiPath
from fastapi.responses import JSONResponse

from app.collector.fleet import FleetConfigurationError, collect_fleet
from app.collector.linux import collect_endpoints, collect_processes, host_name, host_proc_root
from app.collector.topology import build_topology, process_relationships
from app.model.fleet import FleetTopologyResponse
from app.model.topology import (
    EndpointListResponse,
    HealthResponse,
    NetworkEndpoint,
    ProcessDetailResponse,
    ProcessListResponse,
    SnapshotImportRequest,
    SnapshotImportResponse,
    SnapshotListResponse,
    TopologySnapshot,
)
from app.snapshots.store import SnapshotStore

router = APIRouter(prefix="/api")


def _store(request: Request) -> SnapshotStore:
    return request.app.state.snapshot_store


def _endpoint_map(snapshot: TopologySnapshot) -> dict[int, list[NetworkEndpoint]]:
    result: dict[int, list[NetworkEndpoint]] = {}
    for node in snapshot.nodes:
        if node.endpoint is not None and node.endpoint.pid is not None:
            result.setdefault(node.endpoint.pid, []).append(node.endpoint)
    return result


@router.get(
    "/health",
    response_model=HealthResponse,
    responses={503: {"model": HealthResponse}},
)
def get_health() -> HealthResponse | JSONResponse:
    proc_root = host_proc_root()
    proc_available = proc_root.is_dir()
    services = {
        "processDiscovery": proc_available,
        "networkDiscovery": proc_available and (proc_root / "net").is_dir(),
    }
    health = HealthResponse(
        status="healthy" if all(services.values()) else "unhealthy",
        services=services,
        host=host_name(),
    )
    if not proc_available:
        return JSONResponse(status_code=503, content=health.model_dump(by_alias=True))
    return health


@router.get("/topology", response_model=TopologySnapshot)
def get_topology() -> TopologySnapshot:
    return build_topology()


@router.get("/fleet/topology", response_model=FleetTopologyResponse)
def get_fleet_topology() -> FleetTopologyResponse:
    try:
        return collect_fleet()
    except FleetConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        ) from exc


@router.get("/peer/topology", response_model=TopologySnapshot)
def get_peer_topology(request: Request) -> TopologySnapshot:
    expected_token = os.environ.get("SYSMAP_PEER_TOKEN")
    if not expected_token or len(expected_token) < 32:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Peer access is not enabled on this collector",
        )
    supplied_token = request.headers.get("authorization", "")
    if not hmac.compare_digest(supplied_token, f"Bearer {expected_token}"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A valid peer bearer token is required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return build_topology()


@router.get("/processes", response_model=ProcessListResponse)
def list_processes(
    parent_pid: int | None = Query(default=None, ge=0, alias="parentPid"),
    has_network: bool | None = Query(default=None, alias="hasNetwork"),
) -> ProcessListResponse:
    processes = collect_processes()
    if parent_pid is not None:
        processes = [process for process in processes if process.parent_pid == parent_pid]
    if has_network is not None:
        network_pids = {endpoint.pid for endpoint in collect_endpoints() if endpoint.pid}
        processes = [
            process for process in processes if (process.pid in network_pids) == has_network
        ]
    return ProcessListResponse(processes=processes)


@router.get("/processes/{pid}", response_model=ProcessDetailResponse)
def get_process(pid: int) -> ProcessDetailResponse:
    if pid < 1:
        raise HTTPException(status_code=404, detail=f"Process {pid} was not found")
    snapshot = build_topology()
    relationships = process_relationships(snapshot, pid)
    if relationships is None:
        raise HTTPException(status_code=404, detail=f"Process {pid} was not found")
    process, parents, children, endpoints = relationships
    return ProcessDetailResponse(
        process=process,
        parents=parents,
        children=children,
        endpoints=endpoints,
    )


@router.get("/network/endpoints", response_model=EndpointListResponse)
def list_endpoints() -> EndpointListResponse:
    return EndpointListResponse(endpoints=collect_endpoints())


@router.post("/snapshots/import", response_model=SnapshotImportResponse)
def import_snapshot(
    body: SnapshotImportRequest, request: Request
) -> SnapshotImportResponse:
    snapshot_id = _store(request).add(body.snapshot, body.file_name)
    return SnapshotImportResponse(
        snapshot_id=snapshot_id,
        nodes=body.snapshot.nodes,
        edges=body.snapshot.edges,
    )


@router.get("/snapshots", response_model=SnapshotListResponse)
def list_snapshots(request: Request) -> SnapshotListResponse:
    return SnapshotListResponse(snapshots=_store(request).list())


@router.get("/snapshots/{snapshotId}/export", response_model=TopologySnapshot)
def export_snapshot(
    request: Request,
    snapshot_id: str = ApiPath(alias="snapshotId"),
) -> TopologySnapshot:
    snapshot = _store(request).get(snapshot_id)
    if snapshot is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Snapshot {snapshot_id} was not found",
        )
    return snapshot
