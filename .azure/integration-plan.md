# Integration Plan

## Backend
- Folder: `services/collector-api`
- Run: `uv --directory services/collector-api run sysmap-collector`
- Alternative: `uv --directory services/collector-api run uvicorn app.main:app --host 127.0.0.1 --port 8000`
- Port: `8000`
- Health: `GET /api/health`
- Build/check: `uv --directory services/collector-api run ruff check .`
- Tests: `uv --directory services/collector-api run pytest`

## Frontend
- Folder: `services/topology-web`
- Build: `npm --prefix services/topology-web run build`
- Dev: `npm --prefix services/topology-web run dev`
- API seam: `services/topology-web/src/api/index.ts`
- Replace `mockClient` export with a live `ApiClient` implementation, preserving the `ApiClient` interface.
- Delete mock seams/data: `src/api/mockClient.ts`, `src/mocks/*`, `src/api/previewState.ts`, and the dev-only StateSwitcher component usage.
- Shared route and process types should remain defined locally or be added to `services/shared/types/`; mirror backend Pydantic response shapes.

## API Routes
- `GET /api/health`
- `GET /api/topology`
- `GET /api/processes`
- `GET /api/processes/{pid}`
- `GET /api/network/endpoints`
- `GET /api/snapshots`
- `POST /api/snapshots/import`
- `GET /api/snapshots/{snapshotId}/export`
- `GET /api/docs`
- `GET /api/openapi.json`

## Database
- No persistent database is planned.
- No migration tool or migration directory is required.
- No seed data.

## Authentication
- Not applicable (`API Login: No`). Do not add auth endpoints or middleware.

## Services
- Essential: local Linux collector API, topology web UI.
- Enhancement: none. No Azure services.

## Verification
- Smoke-test health and every route with live process data.
- Verify import/export snapshot round trips.
- Verify frontend loads `/`, `/explorer`, and `/snapshots` with live API data.
- Preserve four-state UI behavior; remove dev-only mock state controls.

## Integration results

- SQL migrations: not applicable; the approved project plan specifies no persistent database. Imported snapshots are held in the collector's in-memory store.
- Backend: `pytest` (12 passed) and Ruff passed. Live smoke probes returned 200 for health, topology, process list/detail, endpoints, snapshot list/import/export, docs, and OpenAPI; invalid import returned the expected structured 422.
- Frontend: switched the API seam to the typed live client, added the Vite `/api` proxy, and removed the mock client/data and preview-state switcher. Frontend tests (8 passed) and production build passed.
- End-to-end: `/`, `/explorer`, and `/snapshots` returned the SPA; requests through the Vite proxy returned live health, process, and topology data (408 nodes) from the concurrent collector. Snapshot library was empty after a clean collector restart.
