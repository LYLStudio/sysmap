import base64
import hmac
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi import Path as ApiPath
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.collector.fleet import FleetConfigurationError, collect_fleet
from app.collector.linux import collect_endpoints, collect_processes, host_name, host_proc_root
from app.collector.topology import build_topology, process_relationships
from app.deployment import manager as deployment_manager
from app.deployment.manager import DeploymentError
from app.model.deployment import (
    RemoteApiDefaults,
    RemoteDeploymentConfiguration,
    RemoteDeploymentResult,
    RemoteDeploymentTarget,
)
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
MAX_DEPLOYMENT_UPLOAD_BYTES = 128 * 1024 * 1024
DEPLOYMENT_ACTION_HEADER = "x-sysmap-deployment-action"
SSH_PASSWORD_HEADER = "x-sysmap-ssh-password"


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
    if expected_token and len(expected_token) < 32:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Peer token must contain at least 32 characters",
        )
    if not expected_token and not request.app.state.allow_insecure_remote:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unauthenticated peer access is not enabled on this collector",
        )
    supplied_token = request.headers.get("authorization", "")
    if expected_token and not hmac.compare_digest(
        supplied_token, f"Bearer {expected_token}"
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A valid peer bearer token is required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return build_topology()


def _deployment_pair(host_id: str):
    try:
        return deployment_manager.get_deployment(host_id)
    except KeyError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Deployment host {host_id} was not found",
        ) from exc
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        ) from exc


def _deployment_password(request: Request, target: RemoteDeploymentTarget) -> str | None:
    encoded = request.headers.get(SSH_PASSWORD_HEADER)
    if encoded is None:
        password = None
    else:
        if len(encoded) > 684:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="SSH password exceeds the 512-byte limit",
            )
        try:
            padding = "=" * (-len(encoded) % 4)
            password = base64.b64decode(
                encoded + padding,
                altchars=b"-_",
                validate=True,
            ).decode("utf-8")
        except (ValueError, UnicodeDecodeError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="SSH password header is invalid",
            ) from exc
    if target.auth_method == "password" and not password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter the SSH password for this operation",
        )
    if target.auth_method == "key" and password is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This target is configured for SSH key authentication",
        )
    if password is not None and (
        len(password.encode("utf-8")) > 512
        or any(character in password for character in "\x00\r\n")
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="SSH password must be at most 512 UTF-8 bytes and one line",
        )
    return password


def _require_deployment_action_header(request: Request) -> None:
    if request.headers.get(DEPLOYMENT_ACTION_HEADER) != "1":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A valid SysMap deployment action header is required",
        )


@router.get("/deployments", response_model=RemoteDeploymentConfiguration)
def list_remote_deployments() -> RemoteDeploymentConfiguration:
    try:
        return deployment_manager.get_deployment_configuration()
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        ) from exc


@router.put("/deployments/api-defaults", response_model=RemoteApiDefaults)
def save_remote_api_defaults(
    request: Request,
    defaults: RemoteApiDefaults,
) -> RemoteApiDefaults:
    _require_deployment_action_header(request)
    try:
        return deployment_manager.save_api_defaults(defaults)
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


@router.put("/deployments/targets/{hostId}", response_model=RemoteDeploymentTarget)
def save_remote_deployment_target(
    request: Request,
    target: RemoteDeploymentTarget,
    host_id: str = ApiPath(alias="hostId"),
) -> RemoteDeploymentTarget:
    _require_deployment_action_header(request)
    if target.id != host_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The target ID must match the URL hostId",
        )
    try:
        return deployment_manager.save_deployment_target(target)
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


@router.delete("/deployments/targets/{hostId}", status_code=status.HTTP_204_NO_CONTENT)
def delete_remote_deployment_target(
    request: Request,
    host_id: str = ApiPath(alias="hostId"),
) -> None:
    _require_deployment_action_header(request)
    try:
        deployment_manager.delete_deployment_target(host_id)
    except KeyError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Deployment host {host_id} was not found",
        ) from exc
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        ) from exc


@router.post("/deployments/{hostId}/deploy", response_model=RemoteDeploymentResult)
async def deploy_remote_host(
    request: Request,
    host_id: str = ApiPath(alias="hostId"),
) -> RemoteDeploymentResult:
    _require_deployment_action_header(request)
    target, defaults, peer = _deployment_pair(host_id)
    password = _deployment_password(request, target)
    temporary_path: Path | None = None
    total_size = 0
    try:
        with NamedTemporaryFile(
            prefix="sysmap-deploy-upload-",
            suffix=".tar.gz",
            delete=False,
        ) as upload:
            temporary_path = Path(upload.name)
            async for chunk in request.stream():
                total_size += len(chunk)
                if total_size > MAX_DEPLOYMENT_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail="Portable archive exceeds the 128 MB upload limit",
                    )
                upload.write(chunk)
        if total_size == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A portable archive file is required",
            )
        result = await run_in_threadpool(
            deployment_manager.deploy_archive,
            target,
            defaults,
            peer,
            temporary_path,
            password,
        )
        return result
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


@router.get("/deployments/{hostId}/status", response_model=RemoteDeploymentResult)
def get_remote_deployment_status(
    request: Request,
    host_id: str = ApiPath(alias="hostId"),
) -> RemoteDeploymentResult:
    _require_deployment_action_header(request)
    target, defaults, peer = _deployment_pair(host_id)
    password = _deployment_password(request, target)
    try:
        return deployment_manager.deployment_status(target, defaults, peer, password)
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc


@router.post("/deployments/{hostId}/start", response_model=RemoteDeploymentResult)
def start_remote_deployment(
    request: Request,
    host_id: str = ApiPath(alias="hostId"),
) -> RemoteDeploymentResult:
    _require_deployment_action_header(request)
    target, defaults, peer = _deployment_pair(host_id)
    password = _deployment_password(request, target)
    try:
        return deployment_manager.start_deployment(target, defaults, peer, password)
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc


@router.post("/deployments/{hostId}/stop", response_model=RemoteDeploymentResult)
def stop_remote_deployment(
    request: Request,
    host_id: str = ApiPath(alias="hostId"),
) -> RemoteDeploymentResult:
    _require_deployment_action_header(request)
    target, defaults, peer = _deployment_pair(host_id)
    password = _deployment_password(request, target)
    try:
        return deployment_manager.stop_deployment(target, defaults, peer, password)
    except DeploymentError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc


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
