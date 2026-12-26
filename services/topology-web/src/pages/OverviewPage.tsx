import {
  Body1,
  Button,
  Card,
  CardHeader,
  MessageBar,
  MessageBarBody,
  Subtitle1,
} from '@fluentui/react-components';
import {
  ArrowRightRegular,
  BranchRegular,
  CheckmarkCircleRegular,
  DataUsageRegular,
  GlobeRegular,
  ServerRegular,
} from '@fluentui/react-icons';
import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { AsyncState } from '../components/AsyncState';
import { HeroPanel } from '../components/HeroPanel';
import { MetricCard } from '../components/MetricCard';
import { useAsyncData } from '../hooks/useAsyncData';
import type { HostHealth, NetworkEndpoint, Topology } from '../types/topology';

interface OverviewData {
  health: HostHealth;
  topology: Topology;
  endpoints: NetworkEndpoint[];
}

export function OverviewPage(): React.ReactNode {
  const navigate = useNavigate();
  const loadOverview = useCallback(
    async (): Promise<OverviewData> => {
      const [health, topology, endpoints] = await Promise.all([
        api.getHealth(),
        api.getTopology(),
        api.listEndpoints(),
      ]);
      if (!health) throw new Error('The collector did not return its health status.');
      return { health, topology, endpoints };
    },
    [],
  );
  const request = useAsyncData(loadOverview);
  const data = request.data;
  const processCount = data?.topology.nodes.length ?? 0;
  const rootCount = data?.topology.nodes.filter((process) => process.parentPid === null).length ?? 0;
  const tcpConnections = data?.endpoints.filter(
    (endpoint) => endpoint.protocol === 'TCP' && endpoint.state === 'ESTABLISHED',
  ).length ?? 0;
  const listeningEndpoints = data?.endpoints.filter((endpoint) => endpoint.state === 'LISTEN').length ?? 0;
  const firstEndpoint = data?.endpoints[0];
  const healthLabel = data?.health.status === 'healthy' ? 'Healthy' : 'Unhealthy';

  return (
    <main className="page-content overview-page">
      <HeroPanel
        eyebrow={`Live topology · ${data?.health.host ?? 'local host'}`}
        title="Host overview"
        description="Process and network relationships collected from this machine. Inspect the current host lineage or import a local snapshot."
        primaryAction="Inspect live topology"
        secondaryAction="Open snapshot library"
        onPrimaryAction={() => navigate('/explorer')}
        onSecondaryAction={() => navigate('/snapshots')}
      />

      {data && request.status === 'success' && processCount > 0 && (
        <section className="metric-grid" aria-label="Topology summary">
          <MetricCard label="Processes" value={processCount} supporting={`Across ${rootCount} root processes`} icon={<ServerRegular />} />
          <MetricCard label="Established TCP" value={tcpConnections} supporting="Current local connections" icon={<DataUsageRegular />} />
          <MetricCard label="Parent relationships" value={data.topology.edges.length} supporting="Resolved in the current scan" icon={<BranchRegular />} />
          <MetricCard label="Listening endpoints" value={listeningEndpoints} supporting="Discovered from local sockets" icon={<GlobeRegular />} />
        </section>
      )}

      <div className="overview-layout">
        <aside className="overview-sidebar">
          <Card className="host-card">
            <CardHeader
              header={<Subtitle1>Collector health</Subtitle1>}
              description={<span className="status-pill"><span className="status-pill__dot" />{healthLabel}</span>}
              image={<CheckmarkCircleRegular className="card-header-icon card-header-icon--success" />}
            />
            <div className="host-card__body">
              <strong>{data?.health.host ?? 'Local host'} · read only</strong>
              <Body1>No remote control or cloud sync. Collection is restricted to the local host.</Body1>
              <div className="host-facts"><span>Captured</span><strong>{data ? new Date(data.topology.capturedAt).toLocaleTimeString() : '—'}</strong></div>
              <div className="host-facts"><span>Process discovery</span><strong>{data?.health.services.processDiscovery ? 'Available' : 'Unavailable'}</strong></div>
              <div className="host-facts"><span>Network discovery</span><strong>{data?.health.services.networkDiscovery ? 'Available' : 'Unavailable'}</strong></div>
            </div>
          </Card>
          <MessageBar intent="success" className="privacy-message">
            <MessageBarBody>All process data stays on this device.</MessageBarBody>
          </MessageBar>
        </aside>

        <section className="overview-main">
          <header className="page-title-row">
            <div>
              <span className="eyebrow">System inventory</span>
              <h2>Host activity</h2>
              <p>Current process landscape and local socket endpoints.</p>
            </div>
            <Button appearance="subtle" icon={<ArrowRightRegular />} onClick={() => navigate('/explorer')}>
              Explore all processes
            </Button>
          </header>
          <AsyncState
            status={request.status}
            error={request.error}
            retry={request.retry}
            isEmpty={Boolean(data && processCount === 0)}
            emptyTitle="No processes discovered"
            emptyDescription="The collector returned an empty topology. Refresh the local scan to look for process relationships."
            emptyAction={<Button appearance="primary" onClick={() => navigate('/explorer')}>Open process explorer</Button>}
          >
            {data && (
              <div className="summary-grid">
                <Card className="summary-card">
                  <CardHeader
                    header={<Subtitle1>Current host</Subtitle1>}
                    description={<span className="status-pill"><span className="status-pill__dot" />{healthLabel}</span>}
                    image={<ServerRegular className="card-header-icon" />}
                  />
                  <strong className="summary-host">{data.health.host}</strong>
                  <p>{processCount} processes discovered in this scan.</p>
                  <p>Process discovery is {data.health.services.processDiscovery ? 'available' : 'unavailable'} for the local collector.</p>
                  <div className="summary-card__footer">
                    <span className="soft-badge">{rootCount} root processes</span>
                    <Button appearance="primary" size="small" onClick={() => navigate('/explorer')}>Inspect host</Button>
                  </div>
                </Card>
                <Card className="summary-card">
                  <CardHeader
                    header={<Subtitle1>Process lineage</Subtitle1>}
                    description={<span className="status-pill"><span className="status-pill__dot" />Live scan</span>}
                    image={<BranchRegular className="card-header-icon" />}
                  />
                  <strong className="summary-host">{data.topology.edges.length} parent relationships</strong>
                  <p>{rootCount} processes have no parent in the collected topology.</p>
                  <p>Parent and child details are available from the process explorer.</p>
                  <div className="summary-card__footer">
                    <span className="soft-badge">Read-only</span>
                    <Button appearance="primary" size="small" onClick={() => navigate('/explorer')}>View lineage</Button>
                  </div>
                </Card>
                <Card className="summary-card">
                  <CardHeader
                    header={<Subtitle1>Network endpoints</Subtitle1>}
                    description={<span className="status-pill"><span className="status-pill__dot" />Local sockets</span>}
                    image={<DataUsageRegular className="card-header-icon" />}
                  />
                  <strong className="summary-host">{data.endpoints.length} endpoints</strong>
                  <p>{firstEndpoint ? `${firstEndpoint.protocol} · ${firstEndpoint.localAddress}` : 'No endpoints discovered.'}</p>
                  <p>{tcpConnections} established TCP connections and {listeningEndpoints} listeners in this scan.</p>
                  <div className="summary-card__footer">
                    <span className="soft-badge">{data.health.services.networkDiscovery ? 'Discovery available' : 'Discovery unavailable'}</span>
                    <Button appearance="primary" size="small" onClick={() => navigate('/explorer')}>Explore endpoints</Button>
                  </div>
                </Card>
              </div>
            )}
          </AsyncState>
        </section>
      </div>
    </main>
  );
}
