import io
import json
import stat
import subprocess
import tarfile
from pathlib import Path
from subprocess import CompletedProcess

import pytest
from pydantic import ValidationError

from app.collector.fleet import load_fleet_config
from app.deployment import manager
from app.deployment.manager import DeploymentError
from app.model.deployment import RemoteDeploymentSettings


def _settings(**overrides: object) -> RemoteDeploymentSettings:
    values: dict[str, object] = {
        "id": "edge-1",
        "name": "Edge host",
        "sshHost": "edge.example",
        "sshPort": 22,
        "sshUser": "operator",
        "bindHost": "0.0.0.0",
        "serviceHost": "edge.example",
        "servicePort": 8443,
        "installDir": "/home/operator/sysmap",
        "tlsEnabled": True,
        "tlsCertPath": "/home/operator/certs/collector.crt",
        "tlsKeyPath": "/home/operator/certs/collector.key",
        "caFile": None,
        "bearerEnabled": True,
        "allowInsecureRemote": False,
    }
    values.update(overrides)
    return RemoteDeploymentSettings.model_validate(values)


def _archive(path: Path, *, unsafe_member: str | None = None) -> None:
    with tarfile.open(path, mode="w:gz") as archive:
        executable = tarfile.TarInfo("sysmap-linux-x86_64/sysmap")
        executable.mode = 0o755
        executable.size = 8
        archive.addfile(executable, fileobj=io.BytesIO(b"sysmap!!"))
        directory = tarfile.TarInfo("sysmap-linux-x86_64/_internal/")
        directory.type = tarfile.DIRTYPE
        archive.addfile(directory)
        if unsafe_member:
            unsafe = tarfile.TarInfo(unsafe_member)
            unsafe.size = 1
            archive.addfile(unsafe, fileobj=io.BytesIO(b"x"))


def test_remote_settings_require_explicit_confirmation_for_insecure_options() -> None:
    with pytest.raises(ValidationError, match="confirm the remote exposure warning"):
        _settings(
            tlsEnabled=False,
            tlsCertPath=None,
            tlsKeyPath=None,
            bearerEnabled=False,
        )

    settings = _settings(
        tlsEnabled=False,
        tlsCertPath=None,
        tlsKeyPath=None,
        bearerEnabled=False,
        allowInsecureRemote=True,
    )

    assert settings.allow_insecure_remote is True


def test_remote_settings_reject_unsafe_paths_and_ssh_user_values() -> None:
    with pytest.raises(ValidationError, match="parent traversal"):
        _settings(installDir="/home/operator/../shared")
    with pytest.raises(ValidationError, match="absolute install directory"):
        _settings(installDir="//")
    with pytest.raises(ValidationError, match="valid SSH account"):
        _settings(sshUser="operator;touch /tmp/bad")


def test_saving_deployment_settings_persists_private_peer_token_atomically(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config_path = tmp_path / "sysmap" / "hosts.json"
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(config_path))

    result = manager.save_deployment_settings(_settings())
    saved_config = load_fleet_config()

    assert result.id == "edge-1"
    assert len(saved_config.hosts[0].token.get_secret_value()) >= 32
    assert saved_config.hosts[0].url == "https://edge.example:8443"
    assert saved_config.deployments[0].ssh_user == "operator"
    assert stat.S_IMODE(config_path.stat().st_mode) == 0o600
    saved_json = json.loads(config_path.read_text())
    assert saved_json["hosts"][0]["token"] == saved_config.hosts[0].token.get_secret_value()
    assert "token" not in saved_json["deployments"][0]


def test_saving_insecure_settings_requires_explicit_acknowledgment_and_disables_auth(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(tmp_path / "hosts.json"))
    settings = _settings(
        tlsEnabled=False,
        tlsCertPath=None,
        tlsKeyPath=None,
        bearerEnabled=False,
        allowInsecureRemote=True,
    )

    manager.save_deployment_settings(settings)
    peer = load_fleet_config().hosts[0]

    assert peer.url == "http://edge.example:8443"
    assert peer.token is None
    assert peer.allow_insecure_remote is True


def test_archive_validation_rejects_path_traversal(tmp_path: Path) -> None:
    archive_path = tmp_path / "unsafe.tar.gz"
    _archive(archive_path, unsafe_member="../outside")

    with pytest.raises(DeploymentError, match="unsafe path"):
        manager._validate_archive(archive_path)


def test_remote_command_uses_strict_host_key_checking_and_keeps_token_out_of_argv(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    token = "secret-token-value-not-for-argv"
    observed: dict[str, object] = {}
    real_run = subprocess.run

    def fake_run(command: list[str], **kwargs: object) -> CompletedProcess[str]:
        observed["command"] = command
        observed["script"] = kwargs["input"]
        return CompletedProcess(command, 0, stdout="running\n", stderr="")

    monkeypatch.setattr(manager.subprocess, "run", fake_run)

    result = manager._run_remote(
        _settings(installDir="/home/operator/sysmap release"),
        "status",
        token=token,
    )

    command = observed["command"]
    script = observed["script"]
    assert isinstance(command, list)
    assert "-oStrictHostKeyChecking=yes" in command
    assert "-oBatchMode=yes" in command
    assert token not in " ".join(command)
    assert f"PEER_TOKEN={token}" in str(script)
    assert "INSTALL_DIR='/home/operator/sysmap release'" in str(script)
    assert result == "running"
    syntax = real_run(["sh", "-n"], input=str(script), text=True, capture_output=True)
    assert syntax.returncode == 0, syntax.stderr


def test_profile_json_does_not_expose_token_in_deployment_view() -> None:
    profile = _settings()

    assert "token" not in json.dumps(profile.model_dump(mode="json", by_alias=True))

