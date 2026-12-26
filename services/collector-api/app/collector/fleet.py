import json
import os
import ssl
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

from pydantic import ValidationError

from app.collector.topology import build_topology
from app.model.deployment import (
    LegacyRemoteDeploymentSettings,
    RemoteApiDefaults,
    RemoteDeploymentTarget,
)
from app.model.fleet import (
    FleetConfig,
    FleetHostSnapshot,
    FleetNetworkLink,
    FleetPeerConfig,
    FleetTopologyResponse,
)
from app.model.topology import NetworkEndpoint, TopologySnapshot

MAX_PEERS = 64
MAX_TOPOLOGY_BYTES = 32 * 1024 * 1024
PEER_TIMEOUT_SECONDS = 5


class _NoPeerRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_peer_opener = build_opener(_NoPeerRedirects)
_config_lock = threading.RLock()


class FleetConfigurationError(ValueError):
    pass


def _migrate_legacy_deployments(payload: object) -> object:
    if not isinstance(payload, dict) or "deployments" not in payload:
        return payload
    legacy_items = payload.pop("deployments")
    if not isinstance(legacy_items, list):
        raise FleetConfigurationError("Legacy deployments setting must be a list")
    legacy = [
        LegacyRemoteDeploymentSettings.model_validate(item) for item in legacy_items
    ]
    if legacy:
        first = legacy[0]
        payload["apiDefaults"] = RemoteApiDefaults(
            bind_host=first.bind_host,
            service_port=first.service_port,
            tls_enabled=first.tls_enabled,
            tls_cert_path=first.tls_cert_path,
            tls_key_path=first.tls_key_path,
            ca_file=first.ca_file,
            bearer_enabled=first.bearer_enabled,
            allow_insecure_remote=first.allow_insecure_remote,
        ).model_dump(mode="json", by_alias=True)
        payload["deploymentTargets"] = [
            RemoteDeploymentTarget(
                id=item.id,
                name=item.name,
                ssh_host=item.ssh_host,
                ssh_port=item.ssh_port,
                ssh_user=item.ssh_user,
                service_host=item.service_host,
                install_dir=item.install_dir,
                auth_method="key",
            ).model_dump(mode="json", by_alias=True)
            for item in legacy
        ]
    else:
        payload.setdefault("apiDefaults", None)
        payload.setdefault("deploymentTargets", [])
    return payload


def _config_path() -> tuple[Path, bool]:
    configured_path = os.environ.get("SYSMAP_HOSTS_FILE")
    if configured_path:
        return Path(configured_path).expanduser(), True
    return Path.home() / ".config" / "sysmap" / "hosts.json", False


def load_fleet_config(*, allow_missing: bool = False) -> FleetConfig:
    path, explicit = _config_path()
    if not path.exists():
        if explicit and not allow_missing:
            raise FleetConfigurationError(f"Configured hosts file does not exist: {path}")
        return FleetConfig()
    try:
        payload = json.loads(path.read_bytes())
        config = FleetConfig.model_validate(_migrate_legacy_deployments(payload))
    except ValidationError as exc:
        raise FleetConfigurationError(
            f"Fleet configuration at {path} is invalid ({exc.error_count()} validation errors)"
        ) from exc
    except (OSError, ValueError) as exc:
        raise FleetConfigurationError(
            f"Could not read fleet configuration at {path}: {exc}"
        ) from exc
    if len(config.hosts) > MAX_PEERS:
        raise FleetConfigurationError(f"At most {MAX_PEERS} remote hosts can be configured")
    return config


