import ipaddress
import re
import secrets
import shlex
import subprocess
import tarfile
import uuid
from pathlib import Path, PurePosixPath

from pydantic import SecretStr

from app.collector.fleet import (
    FleetConfigurationError,
    load_fleet_config,
    update_fleet_config,
)
from app.model.deployment import (
    RemoteDeploymentResult,
    RemoteDeploymentSettings,
)
from app.model.fleet import FleetConfig, FleetPeerConfig

MAX_ARCHIVE_BYTES = 128 * 1024 * 1024
MAX_UNPACKED_BYTES = 512 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 20_000
REMOTE_SCRIPT_TIMEOUT = 45
REMOTE_DEPLOY_TIMEOUT = 180


class DeploymentError(RuntimeError):
    pass


def _fleet_peer_url(settings: RemoteDeploymentSettings) -> str:
    scheme = "https" if settings.tls_enabled else "http"
    try:
        address = ipaddress.ip_address(settings.service_host)
    except ValueError:
        host = settings.service_host
    else:
        host = f"[{settings.service_host}]" if address.version == 6 else settings.service_host
    return f"{scheme}://{host}:{settings.service_port}"


def save_deployment_settings(settings: RemoteDeploymentSettings) -> RemoteDeploymentSettings:
    if settings.ca_file and not Path(settings.ca_file).is_file():
        raise DeploymentError(f"CA file does not exist on this host: {settings.ca_file}")

    def update(config: FleetConfig) -> FleetConfig:
        current_peer = next((peer for peer in config.hosts if peer.id == settings.id), None)
        token = (
            current_peer.token
            if settings.bearer_enabled and current_peer and current_peer.token
            else SecretStr(secrets.token_urlsafe(32))
            if settings.bearer_enabled
            else None
        )
        peer = FleetPeerConfig(
            id=settings.id,
            name=settings.name,
            url=_fleet_peer_url(settings),
            token=token,
            tls_enabled=settings.tls_enabled,
            ca_file=settings.ca_file,
            allow_insecure_remote=settings.allow_insecure_remote,
        )
        peers = [item for item in config.hosts if item.id != settings.id]
        peers.append(peer)
        deployments = [item for item in config.deployments if item.id != settings.id]
        target = (
            settings.ssh_host.lower(),
            settings.ssh_port,
            settings.ssh_user,
            settings.install_dir,
        )
        if any(
            (
                item.ssh_host.lower(),
                item.ssh_port,
                item.ssh_user,
                item.install_dir,
            )
            == target
            for item in deployments
        ):
            raise DeploymentError(
                "Another deployment profile already uses this remote install directory"
            )
        deployments.append(settings)
        if len(peers) > 64 or len(deployments) > 64:
            raise DeploymentError("At most 64 remote hosts can be configured")
        return FleetConfig(hosts=peers, deployments=deployments)

    try:
        update_fleet_config(update)
    except FleetConfigurationError as exc:
        raise DeploymentError(str(exc)) from exc
    return settings


def list_deployments() -> list[RemoteDeploymentSettings]:
    try:
        config = load_fleet_config(allow_missing=True)
    except FleetConfigurationError as exc:
        raise DeploymentError(str(exc)) from exc
    return config.deployments


def get_deployment(host_id: str) -> tuple[RemoteDeploymentSettings, FleetPeerConfig]:
    try:
        config = load_fleet_config()
    except FleetConfigurationError as exc:
        raise DeploymentError(str(exc)) from exc
    settings = next((item for item in config.deployments if item.id == host_id), None)
    if settings is not None:
        peer = next((item for item in config.hosts if item.id == host_id), None)
        if peer is None:
            raise DeploymentError("The peer collection settings are missing for this deployment")
        return settings, peer
    raise KeyError(host_id)


def _host_argument(host: str, *, scp: bool = False) -> str:
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return host
    if scp and address.version == 6:
        return f"[{host}]"
    return host


def _remote_name(settings: RemoteDeploymentSettings) -> str:
    return f"{settings.ssh_user}@{_host_argument(settings.ssh_host)}"


def _ssh_options(settings: RemoteDeploymentSettings) -> list[str]:
    return [
        "-p",
        str(settings.ssh_port),
        "-oBatchMode=yes",
        "-oStrictHostKeyChecking=yes",
        "-oConnectTimeout=10",
        "-oServerAliveInterval=15",
        "-oServerAliveCountMax=2",
    ]


