export interface ProcessRecord {
  pid: number;
  hostId?: string;
  hostName?: string;
  name: string;
  parentPid: number | null;
  user: string;
  state: string;
  command: string;
  startedAt: string;
}

export interface NetworkEndpoint {
  id: string;
  hostId?: string;
  hostName?: string;
  pid: number | null;
  protocol: 'TCP' | 'UDP' | 'UNIX';
  localAddress: string;
  remoteAddress: string | null;
  state: string;
}

export interface TopologyEdge {
  id?: string;
  sourcePid: number;
  targetPid: number;
  sourceHostId?: string;
  targetHostId?: string;
  kind: 'parent' | 'network';
}

export interface Topology {
  host: string;
  capturedAt: string;
  nodes: ProcessRecord[];
  edges: TopologyEdge[];
}

export interface HostHealth {
  status: 'healthy' | 'unhealthy';
  host: string;
  services: Record<string, boolean>;
}

export interface SnapshotProcess {
  pid: number;
  parentPid: number | null;
  name: string;
  executable: string | null;
  uid: number | null;
  username: string | null;
  state: string | null;
}

export interface SnapshotEndpoint {
  id: string;
  protocol: 'tcp' | 'udp' | 'unix';
  localAddress: string;
  localPort: number | null;
  remoteAddress: string | null;
  remotePort: number | null;
  state: string | null;
  pid: number | null;
}

export interface SnapshotNode {
  id: string;
  type: 'process' | 'endpoint';
  label: string;
  process: SnapshotProcess | null;
  endpoint: SnapshotEndpoint | null;
}

export interface SnapshotEdge {
  id: string;
  source: string;
  target: string;
  type: 'parent' | 'owns' | 'network';
}

export interface TopologySnapshot {
  schemaVersion: 1;
  host: string;
  capturedAt: string;
  nodes: SnapshotNode[];
  edges: SnapshotEdge[];
}

export interface FleetHostTopology {
  id: string;
  name: string;
  host: string;
  status: 'online' | 'unreachable';
  topology: Omit<TopologySnapshot, 'schemaVersion'> | null;
  error: string | null;
}

export interface FleetNetworkLink {
  id: string;
  sourceHostId: string;
  sourceHost: string;
  sourcePid: number;
  sourceEndpointId: string;
  sourceAddress: string;
  targetHostId: string;
  targetHost: string;
  targetPid: number;
  targetEndpointId: string;
  targetAddress: string;
}

export interface FleetTopology {
  hosts: FleetHostTopology[];
  networkLinks: FleetNetworkLink[];
}

export interface RemoteApiDefaults {
  bindHost: string;
  servicePort: number;
  tlsEnabled: boolean;
  tlsCertPath: string | null;
  tlsKeyPath: string | null;
  caFile: string | null;
  bearerEnabled: boolean;
  allowInsecureRemote: boolean;
}

export interface RemoteDeploymentTarget {
  id: string;
  name: string;
  sshHost: string;
  sshPort: number;
  sshUser: string;
  serviceHost: string;
  installDir: string;
  authMethod: 'key' | 'password';
}

export interface RemoteDeploymentConfiguration {
  apiDefaults: RemoteApiDefaults | null;
  targets: RemoteDeploymentTarget[];
}

export interface RemoteDeploymentResult {
  hostId: string;
  operation: 'deploy' | 'start' | 'stop' | 'status';
  state: 'deployed' | 'running' | 'stopped';
  message: string;
}

export interface SnapshotRecord {
  id: string;
  fileName: string;
  host: string;
  capturedAt: string;
  processCount: number;
  status: 'valid' | 'error';
  validationMessage?: string;
}

export interface ProcessDetails {
  process: ProcessRecord;
  parent: ProcessRecord | null;
  children: ProcessRecord[];
  endpoints: NetworkEndpoint[];
}
