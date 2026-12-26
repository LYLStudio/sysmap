# Project Plan

**Status**: Integrated
**Created**: 2026-12-26
**Mode**: NEW
**Execution Mode**: auto

---

## 1. Project Overview

**Goal**: Build a self-hosted, local-first Linux process and network relationship explorer for RHEL 8, 9, and 10. The project is designed so that every module is independently testable.

**App Type**: SPA + API

**API Login**: No

**Mode**: NEW

**Deployment Plan**: No deployment plan found

---

## 2. Backend - FastAPI (custom local API)

| Component | Technology |
|-----------|------------|
| **Language** | Python |
| **Runtime** | CPython |
| **Framework** | FastAPI (custom local API) |
| **Package Manager** | pip |
| **Test Runner** | pytest |
| **Mocking Library** | unittest.mock |
| **Test Command** | python -m pytest |
| **Orchestration** | docker-compose |

The collector is read-only and least-privileged. It discovers processes and their parent/child relationships, normalizes process metadata and network endpoints into a topology model, exposes local HTTP APIs, and imports or exports JSON snapshots. It binds to localhost by default and never provides remote control or cloud synchronization. Optional multi-host collection contacts only peers explicitly listed in a local configuration file; remote collectors require TLS and bearer authentication, and PIDs are scoped by host.

---

## 3. Frontend — Web App

| Component | Technology |
|-----------|------------|
| **Language** | TypeScript |
| **Framework** | React + Vite |
| **Package Manager** | npm |
| **Test Runner** | vitest |
| **Mocking Library** | vi.mock |
| **Test Command** | npm test |

The interface is an HTML-based interactive 3D topology. It supports node and edge selection, process and endpoint details, search and filters, pan, zoom, rotate, refresh, and JSON snapshot import/export.

---

## 4. Services Required

| Azure Service | Role in App | Environment Variable | Default Value (Local) | Classification |
|---------------|------------|---------------------|----------------------|----------------|
| None — local-only | No Azure data, compute, messaging, or storage services are required | — | — | Enhancement |

---

## 5. Prerequisites

### Run

| Tool | Service(s) | Installed | Version |
|------|------------|-----------|---------|
| Python 3.11+ | linux-collector-api | ❓ | 3.9.25 detected; requires Python >=3.11 |
| pip | linux-collector-api | ✅ | 21.3.1 |
| Node.js | topology-web-ui | ✅ | v26.10.0 |
| npm | topology-web-ui | ✅ | 12.1.0 |

### Debug

| Tool | Service(s) | Installed | Version |
|------|------------|-----------|---------|
| Chrome or Edge | topology-web-ui | ❓ | Browser not detected |
| `ms-python.python` | linux-collector-api | ❓ | Not detected |
| `ms-python.debugpy` | linux-collector-api | ❓ | Not detected |

Python 3.9 is incompatible with the planned Python 3.11+ baseline. Confirm a compatible interpreter before running or debugging the local API. Chrome or Edge is required for browser debugging and was not detected. Docker and Podman were detected for optional tooling, but no Azure emulator or datastore dependency is planned, so container prerequisites are not required for this project.

---

## 6. Design System & UI

**Component Library**: Fluent UI v9
**Style Direction**: A modern, data-dense operations console with cool slate surfaces, cyan network accents, compact 8px spacing, restrained elevation, and clear process-versus-network visual hierarchy.
**Typography**: Segoe UI Variable, system-ui

### Color Palette

| Token | Hex | Usage |
|-------|-----|-------|
| `primary` | `#0F766E` | Primary actions, active topology controls, and selected relationships |
| `accent` | `#38BDF8` | Network edges, live communication highlights, and data accents |
| `surface` | `#F5F7FA` | Page, console, and panel backgrounds |
| `text` | `#172033` | Process names, endpoint labels, and primary details |
| `muted` | `#64748B` | Metadata, timestamps, and secondary endpoint labels |
| `border` | `#CBD5E1` | Dividers, graph panel borders, and input outlines |

### Pages

| Page | Route | Purpose | Layout |
|------|-------|---------|--------|
| Overview | `/` | Summarize host, process, and network activity | `header + nav + kpi-row + split(sidebar\|main) + grid + footer` |
| Process Explorer | `/explorer` | Inspect processes and relationships in an interactive 3D topology | `header + nav + actions + split(sidebar\|main) + tabs + footer` |
| Snapshots | `/snapshots` | Import, export, compare, and manage local JSON topology snapshots | `header + nav + action-bar + table + empty + error + footer` |