def save_fleet_config(config: FleetConfig) -> None:
    path, _ = _config_path()
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    payload = {
        "hosts": [
            {
                "id": peer.id,
                "name": peer.name,
                "url": peer.url,
                "token": peer.token.get_secret_value() if peer.token else None,
                "tlsEnabled": peer.tls_enabled,
                "caFile": peer.ca_file,
                "allowInsecureRemote": peer.allow_insecure_remote,
            }
            for peer in config.hosts
        ],
        "apiDefaults": (
            config.api_defaults.model_dump(mode="json", by_alias=True)
            if config.api_defaults is not None
            else None
        ),
        "deploymentTargets": [
            target.model_dump(mode="json", by_alias=True)
            for target in config.deployment_targets
        ],
    }
    temporary_path: Path | None = None
    with _config_lock:
        try:
            with NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=path.parent,
                prefix=".hosts-",
                suffix=".tmp",
                delete=False,
            ) as temporary_file:
                temporary_path = Path(temporary_file.name)
                temporary_file.write(json.dumps(payload, indent=2))
                temporary_file.write("\n")
            os.chmod(temporary_path, 0o600)
            os.replace(temporary_path, path)
        except OSError as exc:
            if temporary_path is not None:
                temporary_path.unlink(missing_ok=True)
            raise FleetConfigurationError(
                f"Could not save fleet configuration at {path}: {exc}"
            ) from exc


def update_fleet_config(update: Callable[[FleetConfig], FleetConfig]) -> FleetConfig:
    with _config_lock:
        config = update(load_fleet_config(allow_missing=True))
        save_fleet_config(config)
        return config


def _read_peers() -> list[FleetPeerConfig]:
    with _config_lock:
        return load_fleet_config().hosts


def _endpoint_address(endpoint: NetworkEndpoint) -> str:
    if endpoint.local_port is None:
        return endpoint.local_address
    address = endpoint.local_address
    if ":" in address and not address.startswith("["):
        address = f"[{address}]"
    return f"{address}:{endpoint.local_port}"


def _remote_topology(peer: FleetPeerConfig) -> FleetHostSnapshot:
    headers = {"Accept": "application/json"}
    if peer.token is not None:
        headers["Authorization"] = f"Bearer {peer.token.get_secret_value()}"
    request = Request(
        f"{peer.url}/api/peer/topology",
        headers=headers,
    )
    try:
        opener = _peer_opener
        if peer.ca_file:
            context = ssl.create_default_context(cafile=peer.ca_file)
            opener = build_opener(_NoPeerRedirects, HTTPSHandler(context=context))
        with opener.open(request, timeout=PEER_TIMEOUT_SECONDS) as response:
            payload = response.read(MAX_TOPOLOGY_BYTES + 1)
        if len(payload) > MAX_TOPOLOGY_BYTES:
            return FleetHostSnapshot(
                id=peer.id,
                name=peer.name,
                host=peer.name,
                status="unreachable",
                topology=None,
                error=f"Topology response exceeded {MAX_TOPOLOGY_BYTES // (1024 * 1024)} MB",
            )
        topology = TopologySnapshot.model_validate_json(payload)
    except HTTPError as exc:
        return FleetHostSnapshot(
            id=peer.id,
            name=peer.name,
            host=peer.name,
            status="unreachable",
            topology=None,
            error=f"Peer returned HTTP {exc.code}",
        )
    except URLError as exc:
        return FleetHostSnapshot(
            id=peer.id,
            name=peer.name,
            host=peer.name,
            status="unreachable",
            topology=None,
            error=f"Connection failed: {exc.reason}",
        )
    except (TimeoutError, OSError) as exc:
        return FleetHostSnapshot(
            id=peer.id,
            name=peer.name,
            host=peer.name,
            status="unreachable",
            topology=None,
            error=f"Connection failed: {exc}",
        )
    except ValidationError as exc:
        return FleetHostSnapshot(
            id=peer.id,
            name=peer.name,
            host=peer.name,
            status="unreachable",
            topology=None,
            error=f"Peer returned an invalid topology ({exc.error_count()} validation errors)",
        )
    except (UnicodeDecodeError, ValueError) as exc:
        return FleetHostSnapshot(
            id=peer.id,
            name=peer.name,
            host=peer.name,
            status="unreachable",
            topology=None,
            error=f"Peer returned an invalid topology: {exc}",
        )

    return FleetHostSnapshot(
        id=peer.id,
        name=peer.name,
        host=topology.host,
        status="online",
        topology=topology,
    )


