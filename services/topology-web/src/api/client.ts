import type { ApiClient } from './types';
import type {
  HostHealth,
  FleetHostTopology,
  FleetNetworkLink,
  FleetTopology,
  NetworkEndpoint,
  ProcessDetails,
  ProcessRecord,
  SnapshotEdge,
  SnapshotEndpoint,
  SnapshotNode,
  SnapshotProcess,
  SnapshotRecord,
  RemoteApiDefaults,
  RemoteDeploymentConfiguration,
  RemoteDeploymentResult,
  RemoteDeploymentTarget,
  Topology,
  TopologySnapshot,
} from '../types/topology';

const apiBase = import.meta.env.VITE_API_BASE_URL ?? '/api';

interface ApiTopology {
  host: string;
  capturedAt: string;
  nodes: SnapshotNode[];
  edges: SnapshotEdge[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function parseProcess(value: unknown): SnapshotProcess {
  if (
    !isObject(value)
    || typeof value.pid !== 'number'
    || !isNullableNumber(value.parentPid)
    || typeof value.name !== 'string'
    || !isNullableString(value.executable)
    || !isNullableNumber(value.uid)
    || !isNullableString(value.username)
    || !isNullableString(value.state)
  ) {
    throw new Error('The collector returned an invalid process record.');
  }
  return {
    pid: value.pid,
    parentPid: value.parentPid,
    name: value.name,
    executable: value.executable,
    uid: value.uid,
    username: value.username,
    state: value.state,
  };
}

function parseEndpoint(value: unknown): SnapshotEndpoint {
  if (
    !isObject(value)
    || typeof value.id !== 'string'
    || (value.protocol !== 'tcp' && value.protocol !== 'udp' && value.protocol !== 'unix')
    || typeof value.localAddress !== 'string'
    || !isNullableNumber(value.localPort)
    || !isNullableString(value.remoteAddress)
    || !isNullableNumber(value.remotePort)
    || !isNullableString(value.state)
    || !isNullableNumber(value.pid)
  ) {
    throw new Error('The collector returned an invalid network endpoint.');
  }
  return {
    id: value.id,
    protocol: value.protocol,
    localAddress: value.localAddress,
    localPort: value.localPort,
    remoteAddress: value.remoteAddress,
    remotePort: value.remotePort,
    state: value.state,
    pid: value.pid,
  };
}

function parseSnapshotNode(value: unknown): SnapshotNode {
  if (
    !isObject(value)
    || typeof value.id !== 'string'
    || typeof value.label !== 'string'
    || (value.type !== 'process' && value.type !== 'endpoint')
  ) {
    throw new Error('The collector returned an invalid topology node.');
  }
  const process = value.process === null ? null : parseProcess(value.process);
  const endpoint = value.endpoint === null ? null : parseEndpoint(value.endpoint);
  if (
    (value.type === 'process' && (process === null || endpoint !== null))
    || (value.type === 'endpoint' && (endpoint === null || process !== null))
  ) {
    throw new Error('The collector returned a topology node with mismatched data.');
  }
  return { id: value.id, type: value.type, label: value.label, process, endpoint };
}

function parseSnapshotEdge(value: unknown): SnapshotEdge {
  if (
    !isObject(value)
    || typeof value.id !== 'string'
    || typeof value.source !== 'string'
    || typeof value.target !== 'string'
    || (value.type !== 'parent' && value.type !== 'owns' && value.type !== 'network')
  ) {
    throw new Error('The collector returned an invalid topology edge.');
  }
  return {
    id: value.id,
    source: value.source,
    target: value.target,
    type: value.type,
  };
}

function parseTopology(value: unknown): ApiTopology {
  if (
    !isObject(value)
    || typeof value.host !== 'string'
    || typeof value.capturedAt !== 'string'
    || !Array.isArray(value.nodes)
    || !Array.isArray(value.edges)
  ) {
    throw new Error('The collector returned an invalid topology.');
  }
  return {
    host: value.host,
    capturedAt: value.capturedAt,
    nodes: value.nodes.map(parseSnapshotNode),
    edges: value.edges.map(parseSnapshotEdge),
  };
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`${apiBase}${path}`, init);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (!response.ok) throw new ApiError(response.statusText || 'The request failed.', response.status);
    throw new Error('The collector returned an invalid JSON response.');
  }
  if (!response.ok) {
    const message = isObject(body)
      && isObject(body.error)
      && typeof body.error.message === 'string'
      ? body.error.message
      : response.statusText || 'The request failed.';
    throw new ApiError(message, response.status);
  }
  return body;
}

