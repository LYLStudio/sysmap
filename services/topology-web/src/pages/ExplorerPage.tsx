import {
  Body1,
  Button,
  Card,
  CardHeader,
  Input,
  MessageBar,
  MessageBarBody,
  Subtitle1,
  Tab,
  TabList,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from '@fluentui/react-components';
import {
  ArrowClockwiseRegular,
  ArrowDownloadRegular,
  DataUsageRegular,
  SearchRegular,
  ServerRegular,
} from '@fluentui/react-icons';
import { useCallback, useMemo, useState } from 'react';
import { api } from '../api';
import { AsyncState } from '../components/AsyncState';
import { SectionHeading } from '../components/SectionHeading';
import { TopologyGraph } from '../graph/TopologyGraph';
import { useAsyncData } from '../hooks/useAsyncData';
import type { NetworkEndpoint, ProcessRecord, Topology } from '../types/topology';

interface ExplorerData {
  topology: Topology;
  endpoints: NetworkEndpoint[];
}

type DataView = 'processes' | 'network' | 'details';

function downloadJson(fileName: string, value: unknown): void {
  const file = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function ExplorerPage(): React.ReactNode {
  const [selectedPid, setSelectedPid] = useState(1);
  const [search, setSearch] = useState('');
  const [dataView, setDataView] = useState<DataView>('processes');
  const [exportError, setExportError] = useState<string>();
  const loadExplorer = useCallback(
    async (): Promise<ExplorerData> => {
      const [currentTopology, currentEndpoints] = await Promise.all([api.getTopology(), api.listEndpoints()]);
      return { topology: currentTopology, endpoints: currentEndpoints };
    },
    [],
  );
  const request = useAsyncData(loadExplorer);
  const detailsLoader = useCallback(() => api.getProcess(selectedPid), [selectedPid]);
  const detailsRequest = useAsyncData(detailsLoader);
  const data = request.data;
  const selectedProcess = detailsRequest.data?.process;

  const filteredProcesses = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (data?.topology.nodes ?? []).filter((process) => (
      !query
      || process.name.toLowerCase().includes(query)
      || String(process.pid).includes(query)
      || process.command.toLowerCase().includes(query)
    ));
  }, [data, search]);

  async function exportCurrentTopology(): Promise<void> {
    if (!data) return;
    setExportError(undefined);
    try {
      const exported = await api.getTopologySnapshot();
      downloadJson(`${data.topology.host}-topology.json`, exported);
    } catch (cause: unknown) {
      setExportError(cause instanceof Error ? cause.message : 'The topology could not be exported.');
    }
  }

  return (
    <main className="page-content explorer-page">
      <header className="page-title-row explorer-title-row">
        <div>
          <span className="eyebrow">Topology / Host {data?.topology.host ?? 'local host'}</span>
          <h1>Process Explorer</h1>
          <p>Inspect process lineage and local network relationships.</p>
        </div>
        <div className="page-actions">
          <Button appearance="secondary" icon={<ArrowClockwiseRegular />} onClick={request.retry}>
            Refresh topology
          </Button>
          <Button appearance="primary" icon={<ArrowDownloadRegular />} onClick={() => void exportCurrentTopology()}>
            Export topology JSON
          </Button>
        </div>
      </header>

      {exportError && <MessageBar intent="error"><MessageBarBody>{exportError}</MessageBarBody></MessageBar>}
      <AsyncState
        status={request.status}
        error={request.error}
        retry={request.retry}
        isEmpty={Boolean(data && data.topology.nodes.length === 0)}
        emptyTitle="No process topology available"
        emptyDescription="There are no process relationships in this scan. Refresh the local collector to try again."
        emptyAction={<Button appearance="primary" icon={<ArrowClockwiseRegular />} onClick={request.retry}>Refresh local topology</Button>}
      >
        {data && (
          <>
            <section className="explorer-layout" aria-label="Topology and process details">
              <Card className="graph-card">
                <CardHeader
                  header={<Subtitle1>Process topology</Subtitle1>}
                  description={<Body1>{data.topology.host} · {data.topology.nodes.length} processes · captured just now</Body1>}
                  action={<span className="view-badge"><DataUsageRegular /> Interactive 3D</span>}
                />
                <TopologyGraph
                  processes={data.topology.nodes}
                  edges={data.topology.edges}
                  endpoints={data.endpoints}
                  selectedPid={selectedPid}
                  onSelect={setSelectedPid}
                />
                <div className="graph-legend">
                  <span><i className="legend-process" />Process</span>
                  <span><i className="legend-edge" />Parent relationship</span>
                  <span><i className="legend-network" />Network relationship</span>
                </div>
              </Card>

              <Card className="details-card">
                <CardHeader
                  header={<Subtitle1>Process details</Subtitle1>}
                  description={<Body1>Selected process · {selectedProcess?.name ?? `PID ${selectedPid}`}</Body1>}
                  action={selectedProcess && <span className="status-pill"><span className="status-pill__dot" />{selectedProcess.state}</span>}
                />
                {detailsRequest.status === 'loading' && (
                  <div className="detail-loading"><span className="skeleton-bar" /><span className="skeleton-bar" /><span className="skeleton-bar" /></div>
                )}
                {detailsRequest.status === 'error' && (
                  <MessageBar intent="error"><MessageBarBody>{detailsRequest.error?.message} <Button appearance="subtle" onClick={detailsRequest.retry}>Retry details</Button></MessageBarBody></MessageBar>
                )}
                {detailsRequest.status === 'success' && detailsRequest.data && (
                  <>
                    <dl className="details-list">
                      <div><dt>PID</dt><dd>{detailsRequest.data.process.pid}</dd></div>
                      <div><dt>Parent</dt><dd>{detailsRequest.data.parent?.name ?? '—'}</dd></div>
                      <div><dt>User</dt><dd>{detailsRequest.data.process.user}</dd></div>
                      <div><dt>Children</dt><dd>{detailsRequest.data.children.length} processes</dd></div>
                      <div><dt>Started</dt><dd>{detailsRequest.data.process.startedAt}</dd></div>
                    </dl>
                    <div className="command-block"><strong>Command</strong><code>{detailsRequest.data.process.command}</code></div>
                    <div className="endpoint-list">
                      <strong>Endpoints</strong>
                      {detailsRequest.data.endpoints.length === 0
                        ? <Body1>No endpoints associated with this process.</Body1>
                        : detailsRequest.data.endpoints.map((endpoint) => (
                          <div className="endpoint-row" key={endpoint.id}>
                            <span className="protocol-chip">{endpoint.protocol}</span>
                            <code>{endpoint.localAddress}</code>
                            <span>{endpoint.state}</span>
                          </div>
                        ))}
                    </div>
                  </>
                )}
                {detailsRequest.status === 'success' && detailsRequest.data === null && (
                  <Card className="inline-empty"><ServerRegular /><Body1>Select a process node to inspect its details.</Body1></Card>
                )}
              </Card>
            </section>

            <Card className="process-table-card">
              <div className="table-toolbar">
                <TabList
                  selectedValue={dataView}
                  onTabSelect={(_, event) => setDataView(event.value as DataView)}
                  aria-label="Explorer data views"
                >
                  <Tab value="processes" icon={<ServerRegular />}>Processes</Tab>
                  <Tab value="network" icon={<DataUsageRegular />}>Network</Tab>
                  <Tab value="details" icon={<DataUsageRegular />}>Details</Tab>
                </TabList>
                <Input
                  aria-label="Search processes"
                  contentBefore={<SearchRegular />}
                  placeholder="Search process or PID"
                  value={search}
                  onChange={(_, value) => setSearch(value.value)}
                />
              </div>
              {dataView === 'processes' && (
                <>
                  <SectionHeading
                    icon={<ServerRegular />}
                    title="Process list"
                    description={`${filteredProcesses.length} of ${data.topology.nodes.length} processes discovered`}
                  />
                  <Table aria-label="Process list" className="data-table">
                    <TableHeader><TableRow>
                      <TableHeaderCell>Process</TableHeaderCell>
                      <TableHeaderCell>PID</TableHeaderCell>
                      <TableHeaderCell>Parent</TableHeaderCell>
                      <TableHeaderCell>Network</TableHeaderCell>
                      <TableHeaderCell>State</TableHeaderCell>
                    </TableRow></TableHeader>
                    <TableBody>
                      {filteredProcesses.map((process) => (
                        <ProcessRow
                          key={process.pid}
                          process={process}
                          processes={data.topology.nodes}
                          endpoints={data.endpoints}
                          selected={selectedPid === process.pid}
                          onSelect={() => setSelectedPid(process.pid)}
                        />
                      ))}
                    </TableBody>
                  </Table>
                  {filteredProcesses.length === 0 && <p className="table-empty">No processes match “{search}”.</p>}
                </>
              )}
              {dataView === 'network' && (
                <>
                  <SectionHeading icon={<DataUsageRegular />} title="Network endpoints" description={`${data.endpoints.length} local endpoints`} />
                  <Table aria-label="Network endpoints" className="data-table">
                    <TableHeader><TableRow>
                      <TableHeaderCell>Process</TableHeaderCell><TableHeaderCell>Protocol</TableHeaderCell>
                      <TableHeaderCell>Local endpoint</TableHeaderCell><TableHeaderCell>Remote endpoint</TableHeaderCell><TableHeaderCell>State</TableHeaderCell>
                    </TableRow></TableHeader>
                    <TableBody>
                      {data.endpoints.map((endpoint) => (
                        <TableRow key={endpoint.id}>
                          <TableCell>{data.topology.nodes.find((process) => process.pid === endpoint.pid)?.name ?? `PID ${endpoint.pid}`}</TableCell>
                          <TableCell>{endpoint.protocol}</TableCell>
                          <TableCell><code>{endpoint.localAddress}</code></TableCell>
                          <TableCell><code>{endpoint.remoteAddress ?? '—'}</code></TableCell>
                          <TableCell><span className="soft-badge">{endpoint.state}</span></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </>
              )}
              {dataView === 'details' && (
                <Card className="view-placeholder">
                  <DataUsageRegular /><Subtitle1>Topology details</Subtitle1>
                  <Body1>Captured at {new Date(data.topology.capturedAt).toLocaleString()} · {data.topology.edges.length} process relationships · read-only collector.</Body1>
                </Card>
              )}
            </Card>
          </>
        )}
      </AsyncState>
    </main>
  );
}

function ProcessRow({
  process,
  processes,
  endpoints,
  selected,
  onSelect,
}: {
  process: ProcessRecord;
  processes: ProcessRecord[];
  endpoints: NetworkEndpoint[];
  selected: boolean;
  onSelect: () => void;
}): React.ReactNode {
  const parentName = processes.find((candidate) => candidate.pid === process.parentPid)?.name ?? '—';
  const endpoint = endpoints.find((candidate) => candidate.pid === process.pid);
  return (
    <TableRow className={selected ? 'process-row process-row--selected' : 'process-row'} onClick={onSelect}>
      <TableCell><Button appearance="subtle" size="small" onClick={onSelect}>{process.name}</Button></TableCell>
      <TableCell>{process.pid}</TableCell>
      <TableCell>{parentName}</TableCell>
      <TableCell>{endpoint?.localAddress ?? '—'}</TableCell>
      <TableCell><span className="status-pill status-pill--small"><span className="status-pill__dot" />{process.state}</span></TableCell>
    </TableRow>
  );
}
