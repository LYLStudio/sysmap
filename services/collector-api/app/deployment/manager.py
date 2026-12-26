import ipaddress
import os
import re
import secrets
import shlex
import subprocess
import tarfile
import tempfile
import uuid
from pathlib import Path, PurePosixPath

from pydantic import SecretStr

from app.collector.fleet import (
    FleetConfigurationError,
    load_fleet_config,
    update_fleet_config,
)
from app.model.deployment import (
    RemoteApiDefaults,
    RemoteDeploymentConfiguration,
    RemoteDeploymentResult,
    RemoteDeploymentTarget,
)
from app.model.fleet import FleetConfig, FleetPeerConfig

MAX_ARCHIVE_BYTES = 128 * 1024 * 1024
MAX_UNPACKED_BYTES = 512 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 20_000
REMOTE_SCRIPT_TIMEOUT = 45
REMOTE_DEPLOY_TIMEOUT = 180


class DeploymentError(RuntimeError):
    pass


def _fleet_peer_url(
    target: RemoteDeploymentTarget,
    defaults: RemoteApiDefaults,
) -> str:
    scheme = "https" if defaults.tls_enabled else "http"
    try:
        address = ipaddress.ip_address(target.service_host)
    except ValueError:
        host = target.service_host
    else:
        host = f"[{target.service_host}]" if address.version == 6 else target.service_host
    return f"{scheme}://{host}:{defaults.service_port}"


def _peer_for_target(
    target: RemoteDeploymentTarget,
    defaults: RemoteApiDefaults,
    current: FleetPeerConfig | None,
) -> FleetPeerConfig:
    token = (
        current.token
        if defaults.bearer_enabled and current and current.token
        else SecretStr(secrets.token_urlsafe(32))
        if defaults.bearer_enabled
        else None
    )
    return FleetPeerConfig(
        id=target.id,
        name=target.name,
        url=_fleet_peer_url(target, defaults),
        token=token,
        tls_enabled=defaults.tls_enabled,
        ca_file=defaults.ca_file,
        allow_insecure_remote=defaults.allow_insecure_remote,
    )


def _ssh_connection_key(target: RemoteDeploymentTarget) -> tuple[str, int, str]:
    host = target.ssh_host.rstrip(".")
    try:
        host = ipaddress.ip_address(host).compressed
    except ValueError:
        host = host.lower()
    return host, target.ssh_port, target.ssh_user


def save_api_defaults(defaults: RemoteApiDefaults) -> RemoteApiDefaults:
    if defaults.ca_file and not Path(defaults.ca_file).is_file():
        raise DeploymentError(f"CA file does not exist on this host: {defaults.ca_file}")

    def update(config: FleetConfig) -> FleetConfig:
        peers_by_id = {peer.id: peer for peer in config.hosts}
        deployment_ids = {target.id for target in config.deployment_targets}
        peers = [peer for peer in config.hosts if peer.id not in deployment_ids]
        peers.extend(
            _peer_for_target(target, defaults, peers_by_id.get(target.id))
            for target in config.deployment_targets
        )
        if len(peers) > 64:
            raise DeploymentError("At most 64 remote hosts can be configured")
        return FleetConfig(
            hosts=peers,
            api_defaults=defaults,
            deployment_targets=config.deployment_targets,
        )

    try:
        update_fleet_config(update)
    except FleetConfigurationError as exc:
        raise DeploymentError(str(exc)) from exc
    return defaults