function parseFleetHost(value: unknown): FleetHostTopology {
  if (
    !isObject(value)
    || typeof value.id !== 'string'
    || typeof value.name !== 'string'
    || typeof value.host !== 'string'
    || (value.status !== 'online' && value.status !== 'unreachable')
    || !(value.topology === null || isObject(value.topology))
    || !isNullableString(value.error)
  ) {
    throw new Error('The collector returned an invalid fleet host.');
  }
  return {
    id: value.id,
    name: value.name,
    host: value.host,
    status: value.status,
    topology: value.topology === null ? null : parseTopology(value.topology),
    error: value.error,
  };
}

function parseFleetNetworkLink(value: unknown): FleetNetworkLink {
  if (
    !isObject(value)
    || typeof value.id !== 'string'
    || typeof value.sourceHostId !== 'string'
    || typeof value.sourceHost !== 'string'
    || typeof value.sourcePid !== 'number'
    || typeof value.sourceEndpointId !== 'string'
    || typeof value.sourceAddress !== 'string'
    || typeof value.targetHostId !== 'string'
    || typeof value.targetHost !== 'string'
    || typeof value.targetPid !== 'number'
    || typeof value.targetEndpointId !== 'string'
    || typeof value.targetAddress !== 'string'
  ) {
    throw new Error('The collector returned an invalid cross-host network link.');
  }
  return {
    id: value.id,
    sourceHostId: value.sourceHostId,
    sourceHost: value.sourceHost,
    sourcePid: value.sourcePid,
    sourceEndpointId: value.sourceEndpointId,
    sourceAddress: value.sourceAddress,
    targetHostId: value.targetHostId,
    targetHost: value.targetHost,
    targetPid: value.targetPid,
    targetEndpointId: value.targetEndpointId,
    targetAddress: value.targetAddress,
  };
}

export function parseFleetTopology(value: unknown): FleetTopology {
  if (!isObject(value) || !Array.isArray(value.hosts) || !Array.isArray(value.networkLinks)) {
    throw new Error('The collector returned an invalid fleet topology.');
  }
  return {
    hosts: value.hosts.map(parseFleetHost),
    networkLinks: value.networkLinks.map(parseFleetNetworkLink),
  };
}

function parseRemoteApiDefaults(value: unknown): RemoteApiDefaults {
  if (
    !isObject(value)
    || typeof value.bindHost !== 'string'
    || typeof value.servicePort !== 'number'
    || typeof value.tlsEnabled !== 'boolean'
    || !isNullableString(value.tlsCertPath)
    || !isNullableString(value.tlsKeyPath)
    || !isNullableString(value.caFile)
    || typeof value.bearerEnabled !== 'boolean'
    || typeof value.allowInsecureRemote !== 'boolean'
  ) {
    throw new Error('The collector returned invalid remote API defaults.');
  }
  return {
    bindHost: value.bindHost,
    servicePort: value.servicePort,
    tlsEnabled: value.tlsEnabled,
    tlsCertPath: value.tlsCertPath,
    tlsKeyPath: value.tlsKeyPath,
    caFile: value.caFile,
    bearerEnabled: value.bearerEnabled,
    allowInsecureRemote: value.allowInsecureRemote,
  };
}

function parseRemoteDeploymentTarget(value: unknown): RemoteDeploymentTarget {
  if (
    !isObject(value)
    || typeof value.id !== 'string'
    || typeof value.name !== 'string'
    || typeof value.sshHost !== 'string'
    || typeof value.sshPort !== 'number'
    || typeof value.sshUser !== 'string'
    || typeof value.serviceHost !== 'string'
    || typeof value.installDir !== 'string'
    || (value.authMethod !== 'key' && value.authMethod !== 'password')
  ) {
    throw new Error('The collector returned invalid remote deployment target settings.');
  }
  return {
    id: value.id,
    name: value.name,
    sshHost: value.sshHost,
    sshPort: value.sshPort,
    sshUser: value.sshUser,
    serviceHost: value.serviceHost,
    installDir: value.installDir,
    authMethod: value.authMethod,
  };
}

