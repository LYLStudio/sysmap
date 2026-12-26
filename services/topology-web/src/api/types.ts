import type {
  HostHealth,
  FleetTopology,
  NetworkEndpoint,
  ProcessDetails,
  ProcessRecord,
  RemoteDeploymentResult,
  RemoteDeploymentSettings,
  SnapshotRecord,
  Topology,
  TopologySnapshot,
} from '../types/topology';

export interface ApiClient {
  getHealth(): Promise<HostHealth | null>;
  getFleetTopology(): Promise<FleetTopology>;
  listRemoteDeployments(): Promise<RemoteDeploymentSettings[]>;
  saveRemoteDeployment(settings: RemoteDeploymentSettings): Promise<RemoteDeploymentSettings>;
  deployRemoteHost(hostId: string, archive: File): Promise<RemoteDeploymentResult>;
  getRemoteDeploymentStatus(hostId: string): Promise<RemoteDeploymentResult>;
  startRemoteDeployment(hostId: string): Promise<RemoteDeploymentResult>;
  stopRemoteDeployment(hostId: string): Promise<RemoteDeploymentResult>;
  getTopology(): Promise<Topology>;
  getTopologySnapshot(): Promise<TopologySnapshot>;
  listProcesses(): Promise<ProcessRecord[]>;
  getProcess(pid: number): Promise<ProcessDetails | null>;
  listEndpoints(): Promise<NetworkEndpoint[]>;
  listSnapshots(): Promise<SnapshotRecord[]>;
  importSnapshot(snapshot: TopologySnapshot, fileName: string): Promise<SnapshotRecord>;
  exportSnapshot(snapshotId: string): Promise<TopologySnapshot>;
}