def save_deployment_target(target: RemoteDeploymentTarget) -> RemoteDeploymentTarget:
    def update(config: FleetConfig) -> FleetConfig:
        defaults = config.api_defaults
        if defaults is None:
            raise DeploymentError("Save the remote API defaults before adding a target")
        current_peer = next((peer for peer in config.hosts if peer.id == target.id), None)
        target_key = _ssh_connection_key(target)
        if any(
            _ssh_connection_key(item) == target_key
            for item in config.deployment_targets
            if item.id != target.id
        ):
            raise DeploymentError(
                "Another deployment target already uses this SSH connection "
                "(host, port, and account)"
            )
        targets = [item for item in config.deployment_targets if item.id != target.id]
        targets.append(target)
        peers = [peer for peer in config.hosts if peer.id != target.id]
        peers.append(_peer_for_target(target, defaults, current_peer))
        if len(peers) > 64 or len(targets) > 64:
            raise DeploymentError("At most 64 remote hosts can be configured")
        return FleetConfig(
            hosts=peers,
            api_defaults=defaults,
            deployment_targets=targets,
        )

    try:
        update_fleet_config(update)
    except FleetConfigurationError as exc:
        raise DeploymentError(str(exc)) from exc
    return target


def delete_deployment_target(host_id: str) -> None:
    def update(config: FleetConfig) -> FleetConfig:
        targets = [item for item in config.deployment_targets if item.id != host_id]
        if len(targets) == len(config.deployment_targets):
            raise KeyError(host_id)
        return FleetConfig(
            hosts=[peer for peer in config.hosts if peer.id != host_id],
            api_defaults=config.api_defaults,
            deployment_targets=targets,
        )

    try:
        update_fleet_config(update)
    except FleetConfigurationError as exc:
        raise DeploymentError(str(exc)) from exc


def get_deployment_configuration() -> RemoteDeploymentConfiguration:
    try:
        config = load_fleet_config(allow_missing=True)
    except FleetConfigurationError as exc:
        raise DeploymentError(str(exc)) from exc
    return RemoteDeploymentConfiguration(
        api_defaults=config.api_defaults,
        targets=config.deployment_targets,
    )


def get_deployment(
    host_id: str,
) -> tuple[RemoteDeploymentTarget, RemoteApiDefaults, FleetPeerConfig]:
    try:
        config = load_fleet_config()
    except FleetConfigurationError as exc:
        raise DeploymentError(str(exc)) from exc
    target = next((item for item in config.deployment_targets if item.id == host_id), None)
    if target is None:
        raise KeyError(host_id)
    if config.api_defaults is None:
        raise DeploymentError("Remote API defaults are not configured")
    peer = next((item for item in config.hosts if item.id == host_id), None)
    if peer is None:
        raise DeploymentError("The peer collection settings are missing for this target")
    return target, config.api_defaults, peer


def _validate_password_mode(
    target: RemoteDeploymentTarget,
    password: str | None,
) -> None:
    if target.auth_method == "password" and not password:
        raise DeploymentError("Enter the SSH password for this operation")
    if target.auth_method == "key" and password is not None:
        raise DeploymentError("A password was supplied for a key-authenticated target")
    if password is not None and (
        len(password.encode("utf-8")) > 512
        or any(character in password for character in "\x00\r\n")
    ):
        raise DeploymentError("SSH password must be at most 512 UTF-8 bytes and one line")


