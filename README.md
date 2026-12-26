# SysMap

SysMap is a local-first Linux process and network relationship explorer.

## Run the API

```bash
uv --directory services/collector-api run sysmap-collector
```

The API binds to `127.0.0.1:8000`. Open `http://127.0.0.1:8000/api/docs`.

## Run the web UI

```bash
npm --prefix services/topology-web run dev
```

Open the localhost URL printed by Vite.

## Run tests

```bash
uv --directory services/collector-api run pytest
npm --prefix services/topology-web test
npm --prefix services/topology-web run build
```

## Debug in VS Code

Open the workspace root and choose **Debug All Services** in Run and Debug, or
select **Linux Collector API (debug)** or **Topology Web UI (debug)** to launch
one service. The compound configuration starts the API before the Vite UI and
attaches the Python debugger. Install the recommended Python extensions from
`.vscode/extensions.json`; frontend browser debugging also requires Google
Chrome.

With the API running, the per-endpoint smoke-test scripts are in
`api-test-collections/linux-collector-api/`. For example:

```bash
./api-test-collections/linux-collector-api/http-health/invoke.sh
./api-test-collections/linux-collector-api/http-snapshot-import/invoke.sh
./api-test-collections/linux-collector-api/http-snapshot-export/invoke.sh
```