def _run_remote(
    settings: RemoteDeploymentSettings,
    action: str,
    *,
    bundle_name: str = "",
    archive_path: str = "",
    release_id: str = "",
    token: str = "",
    timeout: int = REMOTE_SCRIPT_TIMEOUT,
) -> str:
    values = {
        "ACTION": action,
        "HOST_ID": settings.id,
        "INSTALL_DIR": settings.install_dir,
        "BUNDLE_NAME": bundle_name,
        "ARCHIVE_PATH": archive_path,
        "RELEASE_ID": release_id,
        "BIND_HOST": settings.bind_host,
        "SERVICE_PORT": str(settings.service_port),
        "TLS_ENABLED": "1" if settings.tls_enabled else "0",
        "TLS_CERT_PATH": settings.tls_cert_path or "",
        "TLS_KEY_PATH": settings.tls_key_path or "",
        "BEARER_ENABLED": "1" if settings.bearer_enabled else "0",
        "PEER_TOKEN": token,
        "ALLOW_INSECURE": "1" if settings.allow_insecure_remote else "0",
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
        *_ssh_options(settings),
        _remote_name(settings),
        "sh -s",
    ]
    try:
        completed = subprocess.run(
            command,
            input=script,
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
    if completed.returncode != 0:
        message = completed.stderr.strip() or completed.stdout.strip()
        if token:
            message = message.replace(token, "[redacted]")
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


def _upload_archive(path: Path, settings: RemoteDeploymentSettings, host_id: str) -> str:
    remote_path = f"/tmp/sysmap-deploy-{host_id}.tar.gz"
    target_host = _host_argument(settings.ssh_host, scp=True)
    target = f"{settings.ssh_user}@{target_host}:{remote_path}"
    command = [
        "scp",
        "-P",
        str(settings.ssh_port),
        "-oBatchMode=yes",
        "-oStrictHostKeyChecking=yes",
        "-oConnectTimeout=10",
        str(path),
        target,
    ]
    try:
        completed = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=REMOTE_DEPLOY_TIMEOUT,
            check=False,
        )
    except FileNotFoundError as exc:
        raise DeploymentError("OpenSSH scp client is unavailable on the control host") from exc
    except subprocess.TimeoutExpired as exc:
        raise DeploymentError("SCP upload timed out") from exc
    except OSError as exc:
        raise DeploymentError(f"Could not run SCP upload: {exc}") from exc
    if completed.returncode != 0:
        message = completed.stderr.strip() or completed.stdout.strip()
        raise DeploymentError(f"SCP upload failed: {message[:2000] or completed.returncode}")
    return remote_path


def _invoke(settings: RemoteDeploymentSettings, peer: FleetPeerConfig, action: str) -> str:
    token = peer.token.get_secret_value() if peer.token else ""
    return _run_remote(
        settings,
        action,
        token=token,
    )


def _result(
    settings: RemoteDeploymentSettings,
    operation: str,
    state: str,
    message: str,
) -> RemoteDeploymentResult:
    return RemoteDeploymentResult(
        host_id=settings.id,
        operation=operation,
        state=state,
        message=message,
    )


def deploy_archive(
    settings: RemoteDeploymentSettings,
    peer: FleetPeerConfig,
    archive_path: Path,
) -> RemoteDeploymentResult:
    bundle_name, architecture = _validate_archive(archive_path)
    preflight = _run_remote(settings, "preflight").splitlines()
    if len(preflight) < 2 or preflight[0] != "Linux":
        raise DeploymentError("The SSH target is not a supported Linux host")
    if preflight[1] != architecture:
        raise DeploymentError(
            f"Portable archive architecture {architecture} does not match remote {preflight[1]}"
        )
    remote_archive = _upload_archive(archive_path, settings, settings.id)
    token = peer.token.get_secret_value() if peer.token else ""
    message = _run_remote(
        settings,
        "deploy",
        bundle_name=bundle_name,
        archive_path=remote_archive,
        release_id=uuid.uuid4().hex[:12],
        token=token,
        timeout=REMOTE_DEPLOY_TIMEOUT,
    )
    return _result(settings, "deploy", "deployed", message or "Portable release deployed.")


def start_deployment(
    settings: RemoteDeploymentSettings, peer: FleetPeerConfig
) -> RemoteDeploymentResult:
    message = _invoke(settings, peer, "start")
    return _result(settings, "start", "running", message or "Collector started.")


def stop_deployment(
    settings: RemoteDeploymentSettings, peer: FleetPeerConfig
) -> RemoteDeploymentResult:
    message = _invoke(settings, peer, "stop")
    return _result(settings, "stop", "stopped", message or "Collector stopped.")


def deployment_status(
    settings: RemoteDeploymentSettings, peer: FleetPeerConfig
) -> RemoteDeploymentResult:
    message = _invoke(settings, peer, "status")
    state = "running" if message.strip() == "running" else "stopped"
    return _result(settings, "status", state, f"Collector is {state}.")
