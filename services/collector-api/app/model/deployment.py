import ipaddress
import re
from pathlib import PurePosixPath
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.model.topology import StrictModel

_HOST_LABEL = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
_USER = re.compile(r"^[A-Za-z_][A-Za-z0-9_.-]{0,31}$")


def _validate_host(value: str) -> str:
    try:
        ipaddress.ip_address(value)
        return value
    except ValueError:
        labels = value.rstrip(".").split(".")
        if not labels or any(not _HOST_LABEL.fullmatch(label) for label in labels):
            raise ValueError("must be an IP address or DNS hostname")
        return value


def _validate_absolute_path(value: str | None) -> str | None:
    if value is None:
        return value
    path = PurePosixPath(value)
    if not path.is_absolute() or ".." in path.parts or "\n" in value or "\r" in value:
        raise ValueError("must be an absolute path without parent traversal")
    return value


class RemoteApiDefaults(StrictModel):
    bind_host: str = "0.0.0.0"
    service_port: int = Field(default=8443, ge=1, le=65535)
    tls_enabled: bool = True
    tls_cert_path: str | None = None
    tls_key_path: str | None = None
    ca_file: str | None = None
    bearer_enabled: bool = True
    allow_insecure_remote: bool = False

    @field_validator("bind_host")
    @classmethod
    def validate_bind_host(cls, value: str) -> str:
        try:
            ipaddress.ip_address(value)
        except ValueError as exc:
            raise ValueError("must be an IPv4 or IPv6 bind address") from exc
        return value

    @field_validator("tls_cert_path", "tls_key_path", "ca_file")
    @classmethod
    def validate_file_paths(cls, value: str | None) -> str | None:
        return _validate_absolute_path(value)

    @model_validator(mode="after")
    def validate_security_settings(self) -> "RemoteApiDefaults":
        if self.tls_enabled and not (self.tls_cert_path and self.tls_key_path):
            raise ValueError("TLS requires both remote certificate and key paths")
        if not self.tls_enabled and (self.tls_cert_path or self.tls_key_path or self.ca_file):
            raise ValueError("TLS certificate, key, and CA paths require TLS to be enabled")
        if (not self.tls_enabled or not self.bearer_enabled) and not self.allow_insecure_remote:
            raise ValueError(
                "confirm the remote exposure warning when TLS or bearer authentication is disabled"
            )
        return self


class RemoteDeploymentTarget(StrictModel):
    id: str = Field(min_length=1, pattern=r"^[A-Za-z0-9_.-]+$")
    name: str = Field(min_length=1, max_length=80)
    ssh_host: str = Field(min_length=1, max_length=253)
    ssh_port: int = Field(default=22, ge=1, le=65535)
    ssh_user: str = Field(min_length=1, max_length=32)
    service_host: str = Field(min_length=1, max_length=253)
    install_dir: str = Field(min_length=2, max_length=512)
    auth_method: Literal["key", "password"] = "key"

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        if value == "local":
            raise ValueError("'local' is reserved for this collector")
        return value

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        if not value.strip() or any(ord(character) < 32 for character in value):
            raise ValueError("must be a non-empty display name without control characters")
        return value

    @field_validator("ssh_host", "service_host")
    @classmethod
    def validate_host(cls, value: str) -> str:
        return _validate_host(value)

    @field_validator("ssh_user")
    @classmethod
    def validate_ssh_user(cls, value: str) -> str:
        if not _USER.fullmatch(value):
            raise ValueError("must be a valid SSH account name")
        return value

    @field_validator("install_dir")
    @classmethod
    def validate_install_dir(cls, value: str) -> str:
        path = PurePosixPath(value)
        normalized = value.rstrip("/")
        if (
            not path.is_absolute()
            or normalized in ("", "/")
            or ".." in path.parts
            or "\n" in value
            or "\r" in value
        ):
            raise ValueError("must be an absolute install directory without parent traversal")
        return normalized


class LegacyRemoteDeploymentSettings(StrictModel):
    id: str
    name: str
    ssh_host: str
    ssh_port: int
    ssh_user: str
    bind_host: str
    service_host: str
    service_port: int
    install_dir: str
    tls_enabled: bool
    tls_cert_path: str | None
    tls_key_path: str | None
    ca_file: str | None
    bearer_enabled: bool
    allow_insecure_remote: bool


class RemoteDeploymentConfiguration(StrictModel):
    api_defaults: RemoteApiDefaults | None = None
    targets: list[RemoteDeploymentTarget] = Field(default_factory=list)


class RemoteDeploymentResult(StrictModel):
    host_id: str
    operation: Literal["deploy", "start", "stop", "status"]
    state: Literal["deployed", "running", "stopped"]
    message: str
