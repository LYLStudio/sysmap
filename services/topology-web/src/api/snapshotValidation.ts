import type {
  SnapshotEdge,
  SnapshotEndpoint,
  SnapshotNode,
  SnapshotProcess,
  TopologySnapshot,
} from '../types/topology';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProcess(value: unknown): value is SnapshotProcess {
  return isObject(value)
    && typeof value.pid === 'number'
    && (value.parentPid === null || typeof value.parentPid === 'number')
    && typeof value.name === 'string'
    && (value.executable === null || typeof value.executable === 'string')
    && (value.uid === null || typeof value.uid === 'number')
    && (value.username === null || typeof value.username === 'string')
    && (value.state === null || typeof value.state === 'string');
}

function isEndpoint(value: unknown): value is SnapshotEndpoint {
  return isObject(value)
    && typeof value.id === 'string'
    && (value.protocol === 'tcp' || value.protocol === 'udp' || value.protocol === 'unix')
    && typeof value.localAddress === 'string'
    && (value.localPort === null || typeof value.localPort === 'number')
    && (value.remoteAddress === null || typeof value.remoteAddress === 'string')
    && (value.remotePort === null || typeof value.remotePort === 'number')
    && (value.state === null || typeof value.state === 'string')
    && (value.pid === null || typeof value.pid === 'number');
}

function isNode(value: unknown): value is SnapshotNode {
  return isObject(value)
    && typeof value.id === 'string'
    && typeof value.label === 'string'
    && (
      (value.type === 'process' && isProcess(value.process) && value.endpoint === null)
      || (value.type === 'endpoint' && value.process === null && isEndpoint(value.endpoint))
    );
}

function isEdge(value: unknown): value is SnapshotEdge {
  return isObject(value)
    && typeof value.id === 'string'
    && typeof value.source === 'string'
    && typeof value.target === 'string'
    && (value.type === 'parent' || value.type === 'owns' || value.type === 'network');
}

function hasValidGraph(nodes: SnapshotNode[], edges: SnapshotEdge[]): boolean {
  const nodeIds = new Set(nodes.map((node) => node.id));
  if (nodeIds.size !== nodes.length || new Set(edges.map((edge) => edge.id)).size !== edges.length) {
    return false;
  }
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  return edges.every((edge) => {
    const source = nodesById.get(edge.source);
    const target = nodesById.get(edge.target);
    if (edge.type === 'owns') {
      return source?.type === 'process' && target?.type === 'endpoint';
    }
    return source?.type === 'process' && target?.type === 'process';
  });
}

export function isTopologySnapshot(value: unknown): value is TopologySnapshot {
  if (
    !isObject(value)
    || value.schemaVersion !== 1
    || typeof value.host !== 'string'
    || value.host.trim().length === 0
    || typeof value.capturedAt !== 'string'
    || !Number.isFinite(Date.parse(value.capturedAt))
    || !Array.isArray(value.nodes)
    || !value.nodes.every(isNode)
    || !Array.isArray(value.edges)
    || !value.edges.every(isEdge)
  ) {
    return false;
  }
  return hasValidGraph(value.nodes, value.edges);
}
