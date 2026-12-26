import { describe, expect, it } from 'vitest';
import { layoutEndpointPositions, layoutTopology } from '../src/utils/topologyLayout';
import type { NetworkEndpoint, ProcessRecord, TopologyEdge } from '../src/types/topology';

const processes: ProcessRecord[] = [
  { pid: 1, name: 'init', parentPid: null, user: 'root', state: 'running', command: 'init', startedAt: 'now' },
  { pid: 2, name: 'web', parentPid: 1, user: 'user', state: 'running', command: 'web', startedAt: 'now' },
  { pid: 3, name: 'worker', parentPid: 1, user: 'user', state: 'running', command: 'worker', startedAt: 'now' },
  { pid: 4, name: 'unrelated', parentPid: null, user: 'user', state: 'sleeping', command: 'other', startedAt: 'now' },
];

const edges: TopologyEdge[] = [
  { sourcePid: 1, targetPid: 2, kind: 'parent' },
  { sourcePid: 1, targetPid: 3, kind: 'parent' },
];

describe('topology layout', () => {
  it('centers the selected process and spreads siblings radially with disconnected nodes outside', () => {
    const layout = layoutTopology(processes, edges, 1);

    expect(layout.positions.get(1)).toEqual([0, 0, 0]);
    expect(layout.positions.get(2)).not.toEqual(layout.positions.get(3));
    expect(Math.hypot(...layout.positions.get(4)!.slice(0, 2))).toBeGreaterThan(
      Math.hypot(...layout.positions.get(2)!.slice(0, 2)),
    );
    expect(layout.radius).toBeGreaterThan(2);
  });

  it('arranges endpoints around their owning process rather than in one vertical stack', () => {
    const endpoints: NetworkEndpoint[] = [1, 2, 3].map((port) => ({
      id: `socket-${port}`,
      pid: 2,
      protocol: 'TCP',
      localAddress: `127.0.0.1:${port}`,
      remoteAddress: null,
      state: 'LISTEN',
    }));
    const processPositions = new Map([[2, [3, 4, 0] as [number, number, number]]]);
    const positions = layoutEndpointPositions(endpoints, processPositions);

    expect(positions.size).toBe(3);
    expect(new Set([...positions.values()].map((point) => point[1])).size).toBeGreaterThan(1);
  });
});
