import base64
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import routes as api_routes
from app.main import app, mount_web_ui
from app.model.deployment import RemoteDeploymentResult
from app.model.fleet import FleetHostSnapshot, FleetTopologyResponse
from app.model.topology import (
    NetworkEndpoint,
    ProcessInfo,
    TopologyEdge,
    TopologyNode,
    TopologySnapshot,
)

client = TestClient(app, client=("127.0.0.1", 50000))


def _snapshot() -> dict:
    return {
        "host": "fixture-host",
        "captured_at": datetime(2026, 1, 1, tzinfo=timezone.utc).isoformat(),
        "nodes": [
            {
                "id": "process:12",
                "type": "process",
                "label": "worker",
                "process": ProcessInfo(pid=12, name="worker").model_dump(),
                "endpoint": None,
            }
        ],
        "edges": [],
    }


def _live_snapshot() -> TopologySnapshot:
    parent = ProcessInfo(pid=1, name="init")
    worker = ProcessInfo(pid=2, parent_pid=1, name="worker")
    endpoint = NetworkEndpoint(
        id="endpoint:tcp:123:2",
        protocol="tcp",
        local_address="127.0.0.1",
        local_port=8080,
        state="LISTEN",
        pid=2,
    )
    return TopologySnapshot(
        host="fixture-host",
        captured_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        nodes=[
            TopologyNode(id="process:1", type="process", label="init", process=parent),
            TopologyNode(id="process:2", type="process", label="worker", process=worker),
            TopologyNode(
                id=endpoint.id,
                type="endpoint",
                label="tcp 127.0.0.1:8080",
                endpoint=endpoint,
            ),
        ],
        edges=[
            TopologyEdge(
                id="parent:1:2",
                source="process:1",
                target="process:2",
                type="parent",
            ),
            TopologyEdge(
                id=f"owns:2:{endpoint.id}",
                source="process:2",
                target=endpoint.id,
                type="owns",
            ),
        ],
    )


def test_openapi_and_health_endpoints_are_available() -> None:
    health = client.get("/api/health")
    schema = client.get("/api/openapi.json")

    assert health.status_code == 200
    assert health.json()["status"] == "healthy"
    assert schema.status_code == 200
    assert "/api/topology" in schema.json()["paths"]
    assert "/api/snapshots" in schema.json()["paths"]
    assert "/api/snapshots/{snapshotId}/export" in schema.json()["paths"]
    assert client.get("/api/docs").status_code == 404


def test_bundled_web_ui_serves_spa_and_local_assets(tmp_path: Path) -> None:
    web_root = tmp_path / "web"
    assets = web_root / "assets"
    assets.mkdir(parents=True)
    (web_root / "index.html").write_text("<main>offline SysMap</main>")
    (assets / "app.js").write_text("console.log('local');")
    web_app = FastAPI()
    mount_web_ui(web_app, web_root)
    web_client = TestClient(web_app)

    page = web_client.get("/explorer")
    script = web_client.get("/assets/app.js")
    unknown_api = web_client.get("/api/not-a-route")

    assert page.status_code == 200
    assert "offline SysMap" in page.text
    assert script.status_code == 200
    assert script.text == "console.log('local');"
    assert unknown_api.status_code == 404
    assert "offline SysMap" not in unknown_api.text


def test_health_uses_configured_host_proc_root(tmp_path, monkeypatch) -> None:
    proc_root = tmp_path / "host-proc"
    (proc_root / "net").mkdir(parents=True)
    monkeypatch.setenv("HOST_PROC", str(proc_root))

    health = client.get("/api/health")

    assert health.status_code == 200
    assert health.json()["services"] == {
        "processDiscovery": True,
        "networkDiscovery": True,
    }


def test_discovery_routes_return_processes_topology_and_endpoints(monkeypatch) -> None:
    snapshot = _live_snapshot()
    monkeypatch.setattr(api_routes, "build_topology", lambda: snapshot)
    monkeypatch.setattr(
        api_routes,
        "collect_processes",
        lambda: [node.process for node in snapshot.nodes[:2]],
    )
    monkeypatch.setattr(api_routes, "collect_endpoints", lambda: [snapshot.nodes[2].endpoint])

    topology = client.get("/api/topology")
    processes = client.get(
        "/api/processes",
        params={"parentPid": 1, "hasNetwork": "true"},
    )
    endpoints = client.get("/api/network/endpoints")
    detail = client.get("/api/processes/2")

    assert topology.status_code == 200
    assert topology.json()["host"] == "fixture-host"
    assert processes.status_code == 200
    assert [process["pid"] for process in processes.json()["processes"]] == [2]
    assert endpoints.status_code == 200
    assert endpoints.json()["endpoints"][0]["localPort"] == 8080
    assert detail.status_code == 200
    assert [parent["pid"] for parent in detail.json()["parents"]] == [1]
    assert [child["pid"] for child in detail.json()["children"]] == []
    assert [endpoint["id"] for endpoint in detail.json()["endpoints"]] == [
        "endpoint:tcp:123:2"
    ]