function parseRemoteDeploymentConfiguration(value: unknown): RemoteDeploymentConfiguration {
  if (!isObject(value) || !Array.isArray(value.targets)) {
    throw new Error('The collector returned an invalid remote deployment configuration.');
  }
  return {
    apiDefaults: value.apiDefaults === null
      ? null
      : parseRemoteApiDefaults(value.apiDefaults),
    targets: value.targets.map(parseRemoteDeploymentTarget),
  };
}

function parseRemoteDeploymentResult(value: unknown): RemoteDeploymentResult {
  if (
    !isObject(value)
    || typeof value.hostId !== 'string'
    || (value.operation !== 'deploy'
      && value.operation !== 'start'
      && value.operation !== 'stop'
      && value.operation !== 'status')
    || (value.state !== 'deployed' && value.state !== 'running' && value.state !== 'stopped')
    || typeof value.message !== 'string'
  ) {
    throw new Error('The collector returned an invalid remote deployment result.');
  }
  return {
    hostId: value.hostId,
    operation: value.operation,
    state: value.state,
    message: value.message,
  };
}

function deploymentHeaders(password?: string): HeadersInit {
  const headers: Record<string, string> = {
    'X-SysMap-Deployment-Action': '1',
  };
  if (password !== undefined) {
    const bytes = new TextEncoder().encode(password);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    headers['X-SysMap-SSH-Password'] = btoa(binary)
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');
  }
  return headers;
}

