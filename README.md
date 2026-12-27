# SysMap

SysMap is a local-first Linux process and network relationship explorer.

## Run the API

```bash
uv --directory services/collector-api run sysmap-collector --port 8000
```

The API binds to `127.0.0.1:8000`.

## Run the web UI

```bash
npm --prefix services/topology-web run dev
```

Open the localhost URL printed by Vite.

## Offline portable deployment (Linux)

Build the self-contained bundle on a Linux build machine with the frontend
dependencies and `uv` available:

```bash
bash scripts/build-portable.sh
```

The archive is written to `dist/portable/sysmap-linux-<architecture>.tar.gz`.
Copy it to the target host, extract it, and run the executable as the ordinary
user:

```bash
tar -xzf sysmap-linux-<architecture>.tar.gz
./sysmap-linux-<architecture>/sysmap
```

The portable folder includes the UI, Python runtime, and API dependencies; the
target does not need Python, Node.js, Docker, an internet connection, or package
installation. It reads only the current user's accessible `/proc` data and
binds to loopback. Open the printed `http://127.0.0.1:<port>` URL in a browser
already available on the host. Build once per target Linux architecture; for
the widest glibc compatibility, build on the oldest supported Linux
distribution.

For optional multi-host collection, configure only named peer collectors in
`~/.config/sysmap/hosts.json` on the central machine. Remote collectors require
an explicitly requested non-loopback bind, a 32+ character bearer token, and
TLS; their remote API exposes only read-only topology collection. See
[Collector API multi-host setup](services/collector-api/README.md#explicit-multi-host-collection)
for the certificate, token, and configuration details. PIDs are host-scoped,
the Explorer process and network trees aggregate online collectors with a
host filter, and 3D node identities include the host. Cross-host connections
are shown only when the TCP endpoints and listening server process can be
verified on both machines.

The **Remote deployment** page can also configure SSH access and deploy,
start, stop, or check remote collectors. For security, keep the control API
bound to loopback and open the UI on the control host; management endpoints
are not exposed to remote clients. The control-host user needs OpenSSH and either
key-based access or per-operation SSH password entry, plus a pre-approved host key.
Remote targets need no
dependency installation or internet access. See
[UI-managed SSH deployment](services/collector-api/README.md#ui-managed-ssh-deployment)
for prerequisites, TLS/Bearer settings, and deployment details.

For the full Traditional Chinese operating guide, screenshots, setting reference,
and a production multi-host example, see
[docs/zh-TW/使用手冊.md](docs/zh-TW/使用手冊.md).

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
`.vscode/extensions.json`; frontend browser debugging requires a local browser.

With the API running, the per-endpoint smoke-test scripts are in
`api-test-collections/linux-collector-api/`. For example:

```bash
./api-test-collections/linux-collector-api/http-health/invoke.sh
./api-test-collections/linux-collector-api/http-snapshot-import/invoke.sh
./api-test-collections/linux-collector-api/http-snapshot-export/invoke.sh
```
