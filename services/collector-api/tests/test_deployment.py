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
from app.model.deployment import RemoteApiDefaults, RemoteDeploymentTarget


def _defaults(**overrides: object) -> RemoteApiDefaults:
    values: dict[str, object] = {
        "bindHost": "0.0.0.0",
        "servicePort": 8443,
        "tlsEnabled": True,
        "tlsCertPath": "/etc/sysmap/collector.crt",
        "tlsKeyPath": "/etc/sysmap/collector.key",
        "caFile": None,
        "bearerEnabled": True,
        "allowInsecureRemote": False,
    }
    values.update(overrides)
    return RemoteApiDefaults.model_validate(values)


def _target(**overrides: object) -> RemoteDeploymentTarget:
    values: dict[str, object] = {
        "id": "edge-1",
        "name": "Edge host",
        "sshHost": "edge.example",
        "sshPort": 22,
        "sshUser": "operator",
        "serviceHost": "edge.example",
        "installDir": "/home/operator/sysmap",
        "authMethod": "key",
    }
    values.update(overrides)
    return RemoteDeploymentTarget.model_validate(values)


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


def test_remote_api_defaults_require_explicit_confirmation_for_insecure_options() -> None:
    with pytest.raises(ValidationError, match="confirm the remote exposure warning"):
        _defaults(
            tlsEnabled=False,
            tlsCertPath=None,
            tlsKeyPath=None,
            bearerEnabled=False,
        )

    defaults = _defaults(
        tlsEnabled=False,
        tlsCertPath=None,
        tlsKeyPath=None,
        bearerEnabled=False,
        allowInsecureRemote=True,
    )

    assert defaults.allow_insecure_remote is True


def test_deployment_target_rejects_unsafe_paths_and_ssh_user_values() -> None:
    with pytest.raises(ValidationError, match="parent traversal"):
        _target(installDir="/home/operator/../shared")
    with pytest.raises(ValidationError, match="absolute install directory"):
        _target(installDir="//")
    with pytest.raises(ValidationError, match="valid SSH account"):
        _target(sshUser="operator;touch /tmp/bad")


def test_saving_api_defaults_and_target_separately_persists_private_token(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config_path = tmp_path / "sysmap" / "hosts.json"
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(config_path))

    manager.save_api_defaults(_defaults())
    result = manager.save_deployment_target(
        _target(authMethod="password")
    )
    saved_config = load_fleet_config()

    assert result.id == "edge-1"
    assert len(saved_config.hosts[0].token.get_secret_value()) >= 32
    assert saved_config.hosts[0].url == "https://edge.example:8443"
    assert saved_config.api_defaults == _defaults()
    assert saved_config.deployment_targets[0].ssh_user == "operator"
    assert saved_config.deployment_targets[0].auth_method == "password"
    assert stat.S_IMODE(config_path.stat().st_mode) == 0o600
    saved_json = json.loads(config_path.read_text())
    assert saved_json["hosts"][0]["token"] == saved_config.hosts[0].token.get_secret_value()
    assert "sshPassword" not in json.dumps(saved_json)
    assert "sshHost" not in saved_json["apiDefaults"]
    assert "tlsEnabled" not in saved_json["deploymentTargets"][0]


def test_target_duplicates_use_ssh_connection_not_install_directory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(tmp_path / "hosts.json"))
    manager.save_api_defaults(_defaults())
    manager.save_deployment_target(_target())

    with pytest.raises(DeploymentError, match="already uses this SSH connection"):
        manager.save_deployment_target(
            _target(id="edge-2", sshHost="EDGE.EXAMPLE.", installDir="/opt/sysmap")
        )

    manager.save_deployment_target(
        _target(id="edge-2", sshHost="other.example")
    )
    saved_config = load_fleet_config()
    assert {target.id for target in saved_config.deployment_targets} == {"edge-1", "edge-2"}


def test_removing_deployment_target_removes_peer_but_keeps_api_defaults(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(tmp_path / "hosts.json"))
    manager.save_api_defaults(_defaults())
    manager.save_deployment_target(_target())

    manager.delete_deployment_target("edge-1")

    saved_config = load_fleet_config()
    assert saved_config.api_defaults == _defaults()
    assert saved_config.deployment_targets == []
    assert saved_config.hosts == []
    with pytest.raises(KeyError):
        manager.delete_deployment_target("edge-1")


def test_saving_insecure_api_defaults_requires_acknowledgment_and_disables_auth(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(tmp_path / "hosts.json"))
    manager.save_api_defaults(
        _defaults(
            tlsEnabled=False,
            tlsCertPath=None,
            tlsKeyPath=None,
            bearerEnabled=False,
            allowInsecureRemote=True,
        )
    )
    manager.save_deployment_target(_target())
    peer = load_fleet_config().hosts[0]

    assert peer.url == "http://edge.example:8443"
    assert peer.token is None
    assert peer.allow_insecure_remote is True