### Sample Content

Overview — host and topology summary:
| Record | Field A | Field B | Status |
|--------|---------|---------|--------|
| RHEL 9 host rhel-node-01 | 247 processes | 38 TCP relationships | Healthy |
| systemd lineage | 9 child processes | 4 listener endpoints | Stable |
| nginx worker mesh | 16 workers | 8 upstream connections | Active |

Process Explorer — process:
| Process | PID | Parent | Network |
|---------|-----|--------|---------|
| systemd | 1 | — | 2 UNIX endpoints |
| nginx | 1842 | systemd | 0.0.0.0:443 |
| nginx-worker | 2188 | nginx | 10.42.7.18:53144 |
| postgres | 2310 | systemd | 127.0.0.1:5432 |
| node-exporter | 2405 | systemd | 0.0.0.0:9100 |

Snapshots — snapshot:
| File | Host | Captured | Processes | State |
|------|------|----------|-----------|-------|
| rhel9-baseline.json | rhel-node-01 | 2026-12-26 14:10 | 247 | Valid |
| nginx-edge-a.json | rhel-edge-a | 2026-12-26 13:42 | 188 | Valid |
| postgres-review.json | rhel-db-02 | 2026-12-25 18:05 | 312 | Error |

---

## 7. Project Structure

```
project-root/
├── .azure/
│   ├── project-plan.md
│   └── .preview-temp/
├── services/
│   ├── collector-api/
│   │   ├── app/
│   │   │   ├── api/
│   │   │   ├── collector/
│   │   │   ├── model/
│   │   │   └── snapshots/
│   │   ├── tests/
│   │   ├── pyproject.toml
│   │   └── README.md
│   ├── topology-web/
│   │   ├── src/
│   │   │   ├── api/
│   │   │   ├── components/
│   │   │   ├── pages/
│   │   │   ├── graph/
│   │   │   └── hooks/
│   │   ├── tests/
│   │   ├── package.json
│   │   └── vite.config.ts
│   └── shared/
│       ├── types/
│       └── schemas/
├── docker-compose.yml
├── .env.example
├── .gitignore
└── README.md
```

---

## 8. Route Definitions

| # | Method | Path | Description | Request Body | Response Body | Status Codes |
|---|--------|------|-------------|-------------|--------------|-------------|
| 1 | GET | `/api/health` | Report local collector health | — | `{ status, services, host }` | 200, 503 |
| 2 | GET | `/api/topology` | Return a normalized process and network topology | — | `{ host, capturedAt, nodes, edges }` | 200 |
| 3 | GET | `/api/fleet/topology` | Collect the local topology and explicitly configured peer topologies; report verified cross-host TCP links | — | `{ hosts, networkLinks }` | 200, 500 |
| 4 | GET | `/api/peer/topology` | Return read-only peer topology to an authenticated central collector | Bearer token | `{ host, capturedAt, nodes, edges }` | 200, 401, 503 |
| 5 | GET | `/api/processes` | List processes and optional parent or network filters | — | `{ processes }` | 200, 422 |
| 6 | GET | `/api/processes/{pid}` | Return process metadata and relationships | — | `{ process, parents, children, endpoints }` | 200, 404 |
| 7 | GET | `/api/network/endpoints` | List normalized network communication endpoints | — | `{ endpoints }` | 200 |
| 8 | POST | `/api/snapshots/import` | Validate and import a local JSON snapshot | `{ snapshot }` | `{ snapshotId, nodes, edges }` | 200, 422 |
| 9 | GET | `/api/snapshots/{snapshotId}/export` | Export a topology snapshot as JSON | — | `{ host, capturedAt, nodes, edges }` | 200, 404 |

All errors use this shape:
```json
{ "error": { "code": "NOT_FOUND", "message": "Item not found", "details": null } }
```

---

## 9. Next Steps

1. Run **azure-project-scaffold** to execute this plan
2. Run **azure-project-integrate** to wire the frontend to live data and smoke-test the backend
3. Run **azure-debug-plan** → **azure-debug-generate** for VS Code debugging
4. Run the **azure-deploy** agent only if local deployment targets are later approved; the current project has no cloud dependency
