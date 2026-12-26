# SysMap Collector API

A read-only FastAPI service that discovers Linux processes and their TCP, UDP, and
UNIX sockets from `/proc`. It exposes a normalized process/endpoint topology and
JSON snapshot import/export. Discovery tolerates processes disappearing and
restricts itself to metadata available to the current OS user; it neither elevates
privileges nor inspects process environments or modifies the host. Processes and
socket ownership that the current user cannot read are omitted or reported
without an owning PID. Local TCP
client-to-server relationships are shown only when both sides and the server
listener can be identified.

## Development requirements and run

Python 3.11 or newer is required. To run the API during development, from this
directory:

```sh
python3.14 -m venv .venv
. .venv/bin/activate
python -m pip install -e '.[dev]'
python -m app
```

The workspace was validated using CPython 3.14.10. Substitute any available
Python 3.11+ executable for `python3.14`. The entrypoint listens only on
`127.0.0.1:8000` by default; `--port` selects a different loopback port. Do not
launch it with `sudo`: it uses the invoking user's existing `/proc` access
without privilege elevation. When running in a container, the image uses an
unprivileged UID and the Compose port is bound to host loopback. To associate
container processes with the host user's readable `/proc` entries, run Compose
with `LOCAL_UID=$(id -u) LOCAL_GID=$(id -g)`; inaccessible process metadata
remains unavailable rather than being read using elevated permissions. The
collector uses `HOST_PROC` when set (for example, the read-only host `/proc`
mount in Compose), and defaults to `/proc`.

## Offline portable deployment

From the repository root, build a portable Linux executable and archive:

```sh
bash scripts/build-portable.sh
```

The build uses npm and `uv` on the build machine and writes
`dist/portable/sysmap-linux-<architecture>.tar.gz`. Copy the archive to the
target, extract it, and run `sysmap-linux-<architecture>/sysmap` as the ordinary
user. The portable folder contains the UI, Python runtime, and API dependencies;
the target needs no Python, Node.js, Docker, dependency installation, or
internet connection. The API serves local bundled assets and binds to loopback.
Interactive API docs are disabled because their default browser UI loads
third-party resources.

## Routes

- `GET /api/health`
- `GET /api/topology`
- `GET /api/processes?parentPid=PID&hasNetwork=true`
- `GET /api/processes/{pid}`
- `GET /api/network/endpoints`
- `GET /api/snapshots`
- `POST /api/snapshots/import` with `{"fileName": "snapshot.json", "snapshot": <topology snapshot>}`
- `GET /api/snapshots/{snapshotId}/export`

Imported snapshots are validated and kept in memory for the lifetime of the
process; `GET /api/snapshots` lists the current imports. Exported and discovered
snapshots use `host`, `capturedAt`, `nodes`, and `edges`. All HTTP errors use
the `error.code`, `error.message`, and `error.details` envelope.

Run unit and HTTP integration tests with:

```sh
python -m pytest
```
