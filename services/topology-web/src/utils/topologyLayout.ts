import type { NetworkEndpoint, ProcessRecord, TopologyEdge } from '../types/topology';

export type GraphPoint = [number, number, number];

export interface TopologyLayout {
  positions: Map<number, GraphPoint>;
  radius: number;
}

export function layoutTopology(
  processes: ProcessRecord[],
  edges: TopologyEdge[],
  centerPid: number,
): TopologyLayout {
  const processByPid = new Map(processes.map((process) => [process.pid, process]));
  const parentAdjacency = new Map(processes.map((process) => [process.pid, new Set<number>()]));
  for (const edge of edges) {
    if (edge.kind !== 'parent'
      || edge.sourcePid === edge.targetPid
      || !processByPid.has(edge.sourcePid)
      || !processByPid.has(edge.targetPid)) continue;
    parentAdjacency.get(edge.sourcePid)?.add(edge.targetPid);
    parentAdjacency.get(edge.targetPid)?.add(edge.sourcePid);
  }

  const center = processByPid.get(centerPid)
    ?? processes.find((process) => process.parentPid === null)
    ?? processes[0];
  if (!center) return { positions: new Map(), radius: 0 };

  const distances = new Map<number, number>([[center.pid, 0]]);
  const layoutParents = new Map<number, number | null>([[center.pid, null]]);
  const queue = [center.pid];
  let maxDistance = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const pid = queue[index];
    const distance = distances.get(pid) ?? 0;
    for (const neighbor of parentAdjacency.get(pid) ?? []) {
      if (distances.has(neighbor)) continue;
      distances.set(neighbor, distance + 1);
      layoutParents.set(neighbor, pid);
      maxDistance = Math.max(maxDistance, distance + 1);
      queue.push(neighbor);
    }
  }

  const layoutChildren = new Map<number, ProcessRecord[]>();
  const disconnected: ProcessRecord[] = [];
  for (const process of processes) {
    const parentPid = layoutParents.get(process.pid);
    if (parentPid === undefined) {
      disconnected.push(process);
      continue;
    }
    if (parentPid === null) continue;
    const children = layoutChildren.get(parentPid) ?? [];
    children.push(process);
    layoutChildren.set(parentPid, children);
  }
  for (const children of layoutChildren.values()) {
    children.sort((left, right) => left.pid - right.pid);
  }

  const subtreeSizes = new Map<number, number>(queue.map((pid) => [pid, 1]));
  for (const pid of [...queue].reverse()) {
    const parentPid = layoutParents.get(pid);
    if (parentPid !== null && parentPid !== undefined) {
      subtreeSizes.set(
        parentPid,
        (subtreeSizes.get(parentPid) ?? 1) + (subtreeSizes.get(pid) ?? 1),
      );
    }
  }

  const levelSizes = new Map<number, number>();
  for (const level of distances.values()) {
    levelSizes.set(level, (levelSizes.get(level) ?? 0) + 1);
  }

  const positions = new Map<number, GraphPoint>([[center.pid, [0, 0, 0]]]);
  const intervals = new Map<number, [number, number]>([[center.pid, [-Math.PI, Math.PI]]]);
  for (const pid of queue) {
    const children = layoutChildren.get(pid) ?? [];
    if (children.length === 0) continue;
    const interval = intervals.get(pid) ?? [-Math.PI, Math.PI];
    const totalSize = children.reduce(
      (count, child) => count + (subtreeSizes.get(child.pid) ?? 1),
      0,
    );
    let cursor = interval[0];
    for (const child of children) {
      const childSize = subtreeSizes.get(child.pid) ?? 1;
      const next = cursor + ((interval[1] - interval[0]) * childSize) / totalSize;
      const level = distances.get(child.pid) ?? 1;
      const radius = Math.max(
        level * 2.25,
        ((levelSizes.get(level) ?? 1) * 0.9) / (2 * Math.PI),
      );
      const angle = (cursor + next) / 2;
      positions.set(child.pid, [
        Math.cos(angle) * radius,
        Math.sin(angle) * radius,
        level % 2 === 0 ? 0.4 : -0.4,
      ]);
      intervals.set(child.pid, [cursor, next]);
      cursor = next;
    }
  }

  if (disconnected.length > 0) {
    disconnected.sort((left, right) => left.pid - right.pid);
    const level = maxDistance + 1;
    const radius = Math.max(
      level * 2.25,
      (disconnected.length * 0.9) / (2 * Math.PI),
    );
    disconnected.forEach((process, index) => {
      const angle = (index / disconnected.length) * Math.PI * 2;
      positions.set(process.pid, [
        Math.cos(angle) * radius,
        Math.sin(angle) * radius,
        level % 2 === 0 ? 0.4 : -0.4,
      ]);
    });
  }

  let radius = 0;
  for (const [x, y, z] of positions.values()) {
    radius = Math.max(radius, Math.hypot(x, y) + Math.abs(z));
  }
  return { positions, radius };
}

export function layoutEndpointPositions(
  endpoints: NetworkEndpoint[],
  processPositions: Map<number, GraphPoint>,
): Map<string, GraphPoint> {
  const endpointsByPid = new Map<number, NetworkEndpoint[]>();
  for (const endpoint of endpoints) {
    if (endpoint.pid === null || !processPositions.has(endpoint.pid)) continue;
    const group = endpointsByPid.get(endpoint.pid) ?? [];
    group.push(endpoint);
    endpointsByPid.set(endpoint.pid, group);
  }

  const positions = new Map<string, GraphPoint>();
  for (const [pid, group] of endpointsByPid) {
    const owner = processPositions.get(pid);
    if (!owner) continue;
    group.sort((left, right) => left.id.localeCompare(right.id));
    group.forEach((endpoint, index) => {
      const ring = Math.floor(index / 12);
      const ringCount = Math.min(group.length - ring * 12, 12);
      const angle = ((index % 12) / ringCount) * Math.PI * 2 + Math.PI / 12;
      const distance = 0.92 + ring * 0.46;
      positions.set(endpoint.id, [
        owner[0] + Math.cos(angle) * distance,
        owner[1] + Math.sin(angle) * distance,
        owner[2] + 0.85 + (ring % 2) * 0.25,
      ]);
    });
  }
  return positions;
}
