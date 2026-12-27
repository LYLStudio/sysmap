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
} from '@fluentui/react-components';
import {
  ArrowClockwiseRegular,
  ArrowDownloadRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  DataUsageRegular,
  SearchRegular,
  ServerRegular,
} from '@fluentui/react-icons';
import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { parseFleetTopology } from '../api/client';
import { AsyncState } from '../components/AsyncState';
import { FleetTopologyPanel } from '../components/FleetTopologyPanel';
import { SectionHeading } from '../components/SectionHeading';
import { TopologyGraph } from '../graph/TopologyGraph';
import { useAsyncData } from '../hooks/useAsyncData';
import type { FleetTopology, NetworkEndpoint, Topology } from '../types/topology';
import { buildFleetExplorerData, filterFleetExplorerData, processIdentity } from '../utils/fleetExplorer';
import {
  buildProcessTree,
  filterNetworkEndpoints,
  filterProcessTree,
  groupNetworkEndpoints,
} from '../utils/explorerTree';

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
  const fleetFileInput = useRef<HTMLInputElement>(null);
  const [selectedProcessId, setSelectedProcessId] = useState('local:1');
  const [selectedHostId, setSelectedHostId] = useState('all');
  const [processSearch, setProcessSearch] = useState('');
  const [networkSearch, setNetworkSearch] = useState('');
  const deferredProcessSearch = useDeferredValue(processSearch);
  const deferredNetworkSearch = useDeferredValue(networkSearch);
  const [dataView, setDataView] = useState<DataView>('processes');
  const [expandedProcesses, setExpandedProcesses] = useState<Set<string>>(() => new Set(['local:1']));
  const [expandedNetworkProcesses, setExpandedNetworkProcesses] = useState<Set<string>>(() => new Set());
  const [expandedNetworkProtocols, setExpandedNetworkProtocols] = useState<Set<string>>(() => new Set());
  const [exportError, setExportError] = useState<string>();
  const [fleetImportError, setFleetImportError] = useState<string>();
  const [importedFleet, setImportedFleet] = useState<{
    name: string;
    topology: FleetTopology;
  }>();
  const loadExplorer = useCallback(
    async (): Promise<ExplorerData> => {
      const [currentTopology, currentEndpoints] = await Promise.all([api.getTopology(), api.listEndpoints()]);
      return { topology: currentTopology, endpoints: currentEndpoints };
    },
    [],
  );
  const loadFleet = useCallback(() => api.getFleetTopology(), []);
  const request = useAsyncData(loadExplorer);
  const fleetRequest = useAsyncData(loadFleet);
  const data = request.data;
  const displayedFleet = importedFleet?.topology ?? fleetRequest.data;
  const fleetData = useMemo(
    () => buildFleetExplorerData(
      displayedFleet,
      importedFleet ? undefined : data?.topology,
      importedFleet ? [] : data?.endpoints ?? [],
    ),
    [data, displayedFleet, importedFleet],
  );
  const allFleetData = fleetData;
  const visibleFleetData = useMemo(
    () => filterFleetExplorerData(fleetData, selectedHostId),
    [fleetData, selectedHostId],
  );
  const processTree = useMemo(
    () => buildProcessTree(visibleFleetData.processes),
    [visibleFleetData.processes],
  );
  const visibleProcessTree = useMemo(
    () => filterProcessTree(processTree, deferredProcessSearch),
    [deferredProcessSearch, processTree],
  );
  const filteredProcesses = useMemo(() => {
    const query = deferredProcessSearch.trim().toLowerCase();
    return visibleFleetData.processes.filter((process) => (
      !query
      || process.hostName?.toLowerCase().includes(query) === true
      || process.name.toLowerCase().includes(query)
      || String(process.pid).includes(query)
      || process.command.toLowerCase().includes(query)
    ));
  }, [deferredProcessSearch, visibleFleetData.processes]);
  const filteredEndpoints = useMemo(
    () => filterNetworkEndpoints(
      visibleFleetData.processes,
      visibleFleetData.endpoints,
      deferredNetworkSearch,
    ),
    [deferredNetworkSearch, visibleFleetData],
  );
  const networkGroups = useMemo(
    () => groupNetworkEndpoints(
      visibleFleetData.processes,
      visibleFleetData.endpoints,
      deferredNetworkSearch,
    ),
    [deferredNetworkSearch, visibleFleetData],
  );
  const endpointCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const endpoint of visibleFleetData.endpoints) {
      if (endpoint.pid !== null) {
        const key = processIdentity(endpoint.hostId, endpoint.pid);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  }, [visibleFleetData.endpoints]);
  const effectiveSelectedProcess = fleetData.processes.find(
    (process) => processIdentity(process.hostId, process.pid) === selectedProcessId,
  ) ?? filteredProcesses[0];
  const selectedPid = effectiveSelectedProcess?.pid ?? 1;
  const detailsLoader = useCallback(
    () => effectiveSelectedProcess?.hostId === 'local'
      ? api.getProcess(effectiveSelectedProcess.pid)
      : Promise.resolve(null),
    [effectiveSelectedProcess],
  );
  const detailsRequest = useAsyncData(detailsLoader);
  const selectedProcess = detailsRequest.data?.process ?? effectiveSelectedProcess;

  const graphProcesses = useMemo(() => {
    if (dataView === 'details') return allFleetData.processes;
    const focusIds = new Set(
      dataView === 'processes'
        ? filteredProcesses.map((process) => processIdentity(process.hostId, process.pid))
        : filteredEndpoints.flatMap((endpoint) => endpoint.pid === null
          ? []
          : [processIdentity(endpoint.hostId, endpoint.pid)]),
    );
    const visibleIds = new Set(focusIds);
    for (const edge of allFleetData.edges) {
      const sourceId = processIdentity(edge.sourceHostId, edge.sourcePid);
      const targetId = processIdentity(edge.targetHostId, edge.targetPid);
      if (edge.kind === 'network' && (focusIds.has(sourceId) || focusIds.has(targetId))) {
        visibleIds.add(sourceId);
        visibleIds.add(targetId);
      }
    }
    return allFleetData.processes.filter((process) => (
      visibleIds.has(processIdentity(process.hostId, process.pid))
    ));
  }, [allFleetData, dataView, filteredEndpoints, filteredProcesses]);
  const graphProcessIds = useMemo(
    () => new Set(graphProcesses.map((process) => processIdentity(process.hostId, process.pid))),
    [graphProcesses],
  );
  const graphEdges = useMemo(
    () => allFleetData.edges.filter(
      (edge) => graphProcessIds.has(processIdentity(edge.sourceHostId, edge.sourcePid))
        && graphProcessIds.has(processIdentity(edge.targetHostId, edge.targetPid)),
    ),
    [allFleetData.edges, graphProcessIds],
  );
  const graphCenterProcessId = useMemo(() => {
    if (dataView === 'processes' && filteredProcesses.length > 0) {
      return processIdentity(
        (filteredProcesses.find((process) => (
          processIdentity(process.hostId, process.pid) === selectedProcessId
        )) ?? filteredProcesses[0]).hostId,
        (filteredProcesses.find((process) => (
          processIdentity(process.hostId, process.pid) === selectedProcessId
        )) ?? filteredProcesses[0]).pid,
      );
    }
    if (dataView === 'network') {
      const endpoint = filteredEndpoints.find((item) => item.pid !== null);
      if (endpoint?.pid !== null && endpoint?.pid !== undefined) {
        return processIdentity(endpoint.hostId, endpoint.pid);
      }
    }
    return effectiveSelectedProcess
      ? processIdentity(effectiveSelectedProcess.hostId, effectiveSelectedProcess.pid)
      : 'local:1';
  }, [
    dataView,
    effectiveSelectedProcess,
    filteredEndpoints,
    filteredProcesses,
    selectedProcessId,
  ]);
  const graphEndpoints = useMemo(() => {
    const candidates = dataView === 'network'
      ? filteredEndpoints
      : allFleetData.endpoints.filter((endpoint) => (
        endpoint.pid !== null && (
          processIdentity(endpoint.hostId, endpoint.pid) === selectedProcessId
          || processIdentity(endpoint.hostId, endpoint.pid) === graphCenterProcessId
        )
      ));
    return candidates.filter(
      (endpoint) => endpoint.pid !== null
        && graphProcessIds.has(processIdentity(endpoint.hostId, endpoint.pid)),
    );
  }, [
    dataView,
    filteredEndpoints,
    graphCenterProcessId,
    graphProcessIds,
    selectedProcessId,
    allFleetData.endpoints,
  ]);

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

  async function importFleetFile(file: File | undefined): Promise<void> {
    if (!file) return;
    setFleetImportError(undefined);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      setImportedFleet({ name: file.name, topology: parseFleetTopology(parsed) });
    } catch (cause: unknown) {
      setFleetImportError(
        cause instanceof Error ? cause.message : 'The multi-host topology could not be imported.',
      );
    }
  }

  function refreshTopology(): void {
    setImportedFleet(undefined);
    setFleetImportError(undefined);
    request.retry();
    fleetRequest.retry();
  }

  return (
    <main className="page-content explorer-page">
      <header className="page-title-row explorer-title-row">
        <div>
          <span className="eyebrow">
            Topology / Host {displayedFleet?.hosts.find((host) => host.id === 'local')?.host
              ?? data?.topology.host
              ?? 'local host'}
          </span>
          <h1>Process Explorer</h1>
          <p>Explore process and network data aggregated from local and remote collectors.</p>
        </div>
        <div className="page-actions">
          <Button
            appearance="secondary"
            icon={<ArrowClockwiseRegular />}
            onClick={refreshTopology}
          >
            Refresh topology
          </Button>
          <Button
            appearance="secondary"
            icon={<ArrowDownloadRegular />}
            onClick={() => fleetFileInput.current?.click()}
          >
            Import multi-host JSON
          </Button>
          <a className="sample-topology-link" href="/examples/multi-host-topology.json" download>
            Download example
          </a>
          <Button appearance="primary" icon={<ArrowDownloadRegular />} onClick={() => void exportCurrentTopology()}>
            Export topology JSON
          </Button>
        </div>
      </header>

      <input
        ref={fleetFileInput}
        className="visually-hidden"
        type="file"
        accept="application/json,.json"
        aria-label="Import multi-host topology JSON"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void importFleetFile(file);
        }}
      />
      {exportError && <MessageBar intent="error"><MessageBarBody>{exportError}</MessageBarBody></MessageBar>}
      {fleetImportError && (
        <MessageBar intent="error"><MessageBarBody>{fleetImportError}</MessageBarBody></MessageBar>
      )}
      {importedFleet && (
        <MessageBar intent="info">
          <MessageBarBody>
            Showing imported multi-host topology: {importedFleet.name}. Select Refresh topology to return to live data.
          </MessageBarBody>
        </MessageBar>
      )}
      {fleetRequest.status === 'error' && (
        <MessageBar intent="warning">
          <MessageBarBody>Multi-host collection failed: {fleetRequest.error?.message}</MessageBarBody>
        </MessageBar>
      )}
      {!importedFleet && fleetRequest.status === 'loading' && (
        <p className="fleet-loading" role="status">Collecting configured host topologies…</p>
      )}
      {displayedFleet && <FleetTopologyPanel fleet={displayedFleet} />}
      <AsyncState
        status={fleetRequest.status}
        error={fleetRequest.error}
        retry={fleetRequest.retry}
        isEmpty={fleetData.processes.length === 0}
        emptyTitle="No process topology available"
        emptyDescription="No online collector returned process data. Check multi-host collection status and refresh."
        emptyAction={<Button appearance="primary" icon={<ArrowClockwiseRegular />} onClick={fleetRequest.retry}>Refresh collected topology</Button>}
      >
        {(displayedFleet || data) && (
          <>
            <section className="explorer-layout" aria-label="Topology and process details">
              <Card className="graph-card">
                <CardHeader
                  header={<Subtitle1>Process topology</Subtitle1>}
                  description={<Body1>
                    {selectedHostId === 'all' ? 'All online hosts' : displayedFleet?.hosts.find((host) => host.id === selectedHostId)?.name}
                    {' · '}{graphProcesses.length} processes · {graphEdges.length} relationships
                  </Body1>}
                  action={<span className="view-badge"><DataUsageRegular /> Interactive 3D</span>}
                />
                <TopologyGraph
                  processes={graphProcesses}
                  edges={graphEdges}
                  endpoints={graphEndpoints}
                  selectedProcessId={effectiveSelectedProcess
                    ? processIdentity(effectiveSelectedProcess.hostId, effectiveSelectedProcess.pid)
                    : selectedProcessId}
                  centerProcessId={graphCenterProcessId}
                  onSelect={setSelectedProcessId}
                />
                <div className="graph-legend">
                  <span><i className="legend-process" />Process (color by host)</span>
                  <span><i className="legend-edge" />Parent relationship</span>
                  <span><i className="legend-network" />Network / cross-host connection</span>
                </div>
              </Card>

              <Card className="details-card">
                <CardHeader
                  header={<Subtitle1>Process details</Subtitle1>}
                  description={<Body1>
                    {selectedProcess?.hostName ?? 'Selected process'} · {selectedProcess?.name ?? `PID ${selectedPid}`}
                  </Body1>}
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
                  effectiveSelectedProcess?.hostId === 'local'
                    ? <Card className="inline-empty"><ServerRegular /><Body1>Select a process node to inspect its details.</Body1></Card>
                    : effectiveSelectedProcess
                      ? (
                        <dl className="details-list">
                          <div><dt>Host</dt><dd>{effectiveSelectedProcess.hostName} [{effectiveSelectedProcess.hostId}]</dd></div>
                          <div><dt>PID</dt><dd>{effectiveSelectedProcess.pid}</dd></div>
                          <div><dt>Parent PID</dt><dd>{effectiveSelectedProcess.parentPid ?? '—'}</dd></div>
                          <div><dt>User</dt><dd>{effectiveSelectedProcess.user}</dd></div>
                          <div><dt>State</dt><dd>{effectiveSelectedProcess.state}</dd></div>
                          <div className="command-block"><dt>Command</dt><dd><code>{effectiveSelectedProcess.command}</code></dd></div>
                        </dl>
                      )
                      : <Card className="inline-empty"><ServerRegular /><Body1>Select a process node to inspect its details.</Body1></Card>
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
                <label className="explorer-host-filter">
                  <span>Show host</span>
                  <select
                    aria-label="Filter by host"
                    value={selectedHostId}
                    onChange={(event) => {
                      const hostId = event.currentTarget.value;
                      setSelectedHostId(hostId);
                      const firstProcess = hostId === 'all'
                        ? fleetData.processes[0]
                        : fleetData.processes.find((process) => process.hostId === hostId);
                      if (firstProcess) {
                        setSelectedProcessId(processIdentity(firstProcess.hostId, firstProcess.pid));
                      }
                    }}
                  >
                    <option value="all">All hosts</option>
                    {(displayedFleet?.hosts ?? []).map((host) => (
                      <option key={host.id} value={host.id} disabled={host.status !== 'online'}>
                        {host.name} [{host.id}]{host.status !== 'online' ? ' (offline)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {dataView === 'processes' && (
                  <Input
                    aria-label="Search processes"
                    contentBefore={<SearchRegular />}
                    placeholder="Search host, process, or PID"
                    value={processSearch}
                    onChange={(_, value) => setProcessSearch(value.value)}
                  />
                )}
                {dataView === 'network' && (
                  <Input
                    aria-label="Search network endpoints"
                    contentBefore={<SearchRegular />}
                    placeholder="Filter by host, IP, or port"
                    value={networkSearch}
                    onChange={(_, value) => setNetworkSearch(value.value)}
                  />
                )}
              </div>
              {dataView === 'processes' && (
                <>
                  <SectionHeading
                    icon={<ServerRegular />}
                    title="Process list"
                    description={deferredProcessSearch.trim()
                      ? `${filteredProcesses.length} matches across selected hosts`
                      : `${visibleFleetData.processes.length} processes across selected hosts`}
                  />
                  <div className="explorer-tree" role="tree" aria-label="Process hierarchy">
                    {visibleProcessTree.map((node) => (
                      <ProcessTreeItems
                        key={processIdentity(node.process.hostId, node.process.pid)}
                        nodes={[node]}
                        level={1}
                        selectedProcessId={effectiveSelectedProcess
                          ? processIdentity(effectiveSelectedProcess.hostId, effectiveSelectedProcess.pid)
                          : ''}
                        expandedPids={expandedProcesses}
                        searching={deferredProcessSearch.trim().length > 0}
                        endpointCounts={endpointCounts}
                        onToggle={(id) => setExpandedProcesses((current) => toggleSetValue(current, id))}
                        onSelect={setSelectedProcessId}
                      />
                    ))}
                  </div>
                  {filteredProcesses.length === 0 && <p className="table-empty">No processes match “{deferredProcessSearch}”.</p>}
                </>
              )}
              {dataView === 'network' && (
                <>
                  <SectionHeading
                    icon={<DataUsageRegular />}
                    title="Network endpoints"
                    description={`${filteredEndpoints.length} endpoints across ${networkGroups.length} process groups`}
                  />
                  <div className="explorer-tree network-tree" role="tree" aria-label="Network endpoints grouped by process and protocol">
                    {networkGroups.map((group) => (
                      <NetworkTreeItems
                        key={`${group.hostId ?? 'local'}:${group.pid ?? 'unowned'}`}
                        group={group}
                        autoExpandSearch={deferredNetworkSearch.trim().length > 0 && filteredEndpoints.length <= 80}
                        expandedProcesses={expandedNetworkProcesses}
                        expandedProtocols={expandedNetworkProtocols}
                        onToggleProcess={(key) => setExpandedNetworkProcesses((current) => toggleSetValue(current, key))}
                        onToggleProtocol={(key) => setExpandedNetworkProtocols((current) => toggleSetValue(current, key))}
                        onSelect={(hostId, pid) => {
                          if (pid !== null) setSelectedProcessId(processIdentity(hostId, pid));
                        }}
                      />
                    ))}
                  </div>
                  {filteredEndpoints.length === 0 && <p className="table-empty">No endpoints match “{deferredNetworkSearch}”.</p>}
                </>
              )}
              {dataView === 'details' && (
                <Card className="view-placeholder">
                  <DataUsageRegular /><Subtitle1>Topology details</Subtitle1>
                  <Body1>{visibleFleetData.processes.length} processes · {visibleFleetData.edges.length} local and cross-host relationships · read-only collectors.</Body1>
                </Card>
              )}
            </Card>
          </>
        )}
      </AsyncState>
    </main>
  );
}

