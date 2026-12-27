import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import type { NetworkEndpoint, ProcessRecord, Topology, TopologyEdge } from '../src/types/topology';
import { ExplorerPage } from '../src/pages/ExplorerPage';

vi.mock('../src/api', () => ({
  api: {
    getFleetTopology: vi.fn(),
    getRemoteDeploymentConfiguration: vi.fn(),
    saveRemoteApiDefaults: vi.fn(),
    saveRemoteDeploymentTarget: vi.fn(),
    deployRemoteHost: vi.fn(),
    getRemoteDeploymentStatus: vi.fn(),
    startRemoteDeployment: vi.fn(),
    stopRemoteDeployment: vi.fn(),
    getTopology: vi.fn(),
    listEndpoints: vi.fn(),
    getProcess: vi.fn(),
    getTopologySnapshot: vi.fn(),
  },
}));

vi.mock('../src/graph/TopologyGraph', () => ({
  TopologyGraph: ({
    processes,
    edges,
    endpoints,
    centerProcessId,
  }: {
    processes: ProcessRecord[];
    edges: TopologyEdge[];
    endpoints: NetworkEndpoint[];
    centerProcessId: string;
  }) => (
    <div
      data-testid="topology-graph"
      data-pids={processes.map((process) => process.pid).join(',')}
      data-processes={processes.map((process) => `${process.hostId}:${process.pid}`).join(',')}
      data-edges={edges.length}
      data-endpoints={endpoints.map((endpoint) => endpoint.localAddress).join(',')}
      data-center-pid={centerProcessId.split(':').at(-1)}
      data-center-process={centerProcessId}
    />
  ),
}));

const processes: ProcessRecord[] = [
  { pid: 1, name: 'init', parentPid: null, user: 'root', state: 'running', command: '/sbin/init', startedAt: 'now' },
  { pid: 12, name: 'worker', parentPid: 1, user: 'operator', state: 'running', command: '/usr/bin/worker', startedAt: 'now' },
];
const topology: Topology = {
  host: 'local-host',
  capturedAt: '2026-01-01T00:00:00Z',
  nodes: processes,
  edges: [{ sourcePid: 1, targetPid: 12, kind: 'parent' }],
};
const endpoints: NetworkEndpoint[] = [
  {
    id: 'endpoint-1',
    pid: 12,
    protocol: 'TCP',
    localAddress: '127.0.0.1:8080',
    remoteAddress: '10.0.0.2:443',
    state: 'LISTEN',
  },
  {
    id: 'endpoint-2',
    pid: 1,
    protocol: 'UDP',
    localAddress: '0.0.0.0:53',
    remoteAddress: null,
    state: 'BOUND',
  },
];

function hostTopology(
  hostId: string,
  hostName: string,
  host: string,
  processesForHost: Array<{ pid: number; name: string; parentPid: number | null }>,
  endpoint: { id: string; pid: number; address: string; remote: string | null },
) {
  const processNodes = processesForHost.map((process) => ({
    id: `${hostId}:process:${process.pid}`,
    type: 'process' as const,
    label: process.name,
    process: {
      ...process,
      executable: `/usr/bin/${process.name}`,
      uid: 1000,
      username: 'operator',
      state: 'S',
    },
    endpoint: null,
  }));
  const endpointNode = {
    id: `${hostId}:endpoint:${endpoint.id}`,
    type: 'endpoint' as const,
    label: endpoint.address,
    process: null,
    endpoint: {
      id: endpoint.id,
      protocol: 'tcp' as const,
      localAddress: endpoint.address.split(':')[0],
      localPort: Number(endpoint.address.split(':').at(-1)),
      remoteAddress: endpoint.remote?.split(':')[0] ?? null,
      remotePort: endpoint.remote ? Number(endpoint.remote.split(':').at(-1)) : null,
      state: endpoint.remote ? 'ESTABLISHED' : 'LISTEN',
      pid: endpoint.pid,
    },
  };
  return {
    id: hostId,
    name: hostName,
    host,
    status: 'online' as const,
    topology: {
      host,
      capturedAt: '2026-01-01T00:00:00Z',
      nodes: [...processNodes, endpointNode],
      edges: [
        ...processesForHost.flatMap((process) => process.parentPid === null ? [] : [{
          id: `${hostId}:parent:${process.parentPid}:${process.pid}`,
          source: `${hostId}:process:${process.parentPid}`,
          target: `${hostId}:process:${process.pid}`,
          type: 'parent' as const,
        }]),
        {
          id: `${hostId}:owns:${endpoint.pid}`,
          source: `${hostId}:process:${endpoint.pid}`,
          target: endpointNode.id,
          type: 'owns' as const,
        },
      ],
    },
    error: null,
  };
}