def _run_ssh(
    command: list[str],
    *,
    input_text: str | None = None,
    password: str | None,
    timeout: int,
    action: str,
) -> subprocess.CompletedProcess[str]:
    if password is None:
        try:
            return subprocess.run(
                command,
                input=input_text,
                text=True,
                capture_output=True,
                timeout=timeout,
                check=False,
            )
        except FileNotFoundError as exc:
            raise DeploymentError("OpenSSH client is unavailable on the control host") from exc
        except subprocess.TimeoutExpired as exc:
            raise DeploymentError(f"SSH {action} timed out") from exc
        except OSError as exc:
            raise DeploymentError(f"Could not run SSH {action}: {exc}") from exc

    helper_directory: str | None = None
    try:
        helper_directory = tempfile.mkdtemp(prefix="sysmap-ssh-askpass-")
        password_file = Path(helper_directory) / "password"
        password_fd = os.open(password_file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        try:
            payload = ((password + "\n") * 3).encode("utf-8")
            offset = 0
            while offset < len(payload):
                offset += os.write(password_fd, payload[offset:])
        finally:
            os.close(password_fd)
        helper = Path(helper_directory) / "askpass"
        helper.write_text(
            "#!/bin/sh\n"
            f"IFS= read -r answer < {shlex.quote(str(password_file))}\n"
            "printf '%s\\n' \"$answer\"\n",
            encoding="utf-8",
        )
        helper.chmod(0o700)

        environment = os.environ.copy()
        environment["SSH_ASKPASS"] = str(helper)
        environment["SSH_ASKPASS_REQUIRE"] = "force"
        environment.setdefault("DISPLAY", ":sysmap")
        try:
            return subprocess.run(
                command,
                input=input_text,
                text=True,
                capture_output=True,
                timeout=timeout,
                check=False,
                env=environment,
            )
        except FileNotFoundError as exc:
            raise DeploymentError("OpenSSH client is unavailable on the control host") from exc
        except subprocess.TimeoutExpired as exc:
            raise DeploymentError(f"SSH {action} timed out") from exc
        except OSError as exc:
            raise DeploymentError(f"Could not run SSH {action}: {exc}") from exc
    except OSError as exc:
        raise DeploymentError(f"Could not prepare SSH password authentication: {exc}") from exc
    finally:
        if helper_directory is not None:
            Path(helper_directory, "askpass").unlink(missing_ok=True)
            Path(helper_directory, "password").unlink(missing_ok=True)
            Path(helper_directory).rmdir()


def _redact(message: str, *secrets_to_redact: str) -> str:
    for secret in secrets_to_redact:
        if secret:
            message = message.replace(secret, "[redacted]")
    return message


def _host_argument(host: str, *, scp: bool = False) -> str:
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return host
    if scp and address.version == 6:
        return f"[{host}]"
    return host


def _remote_name(target: RemoteDeploymentTarget) -> str:
    return f"{target.ssh_user}@{_host_argument(target.ssh_host)}"


def _ssh_options(target: RemoteDeploymentTarget, password_auth: bool = False) -> list[str]:
    options = [
        "-p",
        str(target.ssh_port),
        "-oStrictHostKeyChecking=yes",
        "-oConnectTimeout=10",
        "-oServerAliveInterval=15",
        "-oServerAliveCountMax=2",
    ]
    if password_auth:
        options.extend(
            [
                "-oBatchMode=no",
                "-oPubkeyAuthentication=no",
                "-oPreferredAuthentications=password,keyboard-interactive",
            ]
        )
    else:
        options.append("-oBatchMode=yes")
    return options


def _run_remote(
    target: RemoteDeploymentTarget,
    defaults: RemoteApiDefaults,
    action: str,
    *,
    bundle_name: str = "",
    archive_path: str = "",
    release_id: str = "",
    token: str = "",
    ssh_password: str | None = None,
    timeout: int = REMOTE_SCRIPT_TIMEOUT,
) -> str:
    _validate_password_mode(target, ssh_password)
    values = {
        "ACTION": action,
        "HOST_ID": target.id,
        "INSTALL_DIR": target.install_dir,
        "BUNDLE_NAME": bundle_name,
        "ARCHIVE_PATH": archive_path,
        "RELEASE_ID": release_id,
        "BIND_HOST": defaults.bind_host,
        "SERVICE_PORT": str(defaults.service_port),
        "TLS_ENABLED": "1" if defaults.tls_enabled else "0",
        "TLS_CERT_PATH": defaults.tls_cert_path or "",
        "TLS_KEY_PATH": defaults.tls_key_path or "",
        "BEARER_ENABLED": "1" if defaults.bearer_enabled else "0",
        "PEER_TOKEN": token,
        "ALLOW_INSECURE": "1" if defaults.allow_insecure_remote else "0",
    }
    assignments = "\n".join(f"{key}={shlex.quote(value)}" for key, value in values.items())
    script = f"""#!/bin/sh
set -eu
{assignments}
state_dir="$INSTALL_DIR/.sysmap-$HOST_ID"
pid_file="$state_dir/collector.pid"
binary="$INSTALL_DIR/current/sysmap"

is_running() {{
  [ -r "$pid_file" ] || return 1
  pid=$(cat "$pid_file" 2>/dev/null || true)
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  [ -e "/proc/$pid/exe" ] || return 1
  executable=$(readlink "/proc/$pid/exe" 2>/dev/null || true)
  case "$executable" in
    "$INSTALL_DIR"/releases/sysmap-linux-*/sysmap) kill -0 "$pid" 2>/dev/null ;;
    *) return 1 ;;
  esac
}}

case "$ACTION" in
  preflight)
    command -v tar >/dev/null
    command -v readlink >/dev/null
    uname -s
    uname -m
    ;;
  deploy)
    if is_running; then
      echo "Stop the collector before deploying an update." >&2
      exit 2
    fi
    mkdir -p "$INSTALL_DIR/releases"
    stage_dir=""
    cleanup_deploy() {{
      if [ -n "$stage_dir" ]; then rm -rf "$stage_dir"; fi
      rm -f "$ARCHIVE_PATH"
    }}
    trap cleanup_deploy EXIT HUP INT TERM
    stage_dir=$(mktemp -d "$INSTALL_DIR/.sysmap-stage-$HOST_ID.XXXXXX")
    tar -xzf "$ARCHIVE_PATH" -C "$stage_dir" --no-same-owner --no-same-permissions
    test -x "$stage_dir/$BUNDLE_NAME/sysmap"
    release_name="$BUNDLE_NAME-$RELEASE_ID"
    mv "$stage_dir/$BUNDLE_NAME" "$INSTALL_DIR/releases/$release_name"
    link_tmp="$INSTALL_DIR/.sysmap-current-$HOST_ID-$RELEASE_ID"
    ln -s "releases/$release_name" "$link_tmp"
    mv -Tf "$link_tmp" "$INSTALL_DIR/current"
    echo "Portable release deployed: $release_name"
    ;;
  start)
    if is_running; then
      echo "Collector is already running."
      exit 0
    fi
    test -x "$binary" || {{
      echo "No deployed SysMap release was found." >&2
      exit 3
    }}
    if [ "$TLS_ENABLED" = "1" ]; then
      test -r "$TLS_CERT_PATH" || {{
        echo "TLS certificate is not readable: $TLS_CERT_PATH" >&2
        exit 4
      }}
      test -r "$TLS_KEY_PATH" || {{
        echo "TLS private key is not readable: $TLS_KEY_PATH" >&2
        exit 4
      }}
    fi
    umask 077
    mkdir -p "$state_dir"
    if [ "$TLS_ENABLED" = "1" ]; then
      if [ "$BEARER_ENABLED" = "1" ]; then
        nohup env SYSMAP_PEER_TOKEN="$PEER_TOKEN" "$binary" \
          --host "$BIND_HOST" --port "$SERVICE_PORT" \
          --ssl-certfile "$TLS_CERT_PATH" --ssl-keyfile "$TLS_KEY_PATH" \
          >"$state_dir/collector.log" 2>&1 </dev/null &
      else
        nohup env -u SYSMAP_PEER_TOKEN "$binary" \
          --host "$BIND_HOST" --port "$SERVICE_PORT" \
          --ssl-certfile "$TLS_CERT_PATH" --ssl-keyfile "$TLS_KEY_PATH" \
          --allow-insecure-remote >"$state_dir/collector.log" 2>&1 </dev/null &
      fi
    else
      if [ "$BEARER_ENABLED" = "1" ]; then
        nohup env SYSMAP_PEER_TOKEN="$PEER_TOKEN" "$binary" \
          --host "$BIND_HOST" --port "$SERVICE_PORT" --allow-insecure-remote \
          >"$state_dir/collector.log" 2>&1 </dev/null &
      else
        nohup env -u SYSMAP_PEER_TOKEN "$binary" \
          --host "$BIND_HOST" --port "$SERVICE_PORT" --allow-insecure-remote \
          >"$state_dir/collector.log" 2>&1 </dev/null &
      fi
    fi
    echo "$!" >"$pid_file"
    sleep 1
    if is_running; then
      echo "Collector started."
    else
      cat "$state_dir/collector.log" >&2
      rm -f "$pid_file"
      exit 5
    fi
    ;;
  stop)
    if ! is_running; then
      rm -f "$pid_file"
      echo "Collector is stopped."
      exit 0
    fi
    pid=$(cat "$pid_file")
    kill -TERM "$pid"
    attempt=0
    while is_running && [ "$attempt" -lt 15 ]; do
      sleep 1
      attempt=$((attempt + 1))
    done
    if is_running; then
      echo "Collector did not stop within 15 seconds." >&2
      exit 6
    fi
    rm -f "$pid_file"
    echo "Collector stopped."
    ;;
  status)
    if is_running; then echo "running"; else echo "stopped"; fi
    ;;
  *)
    echo "Unsupported deployment action." >&2
    exit 64
    ;;
esac
"""
    command = [
        "ssh",
        *_ssh_options(target, ssh_password is not None),
        _remote_name(target),
        "sh -s",
    ]
    completed = _run_ssh(
        command,
        input_text=script,
        password=ssh_password,
        timeout=timeout,
        action=action,
    )
    if completed.returncode != 0:
        message = completed.stderr.strip() or completed.stdout.strip()
        message = _redact(message, token, ssh_password or "")
        raise DeploymentError(
            f"SSH {action} failed: {message[:2000] or f'exit code {completed.returncode}'}"
        )
    return completed.stdout.strip()


def _validate_archive(path: Path) -> tuple[str, str]:
    if path.stat().st_size > MAX_ARCHIVE_BYTES:
        raise DeploymentError("Portable archive exceeds the 128 MB upload limit")
    try:
        with tarfile.open(path, mode="r:gz") as archive:
            members = archive.getmembers()
            if not members or len(members) > MAX_ARCHIVE_MEMBERS:
                raise DeploymentError("Portable archive contains an invalid number of files")
            names: set[str] = set()
            roots: set[str] = set()
            total_size = 0
            executable = None
            for member in members:
                member_path = PurePosixPath(member.name)
                if member_path.is_absolute() or ".." in member_path.parts:
                    raise DeploymentError("Portable archive contains an unsafe path")
                if not member_path.parts:
                    raise DeploymentError("Portable archive contains an empty path")
                normalized_name = str(member_path)
                if normalized_name in names:
                    raise DeploymentError("Portable archive contains duplicate paths")
                names.add(normalized_name)
                roots.add(member_path.parts[0])
                if not (member.isdir() or member.isfile()):
                    raise DeploymentError("Portable archive may not contain links or special files")
                if member.size < 0:
                    raise DeploymentError("Portable archive contains an invalid file size")
                total_size += member.size
                if total_size > MAX_UNPACKED_BYTES:
                    raise DeploymentError("Unpacked portable archive exceeds the 512 MB limit")
                if member_path.parts[-1] == "sysmap" and member.isfile():
                    if member.mode & 0o111:
                            executable = normalized_name
            if len(roots) != 1:
                raise DeploymentError("Portable archive must contain exactly one release directory")
            bundle_name = roots.pop()
            if not re.fullmatch(r"sysmap-linux-[A-Za-z0-9_.-]+", bundle_name):
                raise DeploymentError("Portable archive has an unexpected release directory")
            if executable != f"{bundle_name}/sysmap":
                raise DeploymentError("Portable archive does not contain the SysMap executable")
            architecture = bundle_name.removeprefix("sysmap-linux-")
            return bundle_name, architecture
    except (OSError, tarfile.TarError) as exc:
        raise DeploymentError(f"Could not inspect portable archive: {exc}") from exc


def _upload_archive(
    path: Path,
    target_settings: RemoteDeploymentTarget,
    ssh_password: str | None,
) -> str:
    _validate_password_mode(target_settings, ssh_password)
    remote_path = f"/tmp/sysmap-deploy-{target_settings.id}.tar.gz"
    target_host = _host_argument(target_settings.ssh_host, scp=True)
    target = f"{target_settings.ssh_user}@{target_host}:{remote_path}"
    command = [
        "scp",
        "-P",
        str(target_settings.ssh_port),
        *_ssh_options(target_settings, ssh_password is not None)[2:],
        str(path),
        target,
    ]
    completed = _run_ssh(
        command,
        password=ssh_password,
        timeout=REMOTE_DEPLOY_TIMEOUT,
        action="SCP upload",
    )
    if completed.returncode != 0:
        message = completed.stderr.strip() or completed.stdout.strip()
        message = _redact(message, ssh_password or "")
        raise DeploymentError(f"SCP upload failed: {message[:2000] or completed.returncode}")
    return remote_path


def _invoke(
    target: RemoteDeploymentTarget,
    defaults: RemoteApiDefaults,
    peer: FleetPeerConfig,
    action: str,
    ssh_password: str | None,
) -> str:
    token = peer.token.get_secret_value() if peer.token else ""
    return _run_remote(
        target,
        defaults,
        action,
        token=token,
        ssh_password=ssh_password,
    )


def _result(
    target: RemoteDeploymentTarget,
    operation: str,
    state: str,
    message: str,
) -> RemoteDeploymentResult:
    return RemoteDeploymentResult(
        host_id=target.id,
        operation=operation,
        state=state,
        message=message,
    )


def deploy_archive(
    target: RemoteDeploymentTarget,
    defaults: RemoteApiDefaults,
    peer: FleetPeerConfig,
    archive_path: Path,
    ssh_password: str | None = None,
) -> RemoteDeploymentResult:
    _validate_password_mode(target, ssh_password)
    bundle_name, architecture = _validate_archive(archive_path)
    preflight = _run_remote(
        target,
        defaults,
        "preflight",
        ssh_password=ssh_password,
    ).splitlines()
    if len(preflight) < 2 or preflight[0] != "Linux":
        raise DeploymentError("The SSH target is not a supported Linux host")
    if preflight[1] != architecture:
        raise DeploymentError(
            f"Portable archive architecture {architecture} does not match remote {preflight[1]}"
        )
    remote_archive = _upload_archive(archive_path, target, ssh_password)
    token = peer.token.get_secret_value() if peer.token else ""
    message = _run_remote(
        target,
        defaults,
        "deploy",
        bundle_name=bundle_name,
        archive_path=remote_archive,
        release_id=uuid.uuid4().hex[:12],
        token=token,
        ssh_password=ssh_password,
        timeout=REMOTE_DEPLOY_TIMEOUT,
    )
    return _result(target, "deploy", "deployed", message or "Portable release deployed.")


def start_deployment(
    target: RemoteDeploymentTarget,
    defaults: RemoteApiDefaults,
    peer: FleetPeerConfig,
    ssh_password: str | None = None,
) -> RemoteDeploymentResult:
    message = _invoke(target, defaults, peer, "start", ssh_password)
    return _result(target, "start", "running", message or "Collector started.")


def stop_deployment(
    target: RemoteDeploymentTarget,
    defaults: RemoteApiDefaults,
    peer: FleetPeerConfig,
    ssh_password: str | None = None,
) -> RemoteDeploymentResult:
    message = _invoke(target, defaults, peer, "stop", ssh_password)
    return _result(target, "stop", "stopped", message or "Collector stopped.")


def deployment_status(
    target: RemoteDeploymentTarget,
    defaults: RemoteApiDefaults,
    peer: FleetPeerConfig,
    ssh_password: str | None = None,
) -> RemoteDeploymentResult:
    message = _invoke(target, defaults, peer, "status", ssh_password)
    state = "running" if message.strip() == "running" else "stopped"
    return _result(target, "status", state, f"Collector is {state}.")
