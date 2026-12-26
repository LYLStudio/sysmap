import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import type {
  RemoteApiDefaults,
  RemoteDeploymentTarget,
  RemoteDeploymentResult,
  SnapshotNode,
  TopologySnapshot,
} from '../src/types/topology';

const processNode: SnapshotNode = {
  id: 'process:12',
  type: 'process',
  label: 'worker',
  process: {
    pid: 12,
    parentPid: 1,
    name: 'worker',
    executable: '/usr/bin/worker',
    uid: 1000,
    username: 'operator',
    state: 'R',
  },
  endpoint: null,
};
const endpointNode: SnapshotNode = {
  id: 'endpoint:tcp:123:12',
  type: 'endpoint',
  label: 'tcp 127.0.0.1:8080',
  process: null,
  endpoint: {
    id: 'endpoint:tcp:123:12',
    protocol: 'tcp',
    localAddress: '127.0.0.1',
    localPort: 8080,
    remoteAddress: null,
    remotePort: null,
    state: 'LISTEN',
    pid: 12,
  },
};
const topology: Omit<TopologySnapshot, 'schemaVersion'> = {
  host: 'local-host',
  capturedAt: '2026-01-01T00:00:00Z',
  nodes: [processNode, endpointNode],
  edges: [
    { id: 'owns:12:endpoint:tcp:123:12', source: 'process:12', target: 'endpoint:tcp:123:12', type: 'owns' },
  ],
};

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('live topology API', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps the collector topology and endpoint payloads to the UI contract', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(topology));

    const result = await api.getTopology();

    expect(result.host).toBe('local-host');
    expect(result.nodes).toEqual([
      {
        pid: 12,
        name: 'worker',
        parentPid: 1,
        user: 'operator',
        state: 'running',
        command: '/usr/bin/worker',
        startedAt: 'Not provided by the collector',
      },
    ]);
    expect(result.edges).toEqual([]);
  });

  it('maps live health and network endpoint responses', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({
        status: 'healthy',
        host: 'local-host',
        services: { processDiscovery: true, networkDiscovery: true },
      }))
      .mockResolvedValueOnce(jsonResponse({
        endpoints: [endpointNode.endpoint],
      }));

    const health = await api.getHealth();
    const endpoints = await api.listEndpoints();

    expect(health?.services.processDiscovery).toBe(true);
    expect(endpoints[0]).toMatchObject({
      pid: 12,
      protocol: 'TCP',
      localAddress: '127.0.0.1:8080',
      state: 'LISTEN',
    });
  });

  it('preserves directed network relationships from the collector', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({
      host: 'local-host',
      capturedAt: topology.capturedAt,
      nodes: [
        processNode,
        {
          id: 'process:30',
          type: 'process',
          label: 'server',
          process: {
            pid: 30,
            parentPid: 1,
            name: 'server',
            executable: '/usr/bin/server',
            uid: 1000,
            username: 'operator',
            state: 'S',
          },
          endpoint: null,
        },
      ],
      edges: [{
        id: 'network:12:30',
        source: 'process:12',
        target: 'process:30',
        type: 'network',
      }],
    }));

    const result = await api.getTopology();

    expect(result.edges).toEqual([{ sourcePid: 12, targetPid: 30, kind: 'network' }]);
  });

  it('parses host-scoped fleet topology and cross-host process links', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({
      hosts: [
        {
          id: 'app',
          name: 'application',
          host: 'app-01',
          status: 'online',
          topology,
          error: null,
        },
        {
          id: 'database',
          name: 'database',
          host: 'db-01',
          status: 'online',
          topology,
          error: null,
        },
      ],
      networkLinks: [{
        id: 'link-1',
        sourceHostId: 'app',
        sourceHost: 'application',
        sourcePid: 12,
        sourceEndpointId: 'endpoint:client',
        sourceAddress: '10.0.0.1:50000',
        targetHostId: 'database',
        targetHost: 'database',
        targetPid: 12,
        targetEndpointId: 'endpoint:server',
        targetAddress: '10.0.0.2:5432',
      }],
    }));

    const fleet = await api.getFleetTopology();

    expect(fleet.hosts.map((host) => host.id)).toEqual(['app', 'database']);
    expect(fleet.networkLinks[0]).toMatchObject({
      sourceHostId: 'app',
      sourcePid: 12,
      targetHostId: 'database',
      targetPid: 12,
    });
  });

  it('separates API defaults from targets and sends SSH passwords only with operations', async () => {
    const defaults: RemoteApiDefaults = {
      bindHost: '0.0.0.0',
      servicePort: 8443,
      tlsEnabled: true,
      tlsCertPath: '/etc/sysmap/cert.pem',
      tlsKeyPath: '/etc/sysmap/key.pem',
      caFile: null,
      bearerEnabled: true,
      allowInsecureRemote: false,
    };
    const target: RemoteDeploymentTarget = {
      id: 'edge-01',
      name: 'Edge host',
      sshHost: 'edge.example',
      sshPort: 22,
      sshUser: 'operator',
      serviceHost: 'edge.example',
      installDir: '/home/operator/sysmap',
      authMethod: 'password',
    };
    const result: RemoteDeploymentResult = {
      hostId: target.id,
      operation: 'deploy',
      state: 'deployed',
      message: 'Deployed.',
    };
    const config = { apiDefaults: defaults, targets: [target] };
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(config))
      .mockResolvedValueOnce(jsonResponse(defaults))
      .mockResolvedValueOnce(jsonResponse(target))
      .mockResolvedValueOnce(jsonResponse(result))
      .mockResolvedValueOnce(jsonResponse({ ...result, operation: 'status', state: 'running' }))
      .mockResolvedValueOnce(jsonResponse({ ...result, operation: 'start', state: 'running' }))
      .mockResolvedValueOnce(jsonResponse({ ...result, operation: 'stop', state: 'stopped' }));

    await api.getRemoteDeploymentConfiguration();
    await api.saveRemoteApiDefaults(defaults);
    await api.saveRemoteDeploymentTarget(target);
    const archive = new File(['portable'], 'sysmap.tar.gz', { type: 'application/gzip' });
    const password = 'operator password';
    await api.deployRemoteHost(target.id, archive, password);
    await api.getRemoteDeploymentStatus(target.id, password);
    await api.startRemoteDeployment(target.id, password);
    await api.stopRemoteDeployment(target.id, password);

    const calls = vi.mocked(fetch).mock.calls;
    expect(calls.map(([url]) => url)).toEqual([
      '/api/deployments',
      '/api/deployments/api-defaults',
      '/api/deployments/targets/edge-01',
      '/api/deployments/edge-01/deploy',
      '/api/deployments/edge-01/status',
      '/api/deployments/edge-01/start',
      '/api/deployments/edge-01/stop',
    ]);
    expect(calls[1][1]).toMatchObject({
      method: 'PUT',
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
        'X-SysMap-Deployment-Action': '1',
      }),
      body: JSON.stringify(defaults),
    });
    expect(calls[3][1]).toMatchObject({
      method: 'POST',
      headers: {
        'Content-Type': 'application/gzip',
        'X-SysMap-Deployment-Action': '1',
        'X-SysMap-SSH-Password': 'b3BlcmF0b3IgcGFzc3dvcmQ',
      },
      body: archive,
    });
    expect(calls[5][1]).toMatchObject({
      method: 'POST',
      headers: {
        'X-SysMap-Deployment-Action': '1',
        'X-SysMap-SSH-Password': 'b3BlcmF0b3IgcGFzc3dvcmQ',
      },
    });
  });

  it('maps process details and returns null for a process not found response', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({
        process: processNode.process,
        parents: [],
        children: [],
        endpoints: [endpointNode.endpoint],
      }))
      .mockResolvedValueOnce(jsonResponse({
        error: { code: 'NOT_FOUND', message: 'Process 404 was not found', details: null },
      }, 404));

    const detail = await api.getProcess(12);
    const missing = await api.getProcess(404);

    expect(detail?.process.pid).toBe(12);
    expect(detail?.endpoints[0].localAddress).toBe('127.0.0.1:8080');
    expect(missing).toBeNull();
  });

  it('sends imported snapshots to the collector and parses its snapshot library', async () => {
    const snapshot: TopologySnapshot = {
      schemaVersion: 1,
      ...topology,
    };
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse({ snapshotId: 'snapshot-1', nodes: [], edges: [] }))
      .mockResolvedValueOnce(jsonResponse({
        snapshots: [{
          id: 'snapshot-1',
          fileName: 'baseline.json',
          host: 'local-host',
          capturedAt: topology.capturedAt,
          processCount: 1,
          status: 'valid',
        }],
      }));

    const imported = await api.importSnapshot(snapshot, 'baseline.json');
    const listed = await api.listSnapshots();
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    const body = JSON.parse(String(options?.body)) as { snapshot: Record<string, unknown> };

    expect(url).toBe('/api/snapshots/import');
    expect(body.snapshot).not.toHaveProperty('schemaVersion');
    expect(imported.id).toBe('snapshot-1');
    expect(listed[0].fileName).toBe('baseline.json');
  });

  it('exports a live collector snapshot using the downloadable schema version', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(topology));

    const exported = await api.getTopologySnapshot();

    expect(exported.schemaVersion).toBe(1);
    expect(exported.nodes[0].process?.pid).toBe(12);
    expect(exported.edges[0].type).toBe('owns');
  });
});
