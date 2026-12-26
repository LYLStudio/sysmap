import { describe, expect, it } from 'vitest';
import {
  buildProcessTree,
  filterProcessTree,
  groupNetworkEndpoints,
} from '../src/utils/explorerTree';
import type { NetworkEndpoint, ProcessRecord } from '../src/types/topology';

const processes: ProcessRecord[] = [
  { pid: 1, name: 'init', parentPid: null, user: 'root', state: 'running', command: '/sbin/init', startedAt: 'now' },
  { pid: 10, name: 'web', parentPid: 1, user: 'user', state: 'running', command: '/usr/bin/web', startedAt: 'now' },
  { pid: 11, name: 'worker', parentPid: 10, user: 'user', state: 'sleeping', command: '/usr/bin/worker', startedAt: 'now' },
  { pid: 20, name: 'database', parentPid: 1, user: 'user', state: 'sleeping', command: '/usr/bin/db', startedAt: 'now' },
];

const endpoints: NetworkEndpoint[] = [
  { id: 'web-tcp', pid: 10, protocol: 'TCP', localAddress: '127.0.0.1:8080', remoteAddress: null, state: 'LISTEN' },
  { id: 'web-udp', pid: 10, protocol: 'UDP', localAddress: '0.0.0.0:5353', remoteAddress: null, state: 'BOUND' },
  { id: 'unowned', pid: null, protocol: 'UNIX', localAddress: '/run/service.sock', remoteAddress: null, state: 'LISTEN' },
];

describe('explorer tree grouping', () => {
  it('builds process ancestry and keeps a search match under its ancestor context', () => {
    const tree = buildProcessTree(processes);
    const filtered = filterProcessTree(tree, 'worker');

    expect(tree.map((node) => node.process.pid)).toEqual([1]);
    expect(tree[0].matchingProcessCount).toBe(4);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].process.pid).toBe(1);
    expect(filtered[0].matchingProcessCount).toBe(1);
    expect(filtered[0].children[0].process.pid).toBe(10);
    expect(filtered[0].children[0].children[0].process.pid).toBe(11);
  });

  it('breaks invalid parent cycles into finite tree roots', () => {
    const cyclic = processes.slice(0, 2).map((process) => ({
      ...process,
      parentPid: process.pid === 1 ? 10 : 1,
    }));
    const tree = buildProcessTree(cyclic);

    expect(tree).toHaveLength(1);
    expect(tree[0].process.pid).toBe(1);
    expect(tree[0].children[0].process.pid).toBe(10);
  });

  it('groups searched endpoints by owning process and protocol', () => {
    const groups = groupNetworkEndpoints(processes, endpoints, '8080');

    expect(groups).toHaveLength(1);
    expect(groups[0].process?.name).toBe('web');
    expect(groups[0].protocols).toEqual([
      { protocol: 'TCP', endpoints: [endpoints[0]] },
    ]);
  });
});