def test_fleet_route_returns_host_snapshots_and_network_links(monkeypatch) -> None:
    local = _live_snapshot()
    peer = FleetHostSnapshot(
        id="peer-1",
        name="database",
        host="db-host",
        status="online",
        topology=local,
    )
    monkeypatch.setattr(
        api_routes,
        "collect_fleet",
        lambda: FleetTopologyResponse(
            hosts=[
                FleetHostSnapshot(
                    id="local",
                    name="app-host",
                    host="app-host",
                    status="online",
                    topology=local,
                ),
                peer,
            ],
            network_links=[],
        ),
    )

    response = client.get("/api/fleet/topology")

    assert response.status_code == 200
    assert [host["id"] for host in response.json()["hosts"]] == ["local", "peer-1"]
    assert response.json()["hosts"][1]["topology"]["host"] == "fixture-host"
    assert response.json()["networkLinks"] == []


def test_peer_topology_requires_token_and_remote_api_is_restricted(monkeypatch) -> None:
    from fastapi.testclient import TestClient

    token = "peer-secret-" * 4
    monkeypatch.setenv("SYSMAP_PEER_TOKEN", token)
    monkeypatch.setattr(api_routes, "build_topology", _live_snapshot)
    remote_client = TestClient(app, client=("192.0.2.1", 12345))

    unauthorized = remote_client.get("/api/peer/topology")
    blocked = remote_client.get("/api/topology")
    authorized = remote_client.get(
        "/api/peer/topology",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert unauthorized.status_code == 401
    assert blocked.status_code == 403
    assert authorized.status_code == 200
    assert authorized.json()["host"] == "fixture-host"


def test_peer_topology_can_be_explicitly_started_without_bearer_token(monkeypatch) -> None:
    from fastapi.testclient import TestClient

    monkeypatch.delenv("SYSMAP_PEER_TOKEN", raising=False)
    monkeypatch.setattr(app.state, "allow_insecure_remote", True)
    monkeypatch.setattr(api_routes, "build_topology", _live_snapshot)
    remote_client = TestClient(app, client=("192.0.2.2", 12345))

    response = remote_client.get("/api/peer/topology")

    assert response.status_code == 200
    assert remote_client.get("/api/topology").status_code == 403


def test_remote_deployment_defaults_targets_and_password_lifecycle_routes(
    monkeypatch, tmp_path
) -> None:
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(tmp_path / "hosts.json"))
    defaults_payload = {
        "bindHost": "0.0.0.0",
        "servicePort": 8443,
        "tlsEnabled": True,
        "tlsCertPath": "/etc/sysmap/collector.crt",
        "tlsKeyPath": "/etc/sysmap/collector.key",
        "caFile": None,
        "bearerEnabled": True,
        "allowInsecureRemote": False,
    }
    target_payload = {
        "id": "edge-1",
        "name": "Edge host",
        "sshHost": "edge.example",
        "sshPort": 22,
        "sshUser": "operator",
        "serviceHost": "edge.example",
        "installDir": "/home/operator/sysmap",
        "authMethod": "password",
    }
    rejected_write = client.put("/api/deployments/api-defaults", json=defaults_payload)
    saved_defaults = client.put(
        "/api/deployments/api-defaults",
        json=defaults_payload,
        headers={"X-SysMap-Deployment-Action": "1"},
    )
    saved_target = client.put(
        "/api/deployments/targets/edge-1",
        json=target_payload,
        headers={"X-SysMap-Deployment-Action": "1"},
    )
    listed = client.get("/api/deployments")
    remote_client = TestClient(app, client=("192.0.2.3", 12345))

    assert rejected_write.status_code == 403
    assert saved_defaults.status_code == 200
    assert saved_target.status_code == 200
    assert saved_target.json()["authMethod"] == "password"
    assert listed.json()["apiDefaults"]["tlsEnabled"] is True
    assert listed.json()["targets"][0]["id"] == "edge-1"
    assert "token" not in saved_target.json()
    assert "operator password" not in listed.text
    assert remote_client.get("/api/deployments").status_code == 403

    uploaded: dict[str, object] = {}
    password = "operator password"
    encoded_password = base64.urlsafe_b64encode(password.encode()).decode().rstrip("=")

    def deploy(target, defaults, peer, archive_path, ssh_password):
        uploaded["bytes"] = archive_path.read_bytes()
        uploaded["password"] = ssh_password
        return RemoteDeploymentResult(
            host_id=target.id,
            operation="deploy",
            state="deployed",
            message="Uploaded and extracted.",
        )

    monkeypatch.setattr(api_routes.deployment_manager, "deploy_archive", deploy)
    monkeypatch.setattr(
        api_routes.deployment_manager,
        "deployment_status",
        lambda target, defaults, peer, ssh_password: RemoteDeploymentResult(
            host_id=target.id,
            operation="status",
            state="running",
            message="Collector is running.",
        ),
    )
    monkeypatch.setattr(
        api_routes.deployment_manager,
        "start_deployment",
        lambda target, defaults, peer, ssh_password: RemoteDeploymentResult(
            host_id=target.id,
            operation="start",
            state="running",
            message="Collector started.",
        ),
    )
    monkeypatch.setattr(
        api_routes.deployment_manager,
        "stop_deployment",
        lambda target, defaults, peer, ssh_password: RemoteDeploymentResult(
            host_id=target.id,
            operation="stop",
            state="stopped",
            message="Collector stopped.",
        ),
    )
    password_headers = {
        "X-SysMap-Deployment-Action": "1",
        "X-SysMap-SSH-Password": encoded_password,
    }
    missing_password = client.post(
        "/api/deployments/edge-1/start",
        headers={"X-SysMap-Deployment-Action": "1"},
    )

    deployed = client.post(
        "/api/deployments/edge-1/deploy",
        content=b"portable-archive",
        headers={"Content-Type": "application/gzip", **password_headers},
    )
    status_response = client.get(
        "/api/deployments/edge-1/status",
        headers=password_headers,
    )
    started = client.post(
        "/api/deployments/edge-1/start",
        headers=password_headers,
    )
    stopped = client.post(
        "/api/deployments/edge-1/stop",
        headers=password_headers,
    )

    assert missing_password.status_code == 400
    assert uploaded["bytes"] == b"portable-archive"
    assert uploaded["password"] == password
    assert deployed.json()["state"] == "deployed"
    assert status_response.json()["state"] == "running"
    assert started.json()["operation"] == "start"
    assert stopped.json()["state"] == "stopped"

    removed = client.delete(
        "/api/deployments/targets/edge-1",
        headers={"X-SysMap-Deployment-Action": "1"},
    )
    missing = client.delete(
        "/api/deployments/targets/edge-1",
        headers={"X-SysMap-Deployment-Action": "1"},
    )

    assert removed.status_code == 204
    assert missing.status_code == 404
    assert client.get("/api/deployments").json()["targets"] == []


