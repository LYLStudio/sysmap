import { describe, expect, it } from 'vitest';
import { isTopologySnapshot } from '../src/api/snapshotValidation';

const processNode = {
  id: 'process:1',
  type: 'process',
  label: 'init',
  process: {
    pid: 1,
    parentPid: null,
    name: 'init',
    executable: '/sbin/init',
    uid: 0,
    username: 'root',
    state: 'S',
  },
  endpoint: null,
};

describe('snapshot validation', () => {
  it('rejects malformed snapshots and graph references', () => {
    expect(isTopologySnapshot({})).toBe(false);
    expect(isTopologySnapshot({
      schemaVersion: 1,
      host: 'local-host',
      capturedAt: '2026-12-26T14:10:00Z',
      nodes: [processNode],
      edges: [{
        id: 'parent:1:2',
        source: 'process:1',
        target: 'process:2',
        type: 'parent',
      }],
    })).toBe(false);
  });

  it('accepts a complete empty snapshot', () => {
    expect(isTopologySnapshot({
      schemaVersion: 1,
      host: 'local-host',
      capturedAt: '2026-12-26T14:10:00Z',
      nodes: [],
      edges: [],
    })).toBe(true);
  });

  it('accepts directed process-to-process network edges', () => {
    expect(isTopologySnapshot({
      schemaVersion: 1,
      host: 'local-host',
      capturedAt: '2026-12-26T14:10:00Z',
      nodes: [
        processNode,
        {
          ...processNode,
          id: 'process:2',
          label: 'client',
          process: { ...processNode.process, pid: 2, parentPid: 1, name: 'client' },
        },
      ],
      edges: [{
        id: 'network:2:1',
        source: 'process:2',
        target: 'process:1',
        type: 'network',
      }],
    })).toBe(true);
  });

  it('accepts a collector-shaped process and endpoint snapshot', () => {
    expect(isTopologySnapshot({
      schemaVersion: 1,
      host: 'local-host',
      capturedAt: '2026-12-26T14:10:00Z',
      nodes: [
        processNode,
        {
          id: 'endpoint:tcp:123:1',
          type: 'endpoint',
          label: 'tcp 127.0.0.1:8080',
          process: null,
          endpoint: {
            id: 'endpoint:tcp:123:1',
            protocol: 'tcp',
            localAddress: '127.0.0.1',
            localPort: 8080,
            remoteAddress: null,
            remotePort: null,
            state: 'LISTEN',
            pid: 1,
          },
        },
      ],
      edges: [{
        id: 'owns:1:endpoint:tcp:123:1',
        source: 'process:1',
        target: 'endpoint:tcp:123:1',
        type: 'owns',
      }],
    })).toBe(true);
  });
});
