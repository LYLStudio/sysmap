import ipaddress
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator

from app.model.topology import StrictModel, TopologySnapshot


class FleetPeerConfig(StrictModel):
    id: str = Field(min_length=1, pattern=r"^[A-Za-z0-9_.-]+$")
    name: str = Field(min_length=1)
    url: str = Field(min_length=1)
    token: SecretStr

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        if value == "local":
            raise ValueError("'local' is reserved for this collector")
        return value

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        parsed = urlsplit(value)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("url must be an HTTP(S) base URL without credentials or query")
        try:
            parsed.port
        except ValueError as exc:
            raise ValueError("url must contain a valid port") from exc
        if parsed.scheme == "http":
            try:
                loopback = ipaddress.ip_address(parsed.hostname).is_loopback
            except ValueError:
                loopback = parsed.hostname.lower() == "localhost"
            if not loopback:
                raise ValueError("remote peer URLs must use HTTPS")
        return value.rstrip("/")

    @field_validator("token")
    @classmethod
    def validate_token(cls, value: SecretStr) -> SecretStr:
        if len(value.get_secret_value()) < 32:
            raise ValueError("token must contain at least 32 characters")
        return value


class FleetConfig(StrictModel):
    hosts: list[FleetPeerConfig] = Field(default_factory=list)

    @field_validator("hosts")
    @classmethod
    def validate_unique_hosts(cls, hosts: list[FleetPeerConfig]) -> list[FleetPeerConfig]:
        host_ids = [host.id for host in hosts]
        if len(host_ids) != len(set(host_ids)):
            raise ValueError("host IDs must be unique")
        return hosts


class FleetHostSnapshot(StrictModel):
    id: str
    name: str
    host: str
    status: Literal["online", "unreachable"]
    topology: TopologySnapshot | None
    error: str | None = None


class FleetNetworkLink(StrictModel):
    id: str
    source_host_id: str
    source_host: str
    source_pid: int
    source_endpoint_id: str
    source_address: str
    target_host_id: str
    target_host: str
    target_pid: int
    target_endpoint_id: str
    target_address: str


class FleetTopologyResponse(StrictModel):
    hosts: list[FleetHostSnapshot]
    network_links: list[FleetNetworkLink] = Field(default_factory=list)
