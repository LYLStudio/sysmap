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
    const layout = layoutTopology(processes, edges, 'local:1');

    expect(layout.positions.get('local:1')).toEqual([0, 0, 0]);
    expect(layout.positions.get('local:2')).not.toEqual(layout.positions.get('local:3'));
    expect(Math.hypot(...layout.positions.get('local:4')!.slice(0, 2))).toBeGreaterThan(
      Math.hypot(...layout.positions.get('local:2')!.slice(0, 2)),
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
    const processPositions = new Map([['local:2', [3, 4, 0] as [number, number, number]]]);
    const positions = layoutEndpointPositions(endpoints, processPositions);

    expect(positions.size).toBe(3);
    expect(new Set([...positions.values()].map((point) => point[1])).size).toBeGreaterThan(1);
  });

  it('keeps identical PIDs on separate hosts as distinct graph positions', () => {
    const duplicatePids: ProcessRecord[] = [
      { ...processes[0], hostId: 'local', hostName: 'control' },
      { ...processes[0], hostId: 'remote', hostName: 'worker' },
    ];
    const layout = layoutTopology(duplicatePids, [], 'local:1');

    expect(layout.positions.size).toBe(2);
    expect(layout.positions.get('local:1')).not.toEqual(layout.positions.get('remote:1'));
  });
});
