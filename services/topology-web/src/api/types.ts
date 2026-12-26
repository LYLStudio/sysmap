import type {
  HostHealth,
  FleetTopology,
  NetworkEndpoint,
  ProcessDetails,
  ProcessRecord,
  SnapshotRecord,
  Topology,
  TopologySnapshot,
} from '../types/topology';

export interface ApiClient {
  getHealth(): Promise<HostHealth | null>;
  getFleetTopology(): Promise<FleetTopology>;
  getTopology(): Promise<Topology>;
  getTopologySnapshot(): Promise<TopologySnapshot>;
  listProcesses(): Promise<ProcessRecord[]>;
  getProcess(pid: number): Promise<ProcessDetails | null>;
  listEndpoints(): Promise<NetworkEndpoint[]>;
  listSnapshots(): Promise<SnapshotRecord[]>;
  importSnapshot(snapshot: TopologySnapshot, fileName: string): Promise<SnapshotRecord>;
  exportSnapshot(snapshotId: string): Promise<TopologySnapshot>;
}
