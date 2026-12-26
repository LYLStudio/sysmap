import {
  Body1,
  Button,
  Card,
  Checkbox,
  Input,
  MessageBar,
  MessageBarBody,
  Subtitle1,
} from '@fluentui/react-components';
import {
  ArrowClockwiseRegular,
  ArrowUploadRegular,
  CheckmarkCircleRegular,
  PlayRegular,
  SaveRegular,
  StopRegular,
} from '@fluentui/react-icons';
import { useCallback, useRef, useState } from 'react';
import { api } from '../api';
import { useAsyncData } from '../hooks/useAsyncData';
import type {
  RemoteDeploymentResult,
  RemoteDeploymentSettings,
} from '../types/topology';

const emptySettings: RemoteDeploymentSettings = {
  id: '',
  name: '',
  sshHost: '',
  sshPort: 22,
  sshUser: '',
  bindHost: '0.0.0.0',
  serviceHost: '',
  servicePort: 8443,
  installDir: '',
  tlsEnabled: true,
  tlsCertPath: null,
  tlsKeyPath: null,
  caFile: null,
  bearerEnabled: true,
  allowInsecureRemote: false,
};

export function DeploymentsPage(): React.ReactNode {
  const archiveInput = useRef<HTMLInputElement>(null);
  const loadDeployments = useCallback(() => api.listRemoteDeployments(), []);
  const request = useAsyncData(loadDeployments);
  const [settings, setSettings] = useState<RemoteDeploymentSettings>(emptySettings);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [archive, setArchive] = useState<File>();
  const [results, setResults] = useState<Record<string, RemoteDeploymentResult>>({});
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const insecureOptions = !settings.tlsEnabled || !settings.bearerEnabled;

  function updateField<K extends keyof RemoteDeploymentSettings>(
    field: K,
    value: RemoteDeploymentSettings[K],
  ): void {
    setSettings((current) => {
      const next = { ...current, [field]: value };
      if (field === 'tlsEnabled' && value === false) {
        next.tlsCertPath = null;
        next.tlsKeyPath = null;
        next.caFile = null;
      }
      if (next.tlsEnabled && next.bearerEnabled) next.allowInsecureRemote = false;
      return next;
    });
  }

  function editProfile(profile: RemoteDeploymentSettings): void {
    setSettings(profile);
    setEditingId(profile.id);
    setError(undefined);
    setNotice(undefined);
  }

  function newProfile(): void {
    setSettings(emptySettings);
    setEditingId(null);
    setError(undefined);
    setNotice(undefined);
  }

  async function saveSettings(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy('save');
    setError(undefined);
    setNotice(undefined);
    try {
      const saved = await api.saveRemoteDeployment({
        ...settings,
        id: settings.id.trim(),
        name: settings.name.trim(),
        sshHost: settings.sshHost.trim(),
        sshUser: settings.sshUser.trim(),
        serviceHost: settings.serviceHost.trim(),
        installDir: settings.installDir.trim(),
      });
      setSettings(saved);
      setEditingId(saved.id);
      setNotice(`Settings for ${saved.name} were saved on this control host.`);
      request.retry();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Deployment settings could not be saved.');
    } finally {
      setBusy(undefined);
    }
  }

  async function runAction(
    hostId: string,
    action: 'status' | 'start' | 'stop',
  ): Promise<void> {
    setBusy(`${action}:${hostId}`);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = action === 'status'
        ? await api.getRemoteDeploymentStatus(hostId)
        : action === 'start'
          ? await api.startRemoteDeployment(hostId)
          : await api.stopRemoteDeployment(hostId);
      setResults((current) => ({ ...current, [hostId]: result }));
      setNotice(result.message);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : `Remote ${action} failed.`);
    } finally {
      setBusy(undefined);
    }
  }

  async function deploy(hostId: string): Promise<void> {
    if (!archive) {
      setError('Choose the matching Linux portable .tar.gz bundle before deploying.');
      return;
    }
    setBusy(`deploy:${hostId}`);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.deployRemoteHost(hostId, archive);
      setResults((current) => ({ ...current, [hostId]: result }));
      setNotice(result.message);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Remote deployment failed.');
    } finally {
      setBusy(undefined);
    }
  }

  const deployments = request.data ?? [];

  return (
    <main className="page-content deployments-page">
      <header className="page-title-row">
        <div>
          <span className="eyebrow">Operations / Remote hosts</span>
          <h1>Remote deployment</h1>
          <p>Configure a Linux host, upload its portable bundle over SCP, and manage the collector over SSH.</p>
        </div>
        <Button
          appearance="secondary"
          icon={<ArrowClockwiseRegular />}
          onClick={request.retry}
        >
          Refresh hosts
        </Button>
      </header>

      <MessageBar intent="info">
        <MessageBarBody>
          The control host needs OpenSSH client tools and a pre-approved SSH host key.
          SSH uses non-interactive public-key authentication; no SSH password is stored.
          TLS certificates and keys must already exist at the configured paths on the remote host.
        </MessageBarBody>
      </MessageBar>
      {error && <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
      {notice && <MessageBar intent="success"><MessageBarBody>{notice}</MessageBarBody></MessageBar>}

      <div className="deployment-layout">
        <Card className="deployment-editor">
          <div className="deployment-section-heading">
            <div>
              <Subtitle1>{editingId ? `Edit ${settings.name || editingId}` : 'Add remote host'}</Subtitle1>
              <Body1>Settings are stored locally with restrictive file permissions.</Body1>
            </div>
            {editingId && <Button appearance="subtle" onClick={newProfile}>New host</Button>}
          </div>

          <form className="deployment-form" onSubmit={(event) => void saveSettings(event)}>
            <div className="deployment-form-grid">
              <label>
                <span>Host ID</span>
                <Input
                  aria-label="Host ID"
                  required
                  pattern="[A-Za-z0-9_.-]+"
                  value={settings.id}
                  readOnly={editingId !== null}
                  placeholder="edge-01"
                  onChange={(_, data) => updateField('id', data.value)}
                />
              </label>
              <label>
                <span>Display name</span>
                <Input
                  aria-label="Display name"
                  required
                  value={settings.name}
                  placeholder="Edge host 01"
                  onChange={(_, data) => updateField('name', data.value)}
                />
              </label>
              <label>
                <span>SSH host</span>
                <Input
                  aria-label="SSH host"
                  required
                  value={settings.sshHost}
                  placeholder="10.0.0.22"
                  onChange={(_, data) => {
                    updateField('sshHost', data.value);
                    if (!settings.serviceHost) updateField('serviceHost', data.value);
                  }}
                />
              </label>
              <label>
                <span>SSH user</span>
                <Input
                  aria-label="SSH user"
                  required
                  value={settings.sshUser}
                  placeholder="operator"
                  onChange={(_, data) => updateField('sshUser', data.value)}
                />
              </label>
              <label>
                <span>SSH port</span>
                <Input
                  aria-label="SSH port"
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={String(settings.sshPort)}
                  onChange={(_, data) => updateField('sshPort', Number(data.value))}
                />
              </label>
              <label>
                <span>Remote bind address</span>
                <Input
                  aria-label="Remote bind address"
                  required
                  value={settings.bindHost}
                  placeholder="0.0.0.0"
                  onChange={(_, data) => updateField('bindHost', data.value)}
                />
              </label>
              <label>
                <span>Peer URL host</span>
                <Input
                  aria-label="Peer URL host"
                  required
                  value={settings.serviceHost}
                  placeholder="10.0.0.22"
                  onChange={(_, data) => updateField('serviceHost', data.value)}
                />
              </label>
              <label>
                <span>Peer service port</span>
                <Input
                  aria-label="Peer service port"
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={String(settings.servicePort)}
                  onChange={(_, data) => updateField('servicePort', Number(data.value))}
                />
              </label>
              <label className="deployment-form-grid__wide">
                <span>Remote install directory</span>
                <Input
                  aria-label="Remote install directory"
                  required
                  value={settings.installDir}
                  placeholder="/home/operator/sysmap"
                  onChange={(_, data) => updateField('installDir', data.value)}
                />
              </label>
            </div>

            <div className="deployment-security">
              <Subtitle1>Remote API security</Subtitle1>
              <Checkbox
                checked={settings.tlsEnabled}
                label="Use TLS"
                onChange={(_, data) => updateField('tlsEnabled', data.checked === true)}
              />
              {settings.tlsEnabled && (
                <div className="deployment-form-grid">
                  <label>
                    <span>Remote TLS certificate path</span>
                    <Input
                      aria-label="Remote TLS certificate path"
                      required
                      value={settings.tlsCertPath ?? ''}
                      placeholder="/home/operator/certs/collector.crt"
                      onChange={(_, data) => updateField('tlsCertPath', data.value || null)}
                    />
                  </label>
                  <label>
                    <span>Remote TLS private key path</span>
                    <Input
                      aria-label="Remote TLS private key path"
                      required
                      value={settings.tlsKeyPath ?? ''}
                      placeholder="/home/operator/certs/collector.key"
                      onChange={(_, data) => updateField('tlsKeyPath', data.value || null)}
                    />
                  </label>
                  <label className="deployment-form-grid__wide">
                    <span>Control-host CA bundle path (optional)</span>
                    <Input
                      aria-label="Control-host CA bundle path"
                      value={settings.caFile ?? ''}
                      placeholder="/etc/ssl/certs/internal-ca.pem"
                      onChange={(_, data) => updateField('caFile', data.value || null)}
                    />
                  </label>
                </div>
              )}
              <Checkbox
                checked={settings.bearerEnabled}
                label="Enable generated Bearer token authentication"
                onChange={(_, data) => updateField('bearerEnabled', data.checked === true)}
              />
              {settings.bearerEnabled && (
                <p className="deployment-security__note">
                  A random token is generated and stored only in the protected local host configuration.
                  It is not displayed or sent to the browser.
                </p>
              )}
              {insecureOptions && (
                <div className="deployment-warning">
                  <strong>Reduced protection</strong>
                  <p>
                    {settings.tlsEnabled
                      ? 'TLS is enabled, but remote topology access will not require a token.'
                      : settings.bearerEnabled
                        ? 'Bearer credentials and process data will travel over unencrypted HTTP.'
                        : 'The remote read-only topology endpoint will be unencrypted and unauthenticated.'}
                  </p>
                  <Checkbox
                    checked={settings.allowInsecureRemote}
                    label="I understand and accept this remote exposure"
                    onChange={(_, data) => updateField('allowInsecureRemote', data.checked === true)}
                  />
                </div>
              )}
            </div>

            <div className="deployment-form__actions">
              <Button
                type="submit"
                appearance="primary"
                icon={<SaveRegular />}
                disabled={busy !== undefined}
              >
                Save host settings
              </Button>
              <span>Saving enables fleet collection; deploy the matching bundle before starting the peer.</span>
            </div>
          </form>
        </Card>

        <section className="deployment-host-list" aria-label="Managed remote hosts">
          <div className="deployment-section-heading">
            <div>
              <Subtitle1>Managed hosts</Subtitle1>
              <Body1>{deployments.length} configured remote hosts</Body1>
            </div>
          </div>
          {request.status === 'loading' && <p role="status">Loading deployment profiles…</p>}
          {request.status === 'error' && (
            <MessageBar intent="error"><MessageBarBody>{request.error?.message}</MessageBarBody></MessageBar>
          )}
          {request.status === 'success' && deployments.length === 0 && (
            <Card className="deployment-empty">
              <Body1>No remote deployment profiles yet. Add a host to configure its SSH and API settings.</Body1>
            </Card>
          )}
          {deployments.map((host) => {
            const result = results[host.id];
            return (
              <Card className="deployment-host-card" key={host.id}>
                <div className="deployment-host-card__heading">
                  <div>
                    <strong>{host.name}</strong>
                    <span>{host.sshUser}@{host.sshHost}:{host.sshPort}</span>
                  </div>
                  <span className={`deployment-state deployment-state--${result?.state ?? 'unknown'}`}>
                    {result?.state ?? 'Not checked'}
                  </span>
                </div>
                <div className="deployment-host-card__settings">
                  <span>{host.tlsEnabled ? 'TLS on' : 'TLS off'}</span>
                  <span>{host.bearerEnabled ? 'Bearer on' : 'Bearer off'}</span>
                  <code>{host.installDir}</code>
                </div>
                {result?.message && <p className="deployment-host-card__message">{result.message}</p>}
                <div className="deployment-host-card__actions">
                  <Button appearance="subtle" onClick={() => editProfile(host)}>Edit</Button>
                  <Button
                    appearance="subtle"
                    icon={<CheckmarkCircleRegular />}
                    disabled={busy !== undefined}
                    onClick={() => void runAction(host.id, 'status')}
                  >
                    Check status
                  </Button>
                  <Button
                    appearance="subtle"
                    icon={<ArrowUploadRegular />}
                    disabled={busy !== undefined || !archive}
                    onClick={() => void deploy(host.id)}
                  >
                    {busy === `deploy:${host.id}` ? 'Deploying…' : 'Deploy bundle'}
                  </Button>
                  <Button
                    appearance="subtle"
                    icon={<PlayRegular />}
                    disabled={busy !== undefined}
                    onClick={() => void runAction(host.id, 'start')}
                  >
                    Start
                  </Button>
                  <Button
                    appearance="subtle"
                    icon={<StopRegular />}
                    disabled={busy !== undefined}
                    onClick={() => void runAction(host.id, 'stop')}
                  >
                    Stop
                  </Button>
                </div>
              </Card>
            );
          })}
        </section>
      </div>

      <Card className="deployment-package">
        <div>
          <Subtitle1>Portable package</Subtitle1>
          <Body1>Select a Linux .tar.gz matching the remote host architecture.</Body1>
        </div>
        <input
          ref={archiveInput}
          className="deployment-file-input"
          type="file"
          accept=".tar.gz,application/gzip,application/x-gzip"
          aria-label="Portable bundle file"
          onChange={(event) => setArchive(event.currentTarget.files?.[0])}
        />
        <div className="deployment-package__footer">
          <Button
            appearance="secondary"
            icon={<ArrowUploadRegular />}
            onClick={() => archiveInput.current?.click()}
          >
            Choose portable bundle
          </Button>
          <span>{archive ? `${archive.name} · ${(archive.size / (1024 * 1024)).toFixed(1)} MB` : 'No package selected'}</span>
        </div>
        <p>Upload limit: 128 MB. Deploying is blocked while the managed collector is running; stop it first.</p>
      </Card>
    </main>
  );
}