function toggleSetValue<T>(current: Set<T>, value: T): Set<T> {
  const next = new Set(current);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function ProcessTreeItems({
  nodes,
  level,
  selectedProcessId,
  expandedPids,
  searching,
  endpointCounts,
  onToggle,
  onSelect,
}: {
  nodes: ReturnType<typeof buildProcessTree>;
  level: number;
  selectedProcessId: string;
  expandedPids: Set<string>;
  searching: boolean;
  endpointCounts: Map<string, number>;
  onToggle: (processId: string) => void;
  onSelect: (processId: string) => void;
}): React.ReactNode {
  return (
    <>
      {nodes.map((node) => {
        const { process, children } = node;
        const processId = processIdentity(process.hostId, process.pid);
        const isExpanded = children.length > 0 && (searching || expandedPids.has(processId));
        return (
          <div
            key={processId}
            className="tree-node"
            role="treeitem"
            aria-level={level}
            aria-expanded={children.length > 0 ? isExpanded : undefined}
            aria-selected={selectedProcessId === processId}
          >
            <div className={`tree-row${selectedProcessId === processId ? ' tree-row--selected' : ''}${node.matchesSearch && searching ? ' tree-row--match' : ''}`}>
              <span className="tree-indent" style={{ '--tree-level': level } as React.CSSProperties} />
              {children.length > 0
                ? (
                  <button
                    type="button"
                    className="tree-toggle"
                    aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${process.name}`}
                    onClick={() => onToggle(processId)}
                  >
                    {isExpanded ? <ChevronDownRegular /> : <ChevronRightRegular />}
                  </button>
                )
                : <span className="tree-toggle-spacer" />}
              <button type="button" className="tree-process" onClick={() => onSelect(processId)}>
                <strong>{process.name}</strong>
                <span>{process.hostName ?? 'Local'} [{process.hostId ?? 'local'}] · PID {process.pid} · {process.user}</span>
              </button>
              <span className="tree-summary">
                {endpointCounts.get(processId) ?? 0} sockets
                {node.matchingProcessCount > 1 && (
                  <> · {node.matchingProcessCount} {searching ? 'matches' : 'processes'}</>
                )}
              </span>
              <span className="soft-badge">{process.state}</span>
            </div>
            {isExpanded && children.length > 0 && (
              <div role="group" className="tree-children">
                <ProcessTreeItems
                  nodes={children}
                  level={level + 1}
                  selectedProcessId={selectedProcessId}
                  expandedPids={expandedPids}
                  searching={searching}
                  endpointCounts={endpointCounts}
                  onToggle={onToggle}
                  onSelect={onSelect}
                />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

function NetworkTreeItems({
  group,
  autoExpandSearch,
  expandedProcesses,
  expandedProtocols,
  onToggleProcess,
  onToggleProtocol,
  onSelect,
}: {
  group: ReturnType<typeof groupNetworkEndpoints>[number];
  autoExpandSearch: boolean;
  expandedProcesses: Set<string>;
  expandedProtocols: Set<string>;
  onToggleProcess: (key: string) => void;
  onToggleProtocol: (key: string) => void;
  onSelect: (hostId: string | undefined, pid: number | null) => void;
}): React.ReactNode {
  const processKey = `${group.hostId ?? 'local'}:${group.pid === null ? 'unowned' : group.pid}`;
  const processExpanded = autoExpandSearch || expandedProcesses.has(processKey);
  const processName = group.process?.name ?? (group.pid === null ? 'Unattributed' : `PID ${group.pid}`);

  return (
    <div className="tree-node" role="treeitem" aria-level={1} aria-expanded={processExpanded}>
      <div className="tree-row network-tree-row">
        <button
          type="button"
          className="tree-toggle"
          aria-label={`${processExpanded ? 'Collapse' : 'Expand'} ${processName}`}
          onClick={() => onToggleProcess(processKey)}
        >
          {processExpanded ? <ChevronDownRegular /> : <ChevronRightRegular />}
        </button>
        <button type="button" className="tree-process" onClick={() => onSelect(group.hostId, group.pid)}>
          <strong>{processName}</strong>
          <span>{group.hostName ?? 'Local'} [{group.hostId ?? 'local'}] · {group.pid === null ? 'No owning PID' : `PID ${group.pid}`}</span>
        </button>
        <span className="tree-summary">{group.endpointCount} endpoints</span>
      </div>
      {processExpanded && (
        <div role="group" className="tree-children">
          {group.protocols.map((protocolGroup) => {
            const protocolKey = `${processKey}:${protocolGroup.protocol}`;
            const protocolExpanded = autoExpandSearch || expandedProtocols.has(protocolKey);
            return (
              <div
                key={protocolGroup.protocol}
                className="tree-node"
                role="treeitem"
                aria-level={2}
                aria-expanded={protocolExpanded}
              >
                <div className="tree-row network-tree-row">
                  <span className="tree-indent" style={{ '--tree-level': 2 } as React.CSSProperties} />
                  <button
                    type="button"
                    className="tree-toggle"
                    aria-label={`${protocolExpanded ? 'Collapse' : 'Expand'} ${protocolGroup.protocol}`}
                    onClick={() => onToggleProtocol(protocolKey)}
                  >
                    {protocolExpanded ? <ChevronDownRegular /> : <ChevronRightRegular />}
                  </button>
                  <strong className="network-protocol">{protocolGroup.protocol}</strong>
                  <span className="tree-summary">{protocolGroup.endpoints.length} endpoints</span>
                </div>
                {protocolExpanded && (
                  <div role="group" className="tree-children">
                    {protocolGroup.endpoints.map((endpoint) => (
                      <div className="network-endpoint-row" key={endpoint.id} role="treeitem" aria-level={3}>
                        <span className="tree-indent" style={{ '--tree-level': 3 } as React.CSSProperties} />
                        <span className="network-endpoint-address">
                          <code>{endpoint.localAddress}</code>
                          {endpoint.remoteAddress && <span>→ <code>{endpoint.remoteAddress}</code></span>}
                        </span>
                        <span className="soft-badge">{endpoint.state}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