def test_legacy_deployment_profiles_migrate_into_separate_scopes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "hosts.json"
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(path))
    path.write_text(json.dumps({
        "hosts": [],
        "deployments": [{
            "id": "legacy-edge",
            "name": "Legacy edge",
            "sshHost": "edge.example",
            "sshPort": 22,
            "sshUser": "operator",
            "bindHost": "0.0.0.0",
            "serviceHost": "edge.example",
            "servicePort": 8443,
            "installDir": "/home/operator/sysmap",
            "tlsEnabled": True,
            "tlsCertPath": "/etc/sysmap/collector.crt",
            "tlsKeyPath": "/etc/sysmap/collector.key",
            "caFile": None,
            "bearerEnabled": True,
            "allowInsecureRemote": False,
        }],
    }))

    config = load_fleet_config()

    assert config.api_defaults is not None
    assert config.api_defaults.service_port == 8443
    assert config.deployment_targets[0].ssh_host == "edge.example"
    assert config.deployment_targets[0].auth_method == "key"


def test_archive_validation_rejects_path_traversal(tmp_path: Path) -> None:
    archive_path = tmp_path / "unsafe.tar.gz"
    _archive(archive_path, unsafe_member="../outside")

    with pytest.raises(DeploymentError, match="unsafe path"):
        manager._validate_archive(archive_path)


def test_remote_key_command_uses_strict_host_checking_and_keeps_token_out_of_argv(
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
        _target(installDir="/home/operator/sysmap release"),
        _defaults(),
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


def test_password_auth_uses_ephemeral_askpass_and_redacts_auth_failures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    password = "control-room secret"
    observed: dict[str, object] = {}
    real_run = subprocess.run

    def fake_run(command: list[str], **kwargs: object) -> CompletedProcess[str]:
        observed["command"] = command
        observed["script"] = kwargs["input"]
        observed["environment"] = kwargs["env"]
        assert "pass_fds" not in kwargs
        askpass = Path(kwargs["env"]["SSH_ASKPASS"])
        observed["askpass_script"] = askpass.read_text()
        password_file = next(askpass.parent.glob("password"))
        observed["password_file"] = password_file
        observed["password_file_mode"] = stat.S_IMODE(password_file.stat().st_mode)
        askpass_result = real_run(
            [str(askpass)],
            text=True,
            capture_output=True,
            env=kwargs["env"],
            close_fds=True,
        )
        observed["askpass_output"] = askpass_result.stdout
        syntax = real_run(["sh", "-n"], input=askpass.read_text(), text=True, capture_output=True)
        assert syntax.returncode == 0, syntax.stderr
        return CompletedProcess(command, 255, stdout="", stderr=f"Permission denied: {password}")

    monkeypatch.setattr(manager.subprocess, "run", fake_run)

    with pytest.raises(DeploymentError) as error:
        manager._run_remote(
            _target(authMethod="password"),
            _defaults(),
            "status",
            ssh_password=password,
        )

    command = observed["command"]
    environment = observed["environment"]
    assert isinstance(command, list)
    assert password not in " ".join(command)
    assert isinstance(environment, dict)
    assert all(password not in str(value) for value in environment.values())
    assert password not in str(observed["askpass_script"])
    assert observed["askpass_output"] == f"{password}\n"
    assert observed["password_file_mode"] == 0o600
    assert not Path(observed["password_file"]).exists()
    assert "-oBatchMode=no" in command
    assert "-oPubkeyAuthentication=no" in command
    assert "-oStrictHostKeyChecking=yes" in command
    assert "[redacted]" in str(error.value)
    assert password not in str(error.value)


def test_password_auth_requires_credentials_and_rejects_newline_passwords() -> None:
    target = _target(authMethod="password")
    with pytest.raises(DeploymentError, match="Enter the SSH password"):
        manager._validate_password_mode(target, None)
    with pytest.raises(DeploymentError, match="one line"):
        manager._validate_password_mode(target, "password\ninjected")


def test_profile_json_does_not_expose_peer_token_in_deployment_view(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SYSMAP_HOSTS_FILE", str(tmp_path / "hosts.json"))
    manager.save_api_defaults(_defaults())
    manager.save_deployment_target(_target(authMethod="password"))
    configuration = manager.get_deployment_configuration()

    serialized = json.dumps(configuration.model_dump(mode="json", by_alias=True))
    assert "token" not in serialized
    assert "operator password" not in serialized
