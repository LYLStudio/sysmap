import type { NetworkEndpoint, ProcessRecord } from '../types/topology';
import { processIdentity } from './fleetExplorer';

export interface ProcessTreeNode {
  process: ProcessRecord;
  children: ProcessTreeNode[];
  matchesSearch: boolean;
  matchingProcessCount: number;
}

export interface NetworkProtocolGroup {
  protocol: NetworkEndpoint['protocol'];
  endpoints: NetworkEndpoint[];
}

export interface NetworkProcessGroup {
  hostId: string | undefined;
  hostName: string | undefined;
  pid: number | null;
  process: ProcessRecord | null;
  protocols: NetworkProtocolGroup[];
  endpointCount: number;
}

function processMatches(process: ProcessRecord, query: string): boolean {
  return process.hostName?.toLowerCase().includes(query) === true
    || process.name.toLowerCase().includes(query)
    || String(process.pid).includes(query)
    || process.command.toLowerCase().includes(query);
}

function endpointMatches(endpoint: NetworkEndpoint, query: string): boolean {
  return endpoint.hostName?.toLowerCase().includes(query) === true
    || endpoint.localAddress.toLowerCase().includes(query)
    || endpoint.remoteAddress?.toLowerCase().includes(query) === true
    || endpoint.protocol.toLowerCase().includes(query)
    || endpoint.state.toLowerCase().includes(query);
}

export function filterNetworkEndpoints(
  processes: ProcessRecord[],
  endpoints: NetworkEndpoint[],
  value: string,
): NetworkEndpoint[] {
  const query = value.trim().toLowerCase();
  if (!query) return endpoints;
  const processByPid = new Map(
    processes.map((process) => [processIdentity(process.hostId, process.pid), process]),
  );
  return endpoints.filter((endpoint) => {
    const owner = endpoint.pid === null
      ? undefined
      : processByPid.get(processIdentity(endpoint.hostId, endpoint.pid));
    return endpointMatches(endpoint, query) || (owner !== undefined && processMatches(owner, query));
  });
}

export function buildProcessTree(processes: ProcessRecord[]): ProcessTreeNode[] {
  const processByPid = new Map(
    processes.map((process) => [processIdentity(process.hostId, process.pid), process]),
  );
  const parentByPid = new Map<string, string | null>();

  for (const process of processes) {
    const id = processIdentity(process.hostId, process.pid);
    const parentPid = process.parentPid;
    parentByPid.set(
      id,
      parentPid !== null && parentPid !== process.pid
        && processByPid.has(processIdentity(process.hostId, parentPid))
        ? processIdentity(process.hostId, parentPid)
        : null,
    );
  }

  const complete = new Set<string>();
  for (const process of processes) {
    const path: string[] = [];
    const pathIndexes = new Map<string, number>();
    let current: string | null = processIdentity(process.hostId, process.pid);
    while (current !== null && !complete.has(current) && !pathIndexes.has(current)) {
      pathIndexes.set(current, path.length);
      path.push(current);
      current = parentByPid.get(current) ?? null;
    }
    if (current !== null && pathIndexes.has(current)) {
      const cycle = path.slice(pathIndexes.get(current) ?? 0);
      const rootId = cycle.reduce((minimum, id) => {
        const leftPid = Number(minimum.slice(minimum.lastIndexOf(':') + 1));
        const rightPid = Number(id.slice(id.lastIndexOf(':') + 1));
        return rightPid < leftPid ? id : minimum;
      }, cycle[0]);
      parentByPid.set(rootId, null);
    }
    path.forEach((id) => complete.add(id));
  }

  const nodes = new Map<string, ProcessTreeNode>(
    processes.map((process) => [
      processIdentity(process.hostId, process.pid),
      { process, children: [], matchesSearch: true, matchingProcessCount: 1 },
    ]),
  );
  const roots: ProcessTreeNode[] = [];
  for (const process of processes) {
    const id = processIdentity(process.hostId, process.pid);
    const node = nodes.get(id);
    if (!node) continue;
    const parentId = parentByPid.get(id);
    const parent = parentId === null || parentId === undefined ? undefined : nodes.get(parentId);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  const sortAndCount = (node: ProcessTreeNode): number => {
    node.children.sort((left, right) => left.process.pid - right.process.pid);
    node.matchingProcessCount = 1 + node.children.reduce(
      (count, child) => count + sortAndCount(child),
      0,
    );
    return node.matchingProcessCount;
  };
  roots.sort((left, right) => (
    (left.process.hostName ?? '').localeCompare(right.process.hostName ?? '')
    || left.process.pid - right.process.pid
  ));
  roots.forEach(sortAndCount);
  return roots;
}

export function filterProcessTree(
  nodes: ProcessTreeNode[],
  value: string,
): ProcessTreeNode[] {
  const query = value.trim().toLowerCase();
  if (!query) return nodes;

  return nodes.flatMap((node) => {
    const matchesHost = node.process.hostName?.toLowerCase().includes(query) === true;
    const children = matchesHost ? node.children : filterProcessTree(node.children, query);
    const matchesSearch = processMatches(node.process, query);
    if (!matchesSearch && children.length === 0) return [];
    return [{
      ...node,
      children,
      matchesSearch,
      matchingProcessCount: matchesHost
        ? node.matchingProcessCount
        : Number(matchesSearch) + children.reduce(
          (count, child) => count + child.matchingProcessCount,
          0,
        ),
    }];
  });
}

export function groupNetworkEndpoints(
  processes: ProcessRecord[],
  endpoints: NetworkEndpoint[],
  value: string,
): NetworkProcessGroup[] {
  const processByPid = new Map(
    processes.map((process) => [processIdentity(process.hostId, process.pid), process]),
  );
  const groups = new Map<
    string,
    { hostId: string | undefined; hostName: string | undefined; pid: number | null;
      protocols: Map<NetworkEndpoint['protocol'], NetworkEndpoint[]> }
  >();

  for (const endpoint of filterNetworkEndpoints(processes, endpoints, value)) {
    const groupId = processIdentity(endpoint.hostId, endpoint.pid ?? -1);
    const group = groups.get(groupId) ?? {
      hostId: endpoint.hostId,
      hostName: endpoint.hostName,
      pid: endpoint.pid,
      protocols: new Map(),
    };
    const byProtocol = group.protocols;
    const protocolEndpoints = byProtocol.get(endpoint.protocol) ?? [];
    protocolEndpoints.push(endpoint);
    byProtocol.set(endpoint.protocol, protocolEndpoints);
    groups.set(groupId, group);
  }

  return [...groups.values()]
    .map(({ hostId, hostName, pid, protocols: byProtocol }) => {
      const protocols = [...byProtocol.entries()]
        .map(([protocol, groupEndpoints]) => ({
          protocol,
          endpoints: groupEndpoints,
        }))
        .sort((left, right) => left.protocol.localeCompare(right.protocol));
      return {
        hostId,
        hostName,
        pid,
        process: pid === null
          ? null
          : processByPid.get(processIdentity(hostId, pid)) ?? null,
        protocols,
        endpointCount: protocols.reduce((count, group) => count + group.endpoints.length, 0),
      };
    })
    .sort((left, right) => {
      const host = (left.hostName ?? '').localeCompare(right.hostName ?? '');
      if (host !== 0) return host;
      if (left.pid === null) return 1;
      if (right.pid === null) return -1;
      return (left.process?.name ?? '').localeCompare(right.process?.name ?? '')
        || left.pid - right.pid;
    });
}