def test_process_not_found_uses_standard_error_shape() -> None:
    response = client.get("/api/processes/999999999")

    assert response.status_code == 404
    assert response.json() == {
        "error": {
            "code": "NOT_FOUND",
            "message": "Process 999999999 was not found",
            "details": None,
        }
    }


def test_invalid_pid_query_uses_standard_validation_shape() -> None:
    response = client.get("/api/processes", params={"parentPid": "-1"})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert response.json()["error"]["details"]


def test_snapshot_import_then_export_round_trips() -> None:
    imported = client.post(
        "/api/snapshots/import",
        json={"snapshot": _snapshot(), "fileName": "test-baseline.json"},
    )

    assert imported.status_code == 200
    snapshot_id = imported.json()["snapshotId"]
    listed = client.get("/api/snapshots")
    exported = client.get(f"/api/snapshots/{snapshot_id}/export")

    assert listed.status_code == 200
    assert listed.json()["snapshots"] == [
        {
            "id": snapshot_id,
            "fileName": "test-baseline.json",
            "host": "fixture-host",
            "capturedAt": "2026-01-01T00:00:00Z",
            "processCount": 1,
            "status": "valid",
        }
    ]
    assert exported.status_code == 200
    assert exported.json()["host"] == "fixture-host"
    assert exported.json()["capturedAt"]
    assert exported.json()["nodes"][0]["process"]["pid"] == 12


def test_invalid_snapshot_is_rejected_with_standard_error_shape() -> None:
    payload = _snapshot()
    payload["edges"] = [
        {
            "id": "owns:12:missing",
            "source": "process:12",
            "target": "endpoint:missing",
            "type": "owns",
        }
    ]
    response = client.post("/api/snapshots/import", json={"snapshot": payload})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_unknown_snapshot_export_returns_not_found() -> None:
    response = client.get("/api/snapshots/missing/export")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"
