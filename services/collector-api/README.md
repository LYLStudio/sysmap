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

## Explicit multi-host collection

Multi-host collection is opt-in. On each remote host, run the collector with a
long random bearer token, a trusted TLS certificate, and an explicit network
bind address. It continues to bind to loopback by default; non-loopback binds
are rejected unless both TLS files and a token of at least 32 characters are
provided. Remote API access is limited to the authenticated, read-only
`/api/peer/topology` endpoint.

```sh
SYSMAP_PEER_TOKEN='<same-secret-configured-on-the-central-host>' \
  ./sysmap --host 10.0.0.22 --port 8443 \
  --ssl-certfile /path/to/collector.crt \
  --ssl-keyfile /path/to/collector.key
```

On the central host, create `~/.config/sysmap/hosts.json` (or set
`SYSMAP_HOSTS_FILE` to another path) with only the peers to collect:

```json
{
  "hosts": [
    {
      "id": "database-01",
      "name": "Database 01",
      "url": "https://10.0.0.22:8443",
      "token": "<at-least-32-character-random-secret>"
    }
  ]
}
```

Protect this file (`chmod 600`) because it contains peer credentials. The
central host must trust the certificate issuer; set `SSL_CERT_FILE` to the
trusted CA bundle when it is not already in the system trust store. The UI
shows each configured host's collection status. A failed peer does not prevent
the other hosts from being displayed. Cross-host links are reported only when
both hosts expose reciprocal live TCP socket tuples and the server-side process
has a matching listener; PIDs are always scoped to a host. No discovery scan,
cloud service, or package installation is used.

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
- `GET /api/fleet/topology` (local host plus explicitly configured peers)
- `GET /api/peer/topology` (remote read-only endpoint; bearer token required)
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
