# Azure Debug Plan

> This plan is the source of truth for generating the
> VS Code debug setup in this workspace.
>
> **Status:** Implemented
> **Execution Mode:** Auto
> **Created:** 2026-12-26T16:13:09+08:00
> **Last Updated:** 2026-12-26T16:17:05+08:00
>
> <!-- Guided Mode (default) - hand-holds the user through review and approval before generating. -->
> <!-- Auto Mode (aka YOLO mode) — skips approval gates and runs generation unattended. -->

---

## Prerequisites

| Tool / Extension | Category | Service(s) | Installed | Version |
|------------------|----------|------------|-----------|---------|
| Python | Runtime | linux-collector-api | ✅ | 3.14.10; existing `services/collector-api/.venv` |
| pip | Package manager | linux-collector-api | ❓ | 21.3.1 was detected on Python 3.9.25; no pip in the selected service venv |
| uv | Package manager | linux-collector-api | ✅ | 0.12.5 |
| Node.js | Runtime | sysmap-topology-web | ✅ | v26.10.0 |
| npm | Package manager | sysmap-topology-web | ✅ | 12.1.0 |
| Chrome | Browser | sysmap-topology-web | ❓ | Not detected; Linux fallback |
| `ms-python.python` | VS Code extension | linux-collector-api | ❓ | Not detected |
| `ms-python.debugpy` | VS Code extension | linux-collector-api | ❓ | Not detected |

> ⚠️ **Action required:** Confirm tools and extensions marked ❓ are installed and ready before debugging. Python 3.14.10 satisfies the API's `>=3.11` requirement; the collector uses its existing `services/collector-api/.venv` environment. The project uses `uv`; pip is not present in that environment.

---

## Debug Configurations

Each checked service row produces a VS Code debug configuration in `.vscode/launch.json`.

| Generate | Debug Config Name | Service Label | Service Root | Project Type | Runtime | Version | Azure Dependencies |
|----------|--------------------|---------------|--------------|--------------|---------|---------|---------------------|
| [x] | Linux Collector API (debug) | Linux Collector API | ./services/collector-api | app-service | python | 3.14.10 | — |
| [x] | Topology Web UI (debug) | Topology Web UI | ./services/topology-web | frontend-spa | node-ts | 26.10.0 | — |
| [x] | Debug All Services | Debug All Services | — | *Compound Config* | — | — | — |

<details>
<summary>ℹ️ Project Type Descriptions</summary>

| Project Type | Description |
|-------------|-------------|
| app-service | HTTP server application (FastAPI) |
| frontend-spa | Single-page web application served by Vite |

</details>

> ℹ️ **Proxy detected:** Topology Web UI proxies `/api` requests to the Linux Collector API at `http://127.0.0.1:8000` via `vite.config.ts`. The compound configuration should start the API before the frontend. The API debug interpreter is `./services/collector-api/.venv/bin/python`.

---

## Orchestrator

| Orchestrator | Container Runtime | Compose Command | Description |
|-------------|-------------------|-----------------|-------------|
| Podman Compose | Podman | `podman compose` | Podman and its Compose provider are available; the existing Compose file is preserved. This local-only application has no emulator containers to start for debugging. |

---

## Emulators

| Dependent Service | Emulator | Purpose |
|-------------------|----------|---------|
| — | — | No Azure dependencies or local emulators are required. |

---

## Architecture Diagram

The Vite development server sends `/api` requests to the local FastAPI collector; no Azure services or emulators are involved.

```mermaid
graph LR
    WEB["Topology Web UI<br/>Vite :5173"] -->|"Vite /api proxy"| API["Linux Collector API<br/>FastAPI :8000"]
```

---

## API Test Collections

| Generate | Service | Description |
|----------|---------|-------------|
| [x] | Linux Collector API | <details><summary>HTTP Endpoints (10)</summary><br>GET /api/health<br>GET /api/topology<br>GET /api/processes<br>GET /api/processes/{pid}<br>GET /api/network/endpoints<br>GET /api/snapshots<br>POST /api/snapshots/import<br>GET /api/snapshots/{snapshotId}/export<br>GET /api/docs<br>GET /api/openapi.json<br></details> |

---

## Convenience Scripts

| Generate | Script | Registered In | Description |
|----------|--------|---------------|-------------|
| [ ] | — | — | No additional convenience scripts requested; existing `uv` and `npm` commands remain unchanged. |

---

## Debug Configuration Checklist

Debug Configuration Checklist:
✅ Linux Collector API (debug) — observed Uvicorn ready signal and HTTP 200 from `/api/health`; debug listener observed on 127.0.0.1:9091
✅ Topology Web UI (debug) — observed Vite ready signal and HTTP 200 on http://localhost:5173/
✅ Debug All Services — API started first and reached ready on 127.0.0.1:8000, then Vite started once and reached ready on 127.0.0.1:5173; both returned HTTP 200

> ✅ Final teardown — validation processes stopped; ports 8000, 9091, and 5173 released; no lingering uvicorn, debugpy, or Vite processes
> ⚠️ Native VS Code debugger attachment UI was unavailable in terminal validation; launch configuration and debug listener were verified, but interactive breakpoint attachment remains unverified
