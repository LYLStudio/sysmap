export interface ProcessRecord {
  pid: number;
  name: string;
  parentPid: number | null;
  user: string;
  state: string;
  command: string;
  startedAt: string;
}

export interface NetworkEndpoint {
  id: string;
  pid: number | null;
  protocol: 'TCP' | 'UDP' | 'UNIX';
  localAddress: string;
  remoteAddress: string | null;
  state: string;
}

export interface TopologyEdge {
  sourcePid: number;
  targetPid: number;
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
