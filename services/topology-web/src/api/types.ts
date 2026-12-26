import type {
  HostHealth,
  FleetTopology,
  NetworkEndpoint,
  ProcessDetails,
  ProcessRecord,
  RemoteApiDefaults,
  RemoteDeploymentConfiguration,
  RemoteDeploymentResult,
  RemoteDeploymentTarget,
  SnapshotRecord,
  Topology,
  TopologySnapshot,
} from '../types/topology';

export interface ApiClient {
  getHealth(): Promise<HostHealth | null>;
  getFleetTopology(): Promise<FleetTopology>;
  getRemoteDeploymentConfiguration(): Promise<RemoteDeploymentConfiguration>;
  saveRemoteApiDefaults(defaults: RemoteApiDefaults): Promise<RemoteApiDefaults>;
  saveRemoteDeploymentTarget(target: RemoteDeploymentTarget): Promise<RemoteDeploymentTarget>;
  deleteRemoteDeploymentTarget(hostId: string): Promise<void>;
  deployRemoteHost(hostId: string, archive: File, password?: string): Promise<RemoteDeploymentResult>;
  getRemoteDeploymentStatus(hostId: string, password?: string): Promise<RemoteDeploymentResult>;
  startRemoteDeployment(hostId: string, password?: string): Promise<RemoteDeploymentResult>;
  stopRemoteDeployment(hostId: string, password?: string): Promise<RemoteDeploymentResult>;
  getTopology(): Promise<Topology>;
  getTopologySnapshot(): Promise<TopologySnapshot>;
  listProcesses(): Promise<ProcessRecord[]>;
  getProcess(pid: number): Promise<ProcessDetails | null>;
  listEndpoints(): Promise<NetworkEndpoint[]>;
  listSnapshots(): Promise<SnapshotRecord[]>;
  importSnapshot(snapshot: TopologySnapshot, fileName: string): Promise<SnapshotRecord>;
  exportSnapshot(snapshotId: string): Promise<TopologySnapshot>;
}
