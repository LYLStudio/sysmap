import type { NetworkEndpoint, ProcessRecord, TopologyEdge } from '../types/topology';
import { processIdentity } from './fleetExplorer';

export type GraphPoint = [number, number, number];

export interface TopologyLayout {
  positions: Map<string, GraphPoint>;
  radius: number;
}

export function layoutTopology(
  processes: ProcessRecord[],
  edges: TopologyEdge[],
  centerProcessId: string,
): TopologyLayout {
  const processById = new Map(
    processes.map((process) => [processIdentity(process.hostId, process.pid), process]),
  );
  const parentAdjacency = new Map(
    processes.map((process) => [processIdentity(process.hostId, process.pid), new Set<string>()]),
  );
  for (const edge of edges) {
    const sourceId = processIdentity(edge.sourceHostId, edge.sourcePid);
    const targetId = processIdentity(edge.targetHostId, edge.targetPid);
    if (edge.kind !== 'parent' || sourceId === targetId
      || !processById.has(sourceId) || !processById.has(targetId)) continue;
    parentAdjacency.get(sourceId)?.add(targetId);
    parentAdjacency.get(targetId)?.add(sourceId);
  }

  const center = processById.get(centerProcessId)
    ?? processes.find((process) => process.parentPid === null)
    ?? processes[0];
  if (!center) return { positions: new Map(), radius: 0 };

  const centerId = processIdentity(center.hostId, center.pid);
  const distances = new Map<string, number>([[centerId, 0]]);
  const layoutParents = new Map<string, string | null>([[centerId, null]]);
  const queue = [centerId];
  let maxDistance = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index];
    const distance = distances.get(id) ?? 0;
    for (const neighbor of parentAdjacency.get(id) ?? []) {
      if (distances.has(neighbor)) continue;
      distances.set(neighbor, distance + 1);
      layoutParents.set(neighbor, id);
      maxDistance = Math.max(maxDistance, distance + 1);
      queue.push(neighbor);
    }
  }

  const layoutChildren = new Map<string, ProcessRecord[]>();
  const disconnected: ProcessRecord[] = [];
  for (const process of processes) {
    const id = processIdentity(process.hostId, process.pid);
    const parentId = layoutParents.get(id);
    if (parentId === undefined) {
      disconnected.push(process);
      continue;
    }
    if (parentId === null) continue;
    const children = layoutChildren.get(parentId) ?? [];
    children.push(process);
    layoutChildren.set(parentId, children);
  }
  for (const children of layoutChildren.values()) {
    children.sort((left, right) => (
      (left.hostName ?? '').localeCompare(right.hostName ?? '') || left.pid - right.pid
    ));
  }

  const subtreeSizes = new Map<string, number>(queue.map((id) => [id, 1]));
  for (const id of [...queue].reverse()) {
    const parentId = layoutParents.get(id);
    if (parentId !== null && parentId !== undefined) {
      subtreeSizes.set(
        parentId,
        (subtreeSizes.get(parentId) ?? 1) + (subtreeSizes.get(id) ?? 1),
      );
    }
  }

  const levelSizes = new Map<number, number>();
  for (const level of distances.values()) {
    levelSizes.set(level, (levelSizes.get(level) ?? 0) + 1);
  }

  const positions = new Map<string, GraphPoint>([[centerId, [0, 0, 0]]]);
  const intervals = new Map<string, [number, number]>([[centerId, [-Math.PI, Math.PI]]]);
  for (const id of queue) {
    const children = layoutChildren.get(id) ?? [];
    if (children.length === 0) continue;
    const interval = intervals.get(id) ?? [-Math.PI, Math.PI];
    const totalSize = children.reduce(
      (count, child) => count + (subtreeSizes.get(processIdentity(child.hostId, child.pid)) ?? 1),
      0,
    );
    let cursor = interval[0];
    for (const child of children) {
      const childId = processIdentity(child.hostId, child.pid);
      const childSize = subtreeSizes.get(childId) ?? 1;
      const next = cursor + ((interval[1] - interval[0]) * childSize) / totalSize;
      const level = distances.get(childId) ?? 1;
      const radius = Math.max(
        level * 2.25,
        ((levelSizes.get(level) ?? 1) * 0.9) / (2 * Math.PI),
      );
      const angle = (cursor + next) / 2;
      positions.set(childId, [
        Math.cos(angle) * radius,
        Math.sin(angle) * radius,
        level % 2 === 0 ? 0.4 : -0.4,
      ]);
      intervals.set(childId, [cursor, next]);
      cursor = next;
    }
  }

  if (disconnected.length > 0) {
    disconnected.sort((left, right) => (
      (left.hostName ?? '').localeCompare(right.hostName ?? '') || left.pid - right.pid
    ));
    const level = maxDistance + 1;
    const radius = Math.max(
      level * 2.25,
      (disconnected.length * 0.9) / (2 * Math.PI),
    );
    disconnected.forEach((process, index) => {
      const id = processIdentity(process.hostId, process.pid);
      const angle = (index / disconnected.length) * Math.PI * 2;
      positions.set(id, [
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
  processPositions: Map<string, GraphPoint>,
): Map<string, GraphPoint> {
  const endpointsByPid = new Map<string, NetworkEndpoint[]>();
  for (const endpoint of endpoints) {
    const ownerId = endpoint.pid === null
      ? undefined
      : processIdentity(endpoint.hostId, endpoint.pid);
    if (!ownerId || !processPositions.has(ownerId)) continue;
    const group = endpointsByPid.get(ownerId) ?? [];
    group.push(endpoint);
    endpointsByPid.set(ownerId, group);
  }

  const positions = new Map<string, GraphPoint>();
  for (const [ownerId, group] of endpointsByPid) {
    const owner = processPositions.get(ownerId);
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
