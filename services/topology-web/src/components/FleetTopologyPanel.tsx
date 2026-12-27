import { Body1, Subtitle1 } from '@fluentui/react-components';
import type { FleetHostTopology, FleetNetworkLink, FleetTopology } from '../types/topology';

function processName(host: FleetHostTopology | undefined, pid: number): string {
  return host?.topology?.nodes.find(
    (node) => node.type === 'process' && node.process?.pid === pid,
  )?.process?.name ?? 'Unknown process';
}

function FleetConnection({ link, hosts }: {
  link: FleetNetworkLink;
  hosts: Map<string, FleetHostTopology>;
}): React.ReactNode {
  const source = hosts.get(link.sourceHostId);
  const target = hosts.get(link.targetHostId);

  return (
    <li className="fleet-connection">
      <div className="fleet-connection__side">
        <span className="fleet-connection__host">{link.sourceHost}</span>
        <span className="fleet-connection__id">[{link.sourceHostId}]</span>
        <strong>{processName(source, link.sourcePid)}</strong>
        <span>PID {link.sourcePid}</span>
        <code>{link.sourceAddress}</code>
      </div>
      <span className="fleet-connection__arrow" aria-label="connects to">→</span>
      <div className="fleet-connection__side">
        <span className="fleet-connection__host">{link.targetHost}</span>
        <span className="fleet-connection__id">[{link.targetHostId}]</span>
        <strong>{processName(target, link.targetPid)}</strong>
        <span>PID {link.targetPid}</span>
        <code>{link.targetAddress}</code>
      </div>
    </li>
  );
}

export function FleetTopologyPanel({ fleet }: { fleet: FleetTopology }): React.ReactNode {
  const hosts = new Map(fleet.hosts.map((host) => [host.id, host]));
  const linkedProcesses = new Map<string, Set<number>>();
  for (const link of fleet.networkLinks) {
    linkedProcesses.set(
      link.sourceHostId,
      new Set([...(linkedProcesses.get(link.sourceHostId) ?? []), link.sourcePid]),
    );
    linkedProcesses.set(
      link.targetHostId,
      new Set([...(linkedProcesses.get(link.targetHostId) ?? []), link.targetPid]),
    );
  }
  const onlineCount = fleet.hosts.filter((host) => host.status === 'online').length;
  const remoteHosts = fleet.hosts.filter((host) => host.id !== 'local');

  return (
    <section className="fleet-topology" aria-label="Multi-host topology">
      <header className="fleet-topology__header">
        <div>
          <Subtitle1>Multi-host topology</Subtitle1>
          <Body1>{onlineCount} of {fleet.hosts.length} configured hosts online</Body1>
        </div>
        <span className="view-badge">{fleet.networkLinks.length} verified cross-host connections</span>
      </header>
      <div className="fleet-hosts" aria-label="Configured hosts">
        {fleet.hosts.map((host) => (
          <article className="fleet-host" key={host.id}>
            <div className="fleet-host__name">
              <strong>{host.name}</strong>
              <span className={`fleet-status fleet-status--${host.status}`}>{host.status}</span>
            </div>
            <code>{host.host}</code>
            <span className="fleet-host__id">ID: {host.id}</span>
            {host.status === 'online' && host.topology
              ? (
                <>
                  <span>
                    {host.topology.nodes.filter((node) => node.type === 'process').length} processes
                    {' · '}{host.topology.edges.filter((edge) => edge.type !== 'owns').length} local process links
                  </span>
                  {(linkedProcesses.get(host.id)?.size ?? 0) > 0 && (
                    <ul className="fleet-host__processes" aria-label={`${host.name} processes in cross-host connections`}>
                      {[...(linkedProcesses.get(host.id) ?? [])].map((pid) => (
                        <li key={pid}><strong>{processName(host, pid)}</strong><span>PID {pid}</span></li>
                      ))}
                    </ul>
                  )}
                </>
              )
              : <p role="status">{host.error ?? 'Host did not return topology data.'}</p>}
          </article>
        ))}
      </div>
      {fleet.networkLinks.length > 0 ? (
        <ol className="fleet-connections" aria-label="Verified client to server process connections">
          {fleet.networkLinks.map((link) => (
            <FleetConnection key={link.id} link={link} hosts={hosts} />
          ))}
        </ol>
      ) : (
        <p className="fleet-topology__empty">
          {remoteHosts.length === 0
            ? 'No remote hosts are configured. Add peers to the collector hosts file to view cross-host connections.'
            : 'No cross-host TCP connections could be verified from matching live socket tuples and listener processes.'}
        </p>
      )}
    </section>
  );
}