describe('Explorer filters', () => {
  beforeEach(() => {
    vi.stubGlobal('NodeFilter', window.NodeFilter);
    vi.mocked(api.getFleetTopology).mockResolvedValue({
      hosts: [{
        id: 'local',
        name: 'local-host',
        host: 'local-host',
        status: 'online',
        topology: null,
        error: null,
      }],
      networkLinks: [],
    });
    vi.mocked(api.getTopology).mockResolvedValue(topology);
    vi.mocked(api.listEndpoints).mockResolvedValue(endpoints);
    vi.mocked(api.getProcess).mockResolvedValue({
      process: processes[0],
      parent: null,
      children: [processes[1]],
      endpoints: [],
    });
    vi.mocked(api.getTopologySnapshot).mockResolvedValue({
      schemaVersion: 1,
      ...topology,
      nodes: [],
      edges: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('filters process topology nodes and relationships with the PID search', async () => {
    render(<ExplorerPage />);
    const graph = await screen.findByTestId('topology-graph');
    expect(graph).toHaveAttribute('data-pids', '1,12');
    expect(graph).toHaveAttribute('data-edges', '1');

    fireEvent.change(screen.getByRole('textbox', { name: 'Search processes' }), {
      target: { value: '12' },
    });

    await waitFor(() => {
      expect(graph).toHaveAttribute('data-pids', '12');
      expect(graph).toHaveAttribute('data-edges', '0');
    });
  });

  it('shows one-hop network peers around the filtered PID without recursively expanding', async () => {
    const server: ProcessRecord = {
      pid: 30,
      name: 'server',
      parentPid: 1,
      user: 'operator',
      state: 'running',
      command: '/usr/bin/server',
      startedAt: 'now',
    };
    const downstream: ProcessRecord = {
      ...server,
      pid: 40,
      name: 'downstream',
    };
    vi.mocked(api.getTopology).mockResolvedValue({
      ...topology,
      nodes: [...processes, server, downstream],
      edges: [
        ...topology.edges,
        { sourcePid: 12, targetPid: 30, kind: 'network' },
        { sourcePid: 30, targetPid: 40, kind: 'network' },
      ],
    });
    render(<ExplorerPage />);
    await screen.findByTestId('topology-graph');

    fireEvent.change(screen.getByRole('textbox', { name: 'Search processes' }), {
      target: { value: '12' },
    });

    const graph = screen.getByTestId('topology-graph');
    await waitFor(() => {
      expect(graph).toHaveAttribute('data-pids', '12,30');
      expect(graph).toHaveAttribute('data-center-pid', '12');
      expect(graph).toHaveAttribute('data-edges', '1');
    });
  });

  it('filters network endpoints by IP or port and updates their topology context', async () => {
    render(<ExplorerPage />);
    await screen.findByTestId('topology-graph');
    fireEvent.click(screen.getAllByRole('tab', { name: 'Network' })[0]);

    fireEvent.change(screen.getByRole('textbox', { name: 'Search network endpoints' }), {
      target: { value: '10.0.0.2' },
    });

    const graph = screen.getByTestId('topology-graph');
    await waitFor(() => {
      expect(graph).toHaveAttribute('data-pids', '12');
      expect(graph).toHaveAttribute('data-endpoints', '127.0.0.1:8080');
    });

    fireEvent.change(screen.getByRole('textbox', { name: 'Search network endpoints' }), {
      target: { value: '53' },
    });
    await waitFor(() => {
      expect(graph).toHaveAttribute('data-pids', '1');
      expect(graph).toHaveAttribute('data-endpoints', '0.0.0.0:53');
    });
  });

  it('aggregates process and network rows by host and filters without merging duplicate PIDs', async () => {
    const local = hostTopology(
      'local',
      'control-wsl',
      'control-wsl',
      [{ pid: 1, name: 'init', parentPid: null }, { pid: 12, name: 'local-client', parentPid: 1 }],
      { id: 'client', pid: 12, address: '10.0.0.1:50000', remote: '10.0.0.2:8080' },
    );
    const remote = hostTopology(
      'service',
      'service-wsl',
      'service-wsl',
      [{ pid: 1, name: 'init', parentPid: null }, { pid: 12, name: 'remote-server', parentPid: 1 }],
      { id: 'server', pid: 12, address: '10.0.0.2:8080', remote: null },
    );
    vi.mocked(api.getFleetTopology).mockResolvedValue({
      hosts: [local, remote],
      networkLinks: [{
        id: 'verified-link',
        sourceHostId: 'local',
        sourceHost: 'control-wsl',
        sourcePid: 12,
        sourceEndpointId: 'client',
        sourceAddress: '10.0.0.1:50000',
        targetHostId: 'service',
        targetHost: 'service-wsl',
        targetPid: 12,
        targetEndpointId: 'server',
        targetAddress: '10.0.0.2:8080',
      }],
    });
    render(<ExplorerPage />);

    const processTree = await screen.findByRole('tree', { name: 'Process hierarchy' });
    expect(within(processTree).getByText('control-wsl [local] · PID 12 · operator')).toBeInTheDocument();
    const remoteRoot = within(processTree).getByText('service-wsl [service] · PID 1 · operator')
      .closest('[role="treeitem"]');
    expect(remoteRoot).not.toBeNull();
    fireEvent.click(within(remoteRoot as HTMLElement).getByRole('button', { name: 'Expand init' }));
    expect(within(processTree).getByText('service-wsl [service] · PID 12 · operator')).toBeInTheDocument();
    expect(screen.getByTestId('topology-graph')).toHaveAttribute(
      'data-processes',
      expect.stringContaining('local:12'),
    );
    expect(screen.getByTestId('topology-graph')).toHaveAttribute(
      'data-processes',
      expect.stringContaining('service:12'),
    );
    expect(screen.getByTestId('topology-graph')).toHaveAttribute('data-edges', '3');

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter by host' }), {
      target: { value: 'service' },
    });
    await waitFor(() => {
      expect(within(processTree).getByText('service-wsl [service] · PID 12 · operator')).toBeInTheDocument();
      expect(within(processTree).queryByText('control-wsl [local] · PID 12 · operator')).not.toBeInTheDocument();
      expect(screen.getByTestId('topology-graph')).toHaveAttribute(
        'data-processes',
        expect.stringContaining('local:12'),
      );
    });

    fireEvent.click(screen.getAllByRole('tab', { name: 'Network' })[0]);
    const networkTree = screen.getByRole('tree', {
      name: 'Network endpoints grouped by process and protocol',
    });
    expect(within(networkTree).getByText('service-wsl [service] · PID 12')).toBeInTheDocument();
    expect(within(networkTree).queryByText('control-wsl [local] · PID 12')).not.toBeInTheDocument();
    fireEvent.click(within(networkTree).getByRole('button', { name: 'Expand remote-server' }));
    fireEvent.click(within(networkTree).getByRole('button', { name: 'Expand TCP' }));
    expect(within(networkTree).getByText('10.0.0.2:8080')).toBeInTheDocument();
  });

  it('groups network search results by owning process and protocol', async () => {
    render(<ExplorerPage />);
    await screen.findByTestId('topology-graph');
    fireEvent.click(screen.getAllByRole('tab', { name: 'Network' })[0]);
    const tree = screen.getByRole('tree', {
      name: 'Network endpoints grouped by process and protocol',
    });

    fireEvent.change(screen.getByRole('textbox', { name: 'Search network endpoints' }), {
      target: { value: 'worker' },
    });

    await waitFor(() => {
      expect(within(tree).getByText('worker')).toBeInTheDocument();
      expect(within(tree).getByText('TCP')).toBeInTheDocument();
      expect(within(tree).getByText('127.0.0.1:8080')).toBeInTheDocument();
    });
    expect(screen.getByText('1 endpoints across 1 process groups')).toBeInTheDocument();
  });

  it('shows cross-host connections with each host identity even when PIDs match', async () => {
    vi.mocked(api.getFleetTopology).mockResolvedValue({
      hosts: [
        {
          id: 'app',
          name: 'app-host',
          host: 'app-01',
          status: 'online',
          topology: null,
          error: null,
        },
        {
          id: 'database',
          name: 'database-host',
          host: 'db-01',
          status: 'online',
          topology: null,
          error: null,
        },
      ],
      networkLinks: [{
        id: 'app-to-database',
        sourceHostId: 'app',
        sourceHost: 'app-host',
        sourcePid: 44,
        sourceEndpointId: 'client-endpoint',
        sourceAddress: '10.0.0.1:50000',
        targetHostId: 'database',
        targetHost: 'database-host',
        targetPid: 44,
        targetEndpointId: 'server-endpoint',
        targetAddress: '10.0.0.2:5432',
      }],
    });

    render(<ExplorerPage />);

    const connections = await screen.findByRole('list', {
      name: 'Verified client to server process connections',
    });
    expect(within(connections).getByText('app-host')).toBeInTheDocument();
    expect(within(connections).getByText('database-host')).toBeInTheDocument();
    expect(within(connections).getAllByText('PID 44')).toHaveLength(2);
    expect(within(connections).getByText('10.0.0.1:50000')).toBeInTheDocument();
    expect(within(connections).getByText('10.0.0.2:5432')).toBeInTheDocument();
  });

  it('imports a multi-host topology JSON and shows host-scoped process connections', async () => {
    const process = (pid: number, name: string) => ({
      id: `process:${pid}`,
      type: 'process' as const,
      label: name,
      process: {
        pid,
        parentPid: null,
        name,
        executable: `/usr/bin/${name}`,
        uid: 1000,
        username: 'sysmap',
        state: 'S',
      },
      endpoint: null,
    });
    const imported = {
      hosts: [
        {
          id: 'web',
          name: 'Web host',
          host: 'web-01',
          status: 'online',
          topology: {
            host: 'web-01',
            capturedAt: '2026-10-15T08:30:00Z',
            nodes: [process(20, 'web-api')],
            edges: [],
          },
          error: null,
        },
        {
          id: 'api',
          name: 'API host',
          host: 'api-01',
          status: 'online',
          topology: {
            host: 'api-01',
            capturedAt: '2026-10-15T08:30:00Z',
            nodes: [process(20, 'api-service')],
            edges: [],
          },
          error: null,
        },
      ],
      networkLinks: [{
        id: 'web-to-api',
        sourceHostId: 'web',
        sourceHost: 'Web host',
        sourcePid: 20,
        sourceEndpointId: 'web-client',
        sourceAddress: '10.0.1.10:50000',
        targetHostId: 'api',
        targetHost: 'API host',
        targetPid: 20,
        targetEndpointId: 'api-server',
        targetAddress: '10.0.2.10:8443',
      }],
    };
    render(<ExplorerPage />);
    const file = new File([JSON.stringify(imported)], 'fleet-example.json', {
      type: 'application/json',
    });
    Object.defineProperty(file, 'text', {
      value: vi.fn().mockResolvedValue(JSON.stringify(imported)),
    });

    fireEvent.change(screen.getByLabelText('Import multi-host topology JSON'), {
      target: { files: [file] },
    });

    const connections = await screen.findByRole('list', {
      name: 'Verified client to server process connections',
    });
    expect(screen.getByText(/Showing imported multi-host topology: fleet-example.json/))
      .toBeInTheDocument();
    expect(screen.getAllByText('web-api')).toHaveLength(3);
    expect(screen.getAllByText('api-service')).toHaveLength(3);
    expect(within(connections).getByText('10.0.1.10:50000')).toBeInTheDocument();
    expect(within(connections).getByText('10.0.2.10:8443')).toBeInTheDocument();
  });
});
