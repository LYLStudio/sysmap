# SysMap Collector API

A read-only FastAPI service that discovers Linux processes and their TCP, UDP, and
UNIX sockets from `/proc`. It exposes a normalized process/endpoint topology and
JSON snapshot import/export. Discovery tolerates processes disappearing and
restricts itself to metadata available to the current OS user; it does not elevate
privileges, inspect process environments, or modify the host.

## Requirements and run

Python 3.11 or newer is required. From this directory:

```sh
python3.14 -m venv .venv
. .venv/bin/activate
python -m pip install -e '.[dev]'
python -m app
```

The workspace was validated using CPython 3.14.10. Substitute any available
Python 3.11+ executable for `python3.14`.
The supported entrypoint listens only on `127.0.0.1:8000`. Interactive API docs
are at <http://127.0.0.1:8000/api/docs>; OpenAPI JSON is at
<http://127.0.0.1:8000/api/openapi.json>. Do not override Uvicorn's host to expose
the collector to a network or launch it with `sudo`: it uses the invoking user's
existing `/proc` access without privilege elevation. No authentication is
provided because the API is intended for local use only.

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
