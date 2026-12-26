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
  DeleteRegular,
  PlayRegular,
  SaveRegular,
  StopRegular,
} from '@fluentui/react-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useAsyncData } from '../hooks/useAsyncData';
import type {
  RemoteApiDefaults,
  RemoteDeploymentResult,
  RemoteDeploymentTarget,
} from '../types/topology';

const emptyApiDefaults: RemoteApiDefaults = {
  bindHost: '0.0.0.0',
  servicePort: 8443,
  tlsEnabled: true,
  tlsCertPath: null,
  tlsKeyPath: null,
  caFile: null,
  bearerEnabled: true,
  allowInsecureRemote: false,
};

const emptyTarget: RemoteDeploymentTarget = {
  id: '',
  name: '',
  sshHost: '',
  sshPort: 22,
  sshUser: '',
  serviceHost: '',
  installDir: '',
  authMethod: 'key',
};

export function DeploymentsPage(): React.ReactNode {
  const archiveInput = useRef<HTMLInputElement>(null);
  const loadConfiguration = useCallback(() => api.getRemoteDeploymentConfiguration(), []);
  const request = useAsyncData(loadConfiguration);
  const [apiDefaults, setApiDefaults] = useState<RemoteApiDefaults>(emptyApiDefaults);
  const [target, setTarget] = useState<RemoteDeploymentTarget>(emptyTarget);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [archive, setArchive] = useState<File>();
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, RemoteDeploymentResult>>({});
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const insecureOptions = !apiDefaults.tlsEnabled || !apiDefaults.bearerEnabled;
  const targets = request.data?.targets ?? [];

  useEffect(() => {
    if (request.data?.apiDefaults) setApiDefaults(request.data.apiDefaults);
  }, [request.data]);

  function updateApiDefault<K extends keyof RemoteApiDefaults>(
    field: K,
    value: RemoteApiDefaults[K],
  ): void {
    setApiDefaults((current) => {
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

  function updateTarget<K extends keyof RemoteDeploymentTarget>(
    field: K,
    value: RemoteDeploymentTarget[K],
  ): void {
    setTarget((current) => {
      const next = { ...current, [field]: value };
      if (field === 'sshHost' && !current.serviceHost) next.serviceHost = String(value);
      return next;
    });
  }

  async function saveDefaults(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy('defaults');
    setError(undefined);
    setNotice(undefined);
    try {
      const saved = await api.saveRemoteApiDefaults(apiDefaults);
      setApiDefaults(saved);
      setNotice('Shared remote API defaults were saved. Restart remote collectors to apply changed bind, port, TLS, or authentication settings.');
      request.retry();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Remote API defaults could not be saved.');
    } finally {
      setBusy(undefined);
    }
  }

  function editTarget(item: RemoteDeploymentTarget): void {
    setTarget(item);
    setEditingId(item.id);
    setError(undefined);
    setNotice(undefined);
  }

  function newTarget(): void {
    setTarget(emptyTarget);
    setEditingId(null);
    setError(undefined);
    setNotice(undefined);
  }

  async function saveTarget(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy('target');
    setError(undefined);
    setNotice(undefined);
    try {
      const saved = await api.saveRemoteDeploymentTarget({
        ...target,
        id: target.id.trim(),
        name: target.name.trim(),
        sshHost: target.sshHost.trim(),
        sshUser: target.sshUser.trim(),
        serviceHost: target.serviceHost.trim(),
        installDir: target.installDir.trim(),
      });
      setTarget(saved);
      setEditingId(saved.id);
      setNotice(`Deployment target ${saved.name} was saved. Passwords are never stored in the target profile.`);
      request.retry();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Deployment target could not be saved.');
    } finally {
      setBusy(undefined);
    }
  }

  async function removeTarget(host: RemoteDeploymentTarget): Promise<void> {
    const confirmed = window.confirm(
      `Remove ${host.name} from SysMap? This removes its saved connection and topology entry, but does not stop or uninstall the remote collector.`,
    );
    if (!confirmed) return;

    setBusy(`delete:${host.id}`);
    setError(undefined);
    setNotice(undefined);
    try {
      await api.deleteRemoteDeploymentTarget(host.id);
      setResults((current) => {
        const next = { ...current };
        delete next[host.id];
        return next;
      });
      setPasswords((current) => {
        const next = { ...current };
        delete next[host.id];
        return next;
      });
      if (editingId === host.id) newTarget();
      setNotice(`Deployment target ${host.name} was removed. The remote collector was not stopped or uninstalled.`);
      request.retry();
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Deployment target could not be removed.');
    } finally {
      setBusy(undefined);
    }
  }

  async function runAction(
    host: RemoteDeploymentTarget,
    action: 'status' | 'start' | 'stop',
  ): Promise<void> {
    const password = host.authMethod === 'password' ? passwords[host.id] ?? '' : undefined;
    if (host.authMethod === 'password' && !password) {
      setError(`Enter the SSH password for ${host.name} before this operation.`);
      return;
    }
    setBusy(`${action}:${host.id}`);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = action === 'status'
        ? await api.getRemoteDeploymentStatus(host.id, password)
        : action === 'start'
          ? await api.startRemoteDeployment(host.id, password)
          : await api.stopRemoteDeployment(host.id, password);
      setResults((current) => ({ ...current, [host.id]: result }));
      setNotice(result.message);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : `Remote ${action} failed.`);
    } finally {
      if (host.authMethod === 'password') {
        setPasswords((current) => {
          const next = { ...current };
          delete next[host.id];
          return next;
        });
      }
      setBusy(undefined);
    }
  }

  async function deploy(host: RemoteDeploymentTarget): Promise<void> {
    if (!archive) {
      setError('Choose the matching Linux portable .tar.gz bundle before deploying.');
      return;
    }
    const password = host.authMethod === 'password' ? passwords[host.id] ?? '' : undefined;
    if (host.authMethod === 'password' && !password) {
      setError(`Enter the SSH password for ${host.name} before deploying.`);
      return;
    }
    setBusy(`deploy:${host.id}`);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.deployRemoteHost(host.id, archive, password);
      setResults((current) => ({ ...current, [host.id]: result }));
      setNotice(result.message);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Remote deployment failed.');
    } finally {
      if (host.authMethod === 'password') {
        setPasswords((current) => {
          const next = { ...current };
          delete next[host.id];
          return next;
        });
      }
      setBusy(undefined);
    }
  }

  return (
    <main className="page-content deployments-page">
      <header className="page-title-row">
        <div>
          <span className="eyebrow">Operations / Remote hosts</span>
          <h1>Remote deployment</h1>
          <p>Set shared collector API defaults separately from each SSH deployment target.</p>
        </div>
        <Button appearance="secondary" icon={<ArrowClockwiseRegular />} onClick={request.retry}>
          Refresh hosts
        </Button>
      </header>

      <MessageBar intent="info">
        <MessageBarBody>
          Use OpenSSH with a pre-approved host key. Password-mode credentials are entered per operation,
          used through a short-lived SSH_ASKPASS helper, and never saved to the host configuration.
          TLS certificates and keys must already exist at the configured paths on each remote host.
        </MessageBarBody>
      </MessageBar>
      {error && <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
      {notice && <MessageBar intent="success"><MessageBarBody>{notice}</MessageBarBody></MessageBar>}
      {request.status === 'error' && (
        <MessageBar intent="error"><MessageBarBody>{request.error?.message}</MessageBarBody></MessageBar>
      )}

      <Card className="deployment-editor">
        <div className="deployment-section-heading">
          <div>
            <Subtitle1>Shared remote API defaults</Subtitle1>
            <Body1>Transport and authentication settings used by all deployment targets.</Body1>
          </div>
        </div>
        <form className="deployment-form" onSubmit={(event) => void saveDefaults(event)}>
          <div className="deployment-form-grid">
            <label>
              <span>Remote bind address</span>
              <Input
                aria-label="Remote bind address"
                required
                value={apiDefaults.bindHost}
                placeholder="0.0.0.0"
                onChange={(_, data) => updateApiDefault('bindHost', data.value)}
              />
            </label>
            <label>
              <span>Remote API port</span>
              <Input
                aria-label="Remote API port"
                type="number"
                min={1}
                max={65535}
                required
                value={String(apiDefaults.servicePort)}
                onChange={(_, data) => updateApiDefault('servicePort', Number(data.value))}
              />
            </label>
          </div>
          <div className="deployment-security">
            <Subtitle1>Remote API security defaults</Subtitle1>
            <Checkbox
              checked={apiDefaults.tlsEnabled}
              label="Use TLS"
              onChange={(_, data) => updateApiDefault('tlsEnabled', data.checked === true)}
            />
            {apiDefaults.tlsEnabled && (
              <div className="deployment-form-grid">
                <label>
                  <span>Remote TLS certificate path</span>
                  <Input
                    aria-label="Remote TLS certificate path"
                    required
                    value={apiDefaults.tlsCertPath ?? ''}
                    placeholder="/etc/sysmap/collector.crt"
                    onChange={(_, data) => updateApiDefault('tlsCertPath', data.value || null)}
                  />
                </label>
                <label>
                  <span>Remote TLS private key path</span>
                  <Input
                    aria-label="Remote TLS private key path"
                    required
                    value={apiDefaults.tlsKeyPath ?? ''}
                    placeholder="/etc/sysmap/collector.key"
                    onChange={(_, data) => updateApiDefault('tlsKeyPath', data.value || null)}
                  />
                </label>
                <label className="deployment-form-grid__wide">
                  <span>Control-host CA bundle path (optional)</span>
                  <Input
                    aria-label="Control-host CA bundle path"
                    value={apiDefaults.caFile ?? ''}
                    placeholder="/etc/ssl/certs/internal-ca.pem"
                    onChange={(_, data) => updateApiDefault('caFile', data.value || null)}
                  />
                </label>
              </div>
            )}
            <Checkbox
              checked={apiDefaults.bearerEnabled}
              label="Enable per-host generated Bearer authentication"
              onChange={(_, data) => updateApiDefault('bearerEnabled', data.checked === true)}
            />
            {apiDefaults.bearerEnabled && (
              <p className="deployment-security__note">
                A separate random token is generated for each target, stored only on the control host,
                and never returned to the browser.
              </p>
            )}
            {insecureOptions && (
              <div className="deployment-warning">
                <strong>Reduced protection</strong>
                <p>
                  {!apiDefaults.tlsEnabled && apiDefaults.bearerEnabled
                    ? 'Bearer credentials and process data will travel over unencrypted HTTP.'
                    : apiDefaults.tlsEnabled
                      ? 'TLS is enabled, but remote topology access will not require a token.'
                      : 'The remote read-only topology endpoint will be unencrypted and unauthenticated.'}
                </p>
                <Checkbox
                  checked={apiDefaults.allowInsecureRemote}
                  label="I understand and accept this remote exposure"
                  onChange={(_, data) => updateApiDefault('allowInsecureRemote', data.checked === true)}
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
              Save API defaults
            </Button>
            <span>Changing port, bind, TLS, or authentication requires restarting deployed collectors.</span>
          </div>
        </form>
      </Card>

      <div className="deployment-layout">
        <Card className="deployment-editor">
          <div className="deployment-section-heading">
            <div>
              <Subtitle1>{editingId ? `Edit target ${target.name || editingId}` : 'Add deployment target'}</Subtitle1>
              <Body1>Target address and SSH account are separate from the shared API defaults.</Body1>
            </div>
            {editingId && <Button appearance="subtle" onClick={newTarget}>New target</Button>}
          </div>
          <form className="deployment-form" onSubmit={(event) => void saveTarget(event)}>
            <div className="deployment-form-grid">
              <label>
                <span>Target ID</span>
                <Input
                  aria-label="Target ID"
                  required
                  pattern="[A-Za-z0-9_.-]+"
                  value={target.id}
                  readOnly={editingId !== null}
                  placeholder="edge-01"
                  onChange={(_, data) => updateTarget('id', data.value)}
                />
              </label>
              <label>
                <span>Display name</span>
                <Input
                  aria-label="Display name"
                  required
                  value={target.name}
                  placeholder="Edge host 01"
                  onChange={(_, data) => updateTarget('name', data.value)}
                />
              </label>
              <label>
                <span>SSH target address</span>
                <Input
                  aria-label="SSH target address"
                  required
                  value={target.sshHost}
                  placeholder="10.20.0.21"
                  onChange={(_, data) => updateTarget('sshHost', data.value)}
                />
              </label>
              <label>
                <span>Peer API address</span>
                <Input
                  aria-label="Peer API address"
                  required
                  value={target.serviceHost}
                  placeholder="10.20.0.21"
                  onChange={(_, data) => updateTarget('serviceHost', data.value)}
                />
              </label>
              <label>
                <span>SSH account</span>
                <Input
                  aria-label="SSH account"
                  required
                  value={target.sshUser}
                  placeholder="sysmap"
                  onChange={(_, data) => updateTarget('sshUser', data.value)}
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
                  value={String(target.sshPort)}
                  onChange={(_, data) => updateTarget('sshPort', Number(data.value))}
                />
              </label>
              <label>
                <span>Remote install directory</span>
                <Input
                  aria-label="Remote install directory"
                  required
                  value={target.installDir}
                  placeholder="/home/sysmap/app"
                  onChange={(_, data) => updateTarget('installDir', data.value)}
                />
              </label>
              <label>
                <span>SSH authentication</span>
                <select
                  aria-label="SSH authentication"
                  value={target.authMethod}
                  onChange={(event) => {
                    const method = event.currentTarget.value;
                    if (method === 'key' || method === 'password') {
                      updateTarget('authMethod', method);
                    }
                  }}
                >
                  <option value="key">SSH key / ssh-agent</option>
                  <option value="password">SSH account password</option>
                </select>
              </label>
            </div>
            <div className="deployment-form__actions">
              <Button
                type="submit"
                appearance="primary"
                icon={<SaveRegular />}
                disabled={busy !== undefined || !request.data?.apiDefaults}
              >
                Save target
              </Button>
              {!request.data?.apiDefaults
                ? <span>Save shared API defaults before adding targets.</span>
                : <span>SSH passwords are never saved in the target profile.</span>}
            </div>
          </form>
        </Card>

        <section className="deployment-host-list" aria-label="Managed remote hosts">
          <div className="deployment-section-heading">
            <div>
              <Subtitle1>Deployment targets</Subtitle1>
              <Body1>{targets.length} configured hosts</Body1>
            </div>
          </div>
          {request.status === 'loading' && <p role="status">Loading deployment targets…</p>}
          {request.status === 'success' && targets.length === 0 && (
            <Card className="deployment-empty">
              <Body1>No deployment targets yet. Save shared API defaults, then add a target.</Body1>
            </Card>
          )}
          {targets.map((host) => {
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
                  <span>{host.authMethod === 'key' ? 'SSH key' : 'SSH password'}</span>
                  <span>{apiDefaults.tlsEnabled ? 'TLS on' : 'TLS off'}</span>
                  <span>{apiDefaults.bearerEnabled ? 'Bearer on' : 'Bearer off'}</span>
                  <code>{host.installDir}</code>
                </div>
                {host.authMethod === 'password' && (
                  <label className="deployment-password">
                    <span>SSH password (used once, not saved)</span>
                    <Input
                      aria-label={`SSH password for ${host.name}`}
                      type="password"
                      autoComplete="new-password"
                      value={passwords[host.id] ?? ''}
                      onChange={(_, data) => setPasswords((current) => ({
                        ...current,
                        [host.id]: data.value,
                      }))}
                    />
                  </label>
                )}
                {result?.message && <p className="deployment-host-card__message">{result.message}</p>}
                <div className="deployment-host-card__actions">
                  <Button appearance="subtle" onClick={() => editTarget(host)}>Edit</Button>
                  <Button
                    appearance="subtle"
                    icon={<DeleteRegular />}
                    disabled={busy !== undefined}
                    onClick={() => void removeTarget(host)}
                  >
                    Remove
                  </Button>
                  <Button
                    appearance="subtle"
                    icon={<CheckmarkCircleRegular />}
                    disabled={busy !== undefined}
                    onClick={() => void runAction(host, 'status')}
                  >
                    Check status
                  </Button>
                  <Button
                    appearance="subtle"
                    icon={<ArrowUploadRegular />}
                    disabled={busy !== undefined || !archive}
                    onClick={() => void deploy(host)}
                  >
                    {busy === `deploy:${host.id}` ? 'Deploying…' : 'Deploy bundle'}
                  </Button>
                  <Button
                    appearance="subtle"
                    icon={<PlayRegular />}
                    disabled={busy !== undefined}
                    onClick={() => void runAction(host, 'start')}
                  >
                    Start
                  </Button>
                  <Button
                    appearance="subtle"
                    icon={<StopRegular />}
                    disabled={busy !== undefined}
                    onClick={() => void runAction(host, 'stop')}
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
        <p>Upload limit: 128 MB. Deployment requires the collector to be stopped first.</p>
      </Card>
    </main>
  );
}
