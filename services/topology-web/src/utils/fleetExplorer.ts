import type {
  FleetTopology,
  NetworkEndpoint,
  ProcessRecord,
  SnapshotEndpoint,
  SnapshotProcess,
  Topology,
  TopologyEdge,
} from '../types/topology';

export interface FleetExplorerData {
  processes: ProcessRecord[];
  endpoints: NetworkEndpoint[];
  edges: TopologyEdge[];
}

export function processIdentity(hostId: string | undefined, pid: number): string {
  return `${hostId ?? 'local'}:${pid}`;
}

function processRecord(process: SnapshotProcess, hostId: string, hostName: string): ProcessRecord {
  const state = process.state?.toUpperCase();
  const normalizedState = state === 'R'
    ? 'running'
    : state === 'S' || state === 'D' || state === 'I'
      ? 'sleeping'
      : state === 'T'
        ? 'stopped'
        : process.state ?? 'unknown';
  return {
    pid: process.pid,
    hostId,
    hostName,
    name: process.name,
    parentPid: process.parentPid,
    user: process.username ?? (process.uid === null ? 'unknown' : String(process.uid)),
    state: normalizedState,
    command: process.executable ?? process.name,
    startedAt: 'Not provided by the collector',
  };
}

function formatAddress(address: string, port: number | null): string {
  if (port === null) return address;
  const host = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address;
  return `${host}:${port}`;
}

function networkEndpoint(
  endpoint: SnapshotEndpoint,
  hostId: string,
  hostName: string,
  nodeId: string,
): NetworkEndpoint {
  return {
    id: `${hostId}:${nodeId}`,
    hostId,
    hostName,
    pid: endpoint.pid,
    protocol: endpoint.protocol === 'tcp' ? 'TCP' : endpoint.protocol === 'udp' ? 'UDP' : 'UNIX',
    localAddress: formatAddress(endpoint.localAddress, endpoint.localPort),
    remoteAddress: endpoint.remoteAddress === null
      || endpoint.remotePort === 0
      || endpoint.remoteAddress === '0.0.0.0'
      || endpoint.remoteAddress === '::'
      ? null
      : formatAddress(endpoint.remoteAddress, endpoint.remotePort),
    state: endpoint.state ?? 'unknown',
  };
}

export function buildFleetExplorerData(
  fleet: FleetTopology | undefined,
  local: Topology | undefined,
  localEndpoints: NetworkEndpoint[],
): FleetExplorerData {
  const processes: ProcessRecord[] = [];
  const endpoints: NetworkEndpoint[] = [];
  const edges: TopologyEdge[] = [];

  for (const host of fleet?.hosts ?? []) {
    if (host.status !== 'online' || !host.topology) continue;
    const processByNodeId = new Map<string, ProcessRecord>();
    for (const node of host.topology.nodes) {
      if (node.type === 'process' && node.process) {
        const process = processRecord(node.process, host.id, host.name);
        processes.push(process);
        processByNodeId.set(node.id, process);
      } else if (node.type === 'endpoint' && node.endpoint) {
        endpoints.push(networkEndpoint(node.endpoint, host.id, host.name, node.id));
      }
    }
    for (const edge of host.topology.edges) {
      if (edge.type === 'owns') continue;
      const source = processByNodeId.get(edge.source);
      const target = processByNodeId.get(edge.target);
      if (source && target) {
        edges.push({
          id: `${host.id}:${edge.id}`,
          sourcePid: source.pid,
          targetPid: target.pid,
          sourceHostId: host.id,
          targetHostId: host.id,
          kind: edge.type,
        });
      }
    }
  }

  if (!processes.some((process) => process.hostId === 'local') && local) {
    const localHostName = local.host;
    const localProcesses = local.nodes.map((process) => ({
      ...process,
      hostId: 'local',
      hostName: localHostName,
    }));
    processes.push(...localProcesses);
    endpoints.push(...localEndpoints.map((endpoint) => ({
      ...endpoint,
      id: `local:${endpoint.id}`,
      hostId: 'local',
      hostName: localHostName,
    })));
    edges.push(...local.edges.map((edge) => ({
      ...edge,
      sourceHostId: 'local',
      targetHostId: 'local',
    })));
  }

  for (const link of fleet?.networkLinks ?? []) {
    edges.push({
      id: link.id,
      sourcePid: link.sourcePid,
      targetPid: link.targetPid,
      sourceHostId: link.sourceHostId,
      targetHostId: link.targetHostId,
      kind: 'network',
    });
  }

  return { processes, endpoints, edges };
}

export function filterFleetExplorerData(
  data: FleetExplorerData,
  hostId: string,
): FleetExplorerData {
  if (hostId === 'all') return data;
  const processes = data.processes.filter((process) => process.hostId === hostId);
  const processIds = new Set(processes.map((process) => processIdentity(process.hostId, process.pid)));
  const endpoints = data.endpoints.filter((endpoint) => endpoint.hostId === hostId);
  const edges = data.edges.filter((edge) => (
    edge.sourceHostId === hostId && edge.targetHostId === hostId
    && processIds.has(processIdentity(edge.sourceHostId, edge.sourcePid))
    && processIds.has(processIdentity(edge.targetHostId, edge.targetPid))
  ));
  return { processes, endpoints, edges };
}
