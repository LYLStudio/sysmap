import type { NetworkEndpoint, ProcessRecord } from '../types/topology';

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
  pid: number | null;
  process: ProcessRecord | null;
  protocols: NetworkProtocolGroup[];
  endpointCount: number;
}

function processMatches(process: ProcessRecord, query: string): boolean {
  return process.name.toLowerCase().includes(query)
    || String(process.pid).includes(query)
    || process.command.toLowerCase().includes(query);
}

function endpointMatches(endpoint: NetworkEndpoint, query: string): boolean {
  return endpoint.localAddress.toLowerCase().includes(query)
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
  const processByPid = new Map(processes.map((process) => [process.pid, process]));
  return endpoints.filter((endpoint) => {
    const owner = endpoint.pid === null ? undefined : processByPid.get(endpoint.pid);
    return endpointMatches(endpoint, query) || (owner !== undefined && processMatches(owner, query));
  });
}

export function buildProcessTree(processes: ProcessRecord[]): ProcessTreeNode[] {
  const processByPid = new Map(processes.map((process) => [process.pid, process]));
  const parentByPid = new Map<number, number | null>();

  for (const process of processes) {
    const parentPid = process.parentPid;
    parentByPid.set(
      process.pid,
      parentPid !== null && parentPid !== process.pid && processByPid.has(parentPid)
        ? parentPid
        : null,
    );
  }

  const complete = new Set<number>();
  for (const process of processes) {
    const path: number[] = [];
    const pathIndexes = new Map<number, number>();
    let current: number | null = process.pid;
    while (current !== null && !complete.has(current) && !pathIndexes.has(current)) {
      pathIndexes.set(current, path.length);
      path.push(current);
      current = parentByPid.get(current) ?? null;
    }
    if (current !== null && pathIndexes.has(current)) {
      const cycle = path.slice(pathIndexes.get(current) ?? 0);
      const rootPid = cycle.reduce((minimum, pid) => Math.min(minimum, pid), cycle[0]);
      parentByPid.set(rootPid, null);
    }
    path.forEach((pid) => complete.add(pid));
  }

  const nodes = new Map<number, ProcessTreeNode>(
    processes.map((process) => [
      process.pid,
      { process, children: [], matchesSearch: true, matchingProcessCount: 1 },
    ]),
  );
  const roots: ProcessTreeNode[] = [];
  for (const process of processes) {
    const node = nodes.get(process.pid);
    if (!node) continue;
    const parentPid = parentByPid.get(process.pid);
    const parent = parentPid === null || parentPid === undefined ? undefined : nodes.get(parentPid);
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
  roots.sort((left, right) => left.process.pid - right.process.pid);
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
    const children = filterProcessTree(node.children, query);
    const matchesSearch = processMatches(node.process, query);
    if (!matchesSearch && children.length === 0) return [];
    return [{
      ...node,
      children,
      matchesSearch,
      matchingProcessCount: Number(matchesSearch) + children.reduce(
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
  const processByPid = new Map(processes.map((process) => [process.pid, process]));
  const groups = new Map<number | null, Map<NetworkEndpoint['protocol'], NetworkEndpoint[]>>();

  for (const endpoint of filterNetworkEndpoints(processes, endpoints, value)) {
    const byProtocol = groups.get(endpoint.pid) ?? new Map();
    const protocolEndpoints = byProtocol.get(endpoint.protocol) ?? [];
    protocolEndpoints.push(endpoint);
    byProtocol.set(endpoint.protocol, protocolEndpoints);
    groups.set(endpoint.pid, byProtocol);
  }

  return [...groups.entries()]
    .map(([pid, byProtocol]) => {
      const protocols = [...byProtocol.entries()]
        .map(([protocol, groupEndpoints]) => ({
          protocol,
          endpoints: groupEndpoints,
        }))
        .sort((left, right) => left.protocol.localeCompare(right.protocol));
      return {
        pid,
        process: pid === null ? null : processByPid.get(pid) ?? null,
        protocols,
        endpointCount: protocols.reduce((count, group) => count + group.endpoints.length, 0),
      };
    })
    .sort((left, right) => {
      if (left.pid === null) return 1;
      if (right.pid === null) return -1;
      return (left.process?.name ?? '').localeCompare(right.process?.name ?? '')
        || left.pid - right.pid;
    });
}