function toProcessRecord(process: SnapshotProcess): ProcessRecord {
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

function toNetworkEndpoint(endpoint: SnapshotEndpoint): NetworkEndpoint {
  return {
    id: endpoint.id,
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

function toTopology(snapshot: ApiTopology): Topology {
  const processes = snapshot.nodes.flatMap((node) => (
    node.type === 'process' && node.process ? [node.process] : []
  ));
  const processIds = new Map(
    snapshot.nodes.flatMap((node) => (
      node.type === 'process' && node.process ? [[node.id, node.process.pid] as const] : []
    )),
  );
  const edges = snapshot.edges.flatMap((edge) => {
    if (edge.type === 'owns') return [];
    const sourcePid = processIds.get(edge.source);
    const targetPid = processIds.get(edge.target);
    return sourcePid === undefined || targetPid === undefined
      ? []
      : [{ sourcePid, targetPid, kind: edge.type }];
  });
  return {
    host: snapshot.host,
    capturedAt: snapshot.capturedAt,
    nodes: processes.map(toProcessRecord),
    edges,
  };
}

function parseProcessList(value: unknown): ProcessRecord[] {
  if (!isObject(value) || !Array.isArray(value.processes)) {
    throw new Error('The collector returned an invalid process list.');
  }
  return value.processes.map((process) => toProcessRecord(parseProcess(process)));
}

function parseEndpointList(value: unknown): NetworkEndpoint[] {
  if (!isObject(value) || !Array.isArray(value.endpoints)) {
    throw new Error('The collector returned an invalid endpoint list.');
  }
  return value.endpoints.map((endpoint) => toNetworkEndpoint(parseEndpoint(endpoint)));
}

function parseSnapshotRecord(value: unknown): SnapshotRecord {
  if (
    !isObject(value)
    || typeof value.id !== 'string'
    || typeof value.fileName !== 'string'
    || typeof value.host !== 'string'
    || typeof value.capturedAt !== 'string'
    || typeof value.processCount !== 'number'
    || value.status !== 'valid'
  ) {
    throw new Error('The collector returned an invalid snapshot record.');
  }
  return {
    id: value.id,
    fileName: value.fileName,
    host: value.host,
    capturedAt: value.capturedAt,
    processCount: value.processCount,
    status: 'valid',
  };
}

function parseHealth(value: unknown): HostHealth {
  if (
    !isObject(value)
    || (value.status !== 'healthy' && value.status !== 'unhealthy')
    || typeof value.host !== 'string'
    || !isObject(value.services)
    || !Object.values(value.services).every((service) => typeof service === 'boolean')
  ) {
    throw new Error('The collector returned an invalid health response.');
  }
  return {
    status: value.status,
    host: value.host,
    services: Object.fromEntries(
      Object.entries(value.services).map(([name, service]) => [name, service === true]),
    ),
  };
}

function parseProcessDetails(value: unknown): ProcessDetails {
  if (
    !isObject(value)
    || !Array.isArray(value.parents)
    || !Array.isArray(value.children)
    || !Array.isArray(value.endpoints)
  ) {
    throw new Error('The collector returned invalid process details.');
  }
  return {
    process: toProcessRecord(parseProcess(value.process)),
    parent: value.parents.length > 0 ? toProcessRecord(parseProcess(value.parents[0])) : null,
    children: value.children.map((process) => toProcessRecord(parseProcess(process))),
    endpoints: value.endpoints.map((endpoint) => toNetworkEndpoint(parseEndpoint(endpoint))),
  };
}

function snapshotForExport(value: unknown): TopologySnapshot {
  return { schemaVersion: 1, ...parseTopology(value) };
}

export const liveClient: ApiClient = {
  async getHealth() {
    return parseHealth(await request('/health'));
  },
  async getFleetTopology() {
    return parseFleetTopology(await request('/fleet/topology'));
  },
  async getRemoteDeploymentConfiguration() {
    return parseRemoteDeploymentConfiguration(await request('/deployments'));
  },
  async saveRemoteApiDefaults(defaults) {
    return parseRemoteApiDefaults(await request('/deployments/api-defaults', {
      method: 'PUT',
      headers: {
        ...deploymentHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(defaults),
    }));
  },
  async saveRemoteDeploymentTarget(target) {
    return parseRemoteDeploymentTarget(await request(
      `/deployments/targets/${encodeURIComponent(target.id)}`,
      {
        method: 'PUT',
        headers: {
          ...deploymentHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(target),
      },
    ));
  },
  async deleteRemoteDeploymentTarget(hostId) {
    await request(`/deployments/targets/${encodeURIComponent(hostId)}`, {
      method: 'DELETE',
      headers: deploymentHeaders(),
    });
  },
  async deployRemoteHost(hostId, archive, password) {
    return parseRemoteDeploymentResult(await request(
      `/deployments/${encodeURIComponent(hostId)}/deploy`,
      {
        method: 'POST',
        headers: {
          ...deploymentHeaders(password),
          'Content-Type': 'application/gzip',
        },
        body: archive,
      },
    ));
  },
  async getRemoteDeploymentStatus(hostId, password) {
    return parseRemoteDeploymentResult(await request(
      `/deployments/${encodeURIComponent(hostId)}/status`,
      { headers: deploymentHeaders(password) },
    ));
  },
  async startRemoteDeployment(hostId, password) {
    return parseRemoteDeploymentResult(await request(
      `/deployments/${encodeURIComponent(hostId)}/start`,
      {
        method: 'POST',
        headers: deploymentHeaders(password),
      },
    ));
  },
  async stopRemoteDeployment(hostId, password) {
    return parseRemoteDeploymentResult(await request(
      `/deployments/${encodeURIComponent(hostId)}/stop`,
      {
        method: 'POST',
        headers: deploymentHeaders(password),
      },
    ));
  },
  async getTopology() {
    return toTopology(parseTopology(await request('/topology')));
  },
  async getTopologySnapshot() {
    return snapshotForExport(await request('/topology'));
  },
  async listProcesses() {
    return parseProcessList(await request('/processes'));
  },
  async getProcess(pid) {
    try {
      return parseProcessDetails(await request(`/processes/${pid}`));
    } catch (cause: unknown) {
      if (cause instanceof ApiError && cause.status === 404) return null;
      throw cause;
    }
  },
  async listEndpoints() {
    return parseEndpointList(await request('/network/endpoints'));
  },
  async listSnapshots() {
    const value = await request('/snapshots');
    if (!isObject(value) || !Array.isArray(value.snapshots)) {
      throw new Error('The collector returned an invalid snapshot list.');
    }
    return value.snapshots.map(parseSnapshotRecord);
  },
  async importSnapshot(snapshot, fileName) {
    const result = await request('/snapshots/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        snapshot: {
          host: snapshot.host,
          capturedAt: snapshot.capturedAt,
          nodes: snapshot.nodes,
          edges: snapshot.edges,
        },
      }),
    });
    if (!isObject(result) || typeof result.snapshotId !== 'string') {
      throw new Error('The collector returned an invalid snapshot import response.');
    }
    return {
      id: result.snapshotId,
      fileName,
      host: snapshot.host,
      capturedAt: snapshot.capturedAt,
      processCount: snapshot.nodes.filter((node) => node.type === 'process').length,
      status: 'valid',
    };
  },
  async exportSnapshot(snapshotId) {
    return snapshotForExport(await request(`/snapshots/${encodeURIComponent(snapshotId)}/export`));
  },
};