def _is_listener(endpoint: NetworkEndpoint, listeners: set[tuple[int, str, int]]) -> bool:
    if endpoint.pid is None or endpoint.local_port is None:
        return False
    return any(
        (endpoint.pid, address, endpoint.local_port) in listeners
        for address in (endpoint.local_address, "0.0.0.0", "::")
    )


def _cross_host_links(hosts: list[FleetHostSnapshot]) -> list[FleetNetworkLink]:
    endpoint_groups: dict[
        tuple[str, int, str, int], list[tuple[FleetHostSnapshot, NetworkEndpoint]]
    ] = {}
    listeners_by_host: dict[str, set[tuple[int, str, int]]] = {}

    for host in hosts:
        if host.status != "online" or host.topology is None:
            continue
        endpoints = [
            node.endpoint
            for node in host.topology.nodes
            if node.endpoint is not None and node.endpoint.pid is not None
        ]
        listeners_by_host[host.id] = {
            (endpoint.pid, endpoint.local_address, endpoint.local_port)
            for endpoint in endpoints
            if endpoint.pid is not None
            and endpoint.protocol == "tcp"
            and endpoint.state == "LISTEN"
            and endpoint.local_port is not None
        }
        for endpoint in endpoints:
            if (
                endpoint.protocol != "tcp"
                or endpoint.state != "ESTABLISHED"
                or endpoint.pid is None
                or endpoint.local_port is None
                or endpoint.remote_address is None
                or endpoint.remote_port in (None, 0)
            ):
                continue
            key = (
                endpoint.local_address,
                endpoint.local_port,
                endpoint.remote_address,
                endpoint.remote_port,
            )
            endpoint_groups.setdefault(key, []).append((host, endpoint))

    links: dict[tuple[str, str, str, str], FleetNetworkLink] = {}
    for key, clients_or_servers in endpoint_groups.items():
        reverse_key = (key[2], key[3], key[0], key[1])
        for first_host, first_endpoint in clients_or_servers:
            for second_host, second_endpoint in endpoint_groups.get(reverse_key, []):
                if first_host.id == second_host.id:
                    continue
                first_is_server = _is_listener(
                    first_endpoint, listeners_by_host.get(first_host.id, set())
                )
                second_is_server = _is_listener(
                    second_endpoint, listeners_by_host.get(second_host.id, set())
                )
                if first_is_server == second_is_server:
                    continue
                client_host, client_endpoint, server_host, server_endpoint = (
                    (second_host, second_endpoint, first_host, first_endpoint)
                    if first_is_server
                    else (first_host, first_endpoint, second_host, second_endpoint)
                )
                if client_endpoint.pid is None or server_endpoint.pid is None:
                    continue
                dedupe_key = (
                    client_host.id,
                    client_endpoint.id,
                    server_host.id,
                    server_endpoint.id,
                )
                links[dedupe_key] = FleetNetworkLink(
                    id=f"fleet-network:{client_host.id}:{client_endpoint.id}:{server_host.id}:{server_endpoint.id}",
                    source_host_id=client_host.id,
                    source_host=client_host.name,
                    source_pid=client_endpoint.pid,
                    source_endpoint_id=client_endpoint.id,
                    source_address=_endpoint_address(client_endpoint),
                    target_host_id=server_host.id,
                    target_host=server_host.name,
                    target_pid=server_endpoint.pid,
                    target_endpoint_id=server_endpoint.id,
                    target_address=_endpoint_address(server_endpoint),
                )
    return sorted(links.values(), key=lambda link: link.id)


def collect_fleet() -> FleetTopologyResponse:
    local_topology = build_topology()
    hosts = [
        FleetHostSnapshot(
            id="local",
            name=local_topology.host,
            host=local_topology.host,
            status="online",
            topology=local_topology,
        )
    ]
    peers = _read_peers()
    if peers:
        with ThreadPoolExecutor(max_workers=min(len(peers), 8)) as executor:
            hosts.extend(executor.map(_remote_topology, peers))
    return FleetTopologyResponse(hosts=hosts, network_links=_cross_host_links(hosts))
