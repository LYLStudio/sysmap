import {
  Body1,
  Button,
  Card,
  Checkbox,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Subtitle1,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from '@fluentui/react-components';
import {
  ArrowDownloadRegular,
  ArrowUploadRegular,
  BoxRegular,
  CheckmarkCircleRegular,
  DocumentRegular,
  ErrorCircleRegular,
} from '@fluentui/react-icons';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { isTopologySnapshot } from '../api/snapshotValidation';
import { AsyncState } from '../components/AsyncState';
import { HeroPanel } from '../components/HeroPanel';
import { useAsyncData } from '../hooks/useAsyncData';
import type { SnapshotRecord } from '../types/topology';

function downloadJson(fileName: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function formatCapturedAt(value: string): string {
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function SnapshotsPage(): React.ReactNode {
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [importError, setImportError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [importing, setImporting] = useState(false);
  const loadSnapshots = useCallback(() => api.listSnapshots(), []);
  const request = useAsyncData(loadSnapshots);
  const records = request.data ?? [];
  const selectedRecords = useMemo(
    () => records.filter((record) => selectedIds.has(record.id)),
    [records, selectedIds],
  );

  async function importFile(file: File | undefined): Promise<void> {
    if (!file) return;
    setImportError(undefined);
    setNotice(undefined);
    setImporting(true);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isTopologySnapshot(parsed)) {
        throw new Error('The selected file is not a supported SysMap topology snapshot.');
      }
      const imported = await api.importSnapshot(parsed, file.name);
      setSelectedIds(new Set([imported.id]));
      setNotice(`${imported.fileName} was validated and added to the local snapshot library.`);
      request.retry();
    } catch (cause: unknown) {
      setImportError(cause instanceof Error ? cause.message : 'The snapshot could not be imported.');
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function exportSelected(record: SnapshotRecord): Promise<void> {
    setImportError(undefined);
    setNotice(undefined);
    try {
      const snapshot = await api.exportSnapshot(record.id);
      downloadJson(record.fileName, snapshot);
      setNotice(`${record.fileName} was exported as JSON.`);
    } catch (cause: unknown) {
      setImportError(cause instanceof Error ? cause.message : 'This snapshot could not be exported.');
    }
  }

  function toggleSelection(id: string, checked: boolean): void {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const validSelected = selectedRecords.filter((record) => record.status === 'valid');
  const comparison = validSelected.length >= 2
    ? `${validSelected[0].processCount} vs ${validSelected[1].processCount} processes · ${Math.abs(validSelected[0].processCount - validSelected[1].processCount)} process difference`
    : undefined;

  return (
    <main className="page-content snapshots-page">
      <HeroPanel
        eyebrow="Local snapshot library"
        title="Snapshots"
        description="Import, export, and compare local process snapshots. Your topology files remain on this device."
        primaryAction={importing ? 'Importing snapshot…' : 'Import snapshot JSON'}
        secondaryAction="Explore live topology"
        onPrimaryAction={() => fileInput.current?.click()}
        onSecondaryAction={() => navigate('/explorer')}
      />
      <input
        ref={fileInput}
        className="visually-hidden"
        type="file"
        accept="application/json,.json"
        aria-label="Import a SysMap snapshot JSON file"
        onChange={(event) => void importFile(event.currentTarget.files?.[0])}
      />

      <div className="snapshot-actions">
        <span className="snapshot-action-note"><DocumentRegular />Local JSON files · no sync or remote storage</span>
        <div>
          <Button appearance="primary" icon={<ArrowUploadRegular />} onClick={() => fileInput.current?.click()} disabled={importing}>
            Import snapshot JSON
          </Button>
          <Button
            appearance="secondary"
            icon={<ArrowDownloadRegular />}
            disabled={selectedRecords.length !== 1}
            onClick={() => selectedRecords[0] && void exportSelected(selectedRecords[0])}
          >
            Export selected JSON
          </Button>
        </div>
      </div>

      {importError && (
        <MessageBar intent="error">
          <MessageBarBody><MessageBarTitle>Snapshot operation failed</MessageBarTitle>{importError}</MessageBarBody>
        </MessageBar>
      )}
      {notice && <MessageBar intent="success"><MessageBarBody>{notice}</MessageBarBody></MessageBar>}

      <AsyncState
        status={request.status}
        error={request.error}
        retry={request.retry}
        isEmpty={request.status === 'success' && records.length === 0}
        emptyTitle="Your snapshot library is empty"
        emptyDescription="Import a local SysMap JSON file to add it to this collector's in-memory snapshot library."
        emptyAction={<Button appearance="primary" icon={<ArrowUploadRegular />} onClick={() => fileInput.current?.click()}>Import a topology snapshot</Button>}
      >
        {request.status === 'success' && records.length > 0 && (
          <>
            <Card className="snapshot-table-card">
              <div className="table-section-heading">
                <div><Subtitle1>Local snapshots</Subtitle1><Body1>{records.length} files available</Body1></div>
                <span className="soft-badge">Stored on this device</span>
              </div>
              <Table aria-label="Local topology snapshots" className="data-table snapshot-table">
                <TableHeader><TableRow>
                  <TableHeaderCell>Select</TableHeaderCell>
                  <TableHeaderCell>File</TableHeaderCell>
                  <TableHeaderCell>Host</TableHeaderCell>
                  <TableHeaderCell>Captured</TableHeaderCell>
                  <TableHeaderCell>Processes</TableHeaderCell>
                  <TableHeaderCell>State</TableHeaderCell>
                  <TableHeaderCell>Actions</TableHeaderCell>
                </TableRow></TableHeader>
                <TableBody>
                  {records.map((record) => (
                    <TableRow key={record.id}>
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${record.fileName}`}
                          checked={selectedIds.has(record.id)}
                          onChange={(_, data) => toggleSelection(record.id, data.checked === true)}
                        />
                      </TableCell>
                      <TableCell><strong>{record.fileName}</strong></TableCell>
                      <TableCell>{record.host}</TableCell>
                      <TableCell><time dateTime={record.capturedAt}>{formatCapturedAt(record.capturedAt)}</time></TableCell>
                      <TableCell>{record.processCount}</TableCell>
                      <TableCell>
                        {record.status === 'valid'
                          ? <span className="valid-badge"><CheckmarkCircleRegular />Valid</span>
                          : <span className="invalid-badge"><ErrorCircleRegular />Error</span>}
                      </TableCell>
                      <TableCell>
                        <Button
                          appearance="subtle"
                          size="small"
                          icon={<ArrowDownloadRegular />}
                          aria-label={`Export ${record.fileName}`}
                          disabled={record.status !== 'valid'}
                          onClick={() => void exportSelected(record)}
                        >
                          Export
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>

            {comparison && (
              <MessageBar intent="info"><MessageBarBody><MessageBarTitle>Snapshot comparison</MessageBarTitle>{comparison}</MessageBarBody></MessageBar>
            )}

            <Card className="snapshot-empty-card">
              {selectedRecords.length === 0 ? (
                <>
                  <BoxRegular className="snapshot-empty-card__icon" />
                  <Subtitle1>No snapshots selected</Subtitle1>
                  <Body1>Choose one snapshot to export its topology, or select two valid snapshots to compare their process counts.</Body1>
                  <Button
                    appearance="primary"
                    icon={<BoxRegular />}
                    onClick={() => {
                      const firstValid = records.find((record) => record.status === 'valid');
                      if (firstValid) setSelectedIds(new Set([firstValid.id]));
                    }}
                  >
                    Select the baseline snapshot
                  </Button>
                </>
              ) : (
                <>
                  <CheckmarkCircleRegular className="snapshot-empty-card__icon snapshot-empty-card__icon--selected" />
                  <Subtitle1>{selectedRecords.length} snapshot{selectedRecords.length === 1 ? '' : 's'} selected</Subtitle1>
                  <Body1>{selectedRecords.map((record) => record.fileName).join(' · ')}</Body1>
                  {selectedRecords.length === 1 && (
                    <Button appearance="primary" icon={<ArrowDownloadRegular />} disabled={selectedRecords[0].status !== 'valid'} onClick={() => void exportSelected(selectedRecords[0])}>
                      Export selected snapshot
                    </Button>
                  )}
                </>
              )}
            </Card>
          </>
        )}
      </AsyncState>
    </main>
  );
}
