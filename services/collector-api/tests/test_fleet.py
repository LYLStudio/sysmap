from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from app.collector import fleet as fleet_collector
from app.model.fleet import FleetHostSnapshot, FleetPeerConfig
from app.model.topology import (
    NetworkEndpoint,
    ProcessInfo,
    TopologyNode,
    TopologySnapshot,
)

TOKEN = "x" * 40


def _peer(host_id: str, url: str = "https://peer.example") -> FleetPeerConfig:
    return FleetPeerConfig(id=host_id, name=host_id, url=url, token=TOKEN)


def _snapshot(host: str, endpoints: list[NetworkEndpoint]) -> TopologySnapshot:
    nodes = []
    for endpoint in endpoints:
        nodes.append(
            TopologyNode(
                id=f"process:{endpoint.pid}",
                type="process",
                label=f"process-{endpoint.pid}",
                process=ProcessInfo(pid=endpoint.pid or 1, name=f"process-{endpoint.pid}"),
            )
        )
        nodes.append(
            TopologyNode(
                id=endpoint.id,
                type="endpoint",
                label=endpoint.id,
                endpoint=endpoint,
            )
        )
    unique_nodes = list({node.id: node for node in nodes}.values())
    return TopologySnapshot(
        host=host,
        captured_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
        nodes=unique_nodes,
        edges=[],
    )


def _host(host_id: str, snapshot: TopologySnapshot) -> FleetHostSnapshot:
    return FleetHostSnapshot(
        id=host_id,
        name=host_id,
        host=snapshot.host,
        status="online",
        topology=snapshot,
    )


def test_peer_config_requires_secure_remote_url_and_strong_token() -> None:
    with pytest.raises(ValidationError, match="scheme must match"):
        _peer("edge", "http://192.0.2.10:8000")
    with pytest.raises(ValidationError, match="allowInsecureRemote"):
        FleetPeerConfig(
            id="edge",
            name="edge",
            url="http://192.0.2.10:8000",
            token=None,
            tls_enabled=False,
        )
    with pytest.raises(ValidationError, match="32 characters"):
        FleetPeerConfig(
            id="edge",
            name="edge",
            url="https://peer.example",
            token="short",
        )


def test_remote_collector_sends_bearer_token_and_parses_topology(monkeypatch) -> None:
    snapshot = _snapshot("peer-machine", [])

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

        def read(self, _limit: int) -> bytes:
            return snapshot.model_dump_json(by_alias=True).encode()

    class Opener:
        def open(self, request, timeout: int) -> Response:
            assert request.full_url == "https://peer.example/api/peer/topology"
            assert request.get_header("Authorization") == f"Bearer {TOKEN}"
            assert timeout == fleet_collector.PEER_TIMEOUT_SECONDS
            return Response()

    monkeypatch.setattr(fleet_collector, "_peer_opener", Opener())

    result = fleet_collector._remote_topology(_peer("peer-1"))

    assert result.status == "online"
    assert result.topology == snapshot


def test_cross_host_links_are_host_scoped_and_oriented_client_to_server() -> None:
    client_snapshot = _snapshot(
        "client-machine",
        [
            NetworkEndpoint(
                id="endpoint:client",
                protocol="tcp",
                local_address="10.0.0.1",
                local_port=50000,
                remote_address="10.0.0.2",
                remote_port=8080,
                state="ESTABLISHED",
                pid=44,
            )
        ],
    )
    server_snapshot = _snapshot(
        "server-machine",
        [
            NetworkEndpoint(
                id="endpoint:listener",
                protocol="tcp",
                local_address="0.0.0.0",
                local_port=8080,
                state="LISTEN",
                pid=44,
            ),
            NetworkEndpoint(
                id="endpoint:accepted",
                protocol="tcp",
                local_address="10.0.0.2",
                local_port=8080,
                remote_address="10.0.0.1",
                remote_port=50000,
                state="ESTABLISHED",
                pid=44,
            ),
        ],
    )

    links = fleet_collector._cross_host_links(
        [_host("client", client_snapshot), _host("server", server_snapshot)]
    )

    assert len(links) == 1
    assert (links[0].source_host_id, links[0].source_pid) == ("client", 44)
    assert (links[0].target_host_id, links[0].target_pid) == ("server", 44)
    assert links[0].source_address == "10.0.0.1:50000"
    assert links[0].target_address == "10.0.0.2:8080"


def test_cross_host_links_ignore_unverified_connections_and_failed_hosts() -> None:
    client_snapshot = _snapshot(
        "client-machine",
        [
            NetworkEndpoint(
                id="endpoint:client",
                protocol="tcp",
                local_address="10.0.0.1",
                local_port=50000,
                remote_address="10.0.0.2",
                remote_port=8080,
                state="ESTABLISHED",
                pid=20,
            )
        ],
    )
    no_listener_snapshot = _snapshot(
        "server-machine",
        [
            NetworkEndpoint(
                id="endpoint:server",
                protocol="tcp",
                local_address="10.0.0.2",
                local_port=8080,
                remote_address="10.0.0.1",
                remote_port=50000,
                state="ESTABLISHED",
                pid=30,
            )
        ],
    )
    unreachable = FleetHostSnapshot(
        id="offline",
        name="offline",
        host="offline",
        status="unreachable",
        topology=None,
        error="connection failed",
    )

    links = fleet_collector._cross_host_links(
        [
            _host("client", client_snapshot),
            _host("server", no_listener_snapshot),
            unreachable,
        ]
    )

    assert links == []


def test_cross_host_link_matching_never_emits_same_host_self_connections() -> None:
    local_snapshot = _snapshot(
        "local-machine",
        [
            NetworkEndpoint(
                id="endpoint:listener",
                protocol="tcp",
                local_address="127.0.0.1",
                local_port=8080,
                state="LISTEN",
                pid=8,
            ),
            NetworkEndpoint(
                id="endpoint:accepted",
                protocol="tcp",
                local_address="127.0.0.1",
                local_port=8080,
                remote_address="127.0.0.1",
                remote_port=50000,
                state="ESTABLISHED",
                pid=8,
            ),
            NetworkEndpoint(
                id="endpoint:client",
                protocol="tcp",
                local_address="127.0.0.1",
                local_port=50000,
                remote_address="127.0.0.1",
                remote_port=8080,
                state="ESTABLISHED",
                pid=8,
            ),
        ],
    )

    assert fleet_collector._cross_host_links([_host("local", local_snapshot)]) == []


def test_remote_collection_failure_isolated_to_that_peer(monkeypatch) -> None:
    local = _snapshot("local-machine", [])
    peers = [_peer("peer-a"), _peer("peer-b")]
    monkeypatch.setattr(fleet_collector, "build_topology", lambda: local)
    monkeypatch.setattr(fleet_collector, "_read_peers", lambda: peers)

    def collect(peer: FleetPeerConfig) -> FleetHostSnapshot:
        if peer.id == "peer-a":
            return _host(peer.id, _snapshot(peer.id, []))
        return FleetHostSnapshot(
            id=peer.id,
            name=peer.name,
            host=peer.name,
            status="unreachable",
            topology=None,
            error="connection failed",
        )

    monkeypatch.setattr(fleet_collector, "_remote_topology", collect)

    response = fleet_collector.collect_fleet()

    assert [(host.id, host.status) for host in response.hosts] == [
        ("local", "online"),
        ("peer-a", "online"),
        ("peer-b", "unreachable"),
    ]
