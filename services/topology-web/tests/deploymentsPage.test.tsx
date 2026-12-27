import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import type {
  RemoteApiDefaults,
  RemoteDeploymentConfiguration,
  RemoteDeploymentResult,
  RemoteDeploymentTarget,
} from '../src/types/topology';
import { DeploymentsPage } from '../src/pages/DeploymentsPage';

vi.mock('../src/api', () => ({
  api: {
    getRemoteDeploymentConfiguration: vi.fn(),
    saveRemoteApiDefaults: vi.fn(),
    saveRemoteDeploymentTarget: vi.fn(),
    deleteRemoteDeploymentTarget: vi.fn(),
    deployRemoteHost: vi.fn(),
    getRemoteDeploymentStatus: vi.fn(),
    startRemoteDeployment: vi.fn(),
    stopRemoteDeployment: vi.fn(),
  },
}));

const defaults: RemoteApiDefaults = {
  bindHost: '0.0.0.0',
  servicePort: 8443,
  tlsEnabled: true,
  tlsCertPath: '/etc/sysmap/cert.pem',
  tlsKeyPath: '/etc/sysmap/key.pem',
  caFile: null,
  bearerEnabled: true,
  allowInsecureRemote: false,
};
const target: RemoteDeploymentTarget = {
  id: 'edge-01',
  name: 'Edge host',
  sshHost: 'edge.example',
  sshPort: 22,
  sshUser: 'operator',
  serviceHost: 'edge.example',
  installDir: '/home/operator/sysmap',
  authMethod: 'password',
};
const deployed: RemoteDeploymentResult = {
  hostId: target.id,
  operation: 'deploy',
  state: 'deployed',
  message: 'Portable release deployed.',
};

describe('remote deployment management', () => {
  beforeEach(() => {
    const configuration: RemoteDeploymentConfiguration = {
      apiDefaults: defaults,
      targets: [],
    };
    vi.mocked(api.getRemoteDeploymentConfiguration).mockResolvedValue(configuration);
    vi.mocked(api.saveRemoteApiDefaults).mockImplementation(async (value) => value);
    vi.mocked(api.saveRemoteDeploymentTarget).mockImplementation(async (value) => value);
    vi.mocked(api.deleteRemoteDeploymentTarget).mockResolvedValue();
    vi.mocked(api.deployRemoteHost).mockResolvedValue(deployed);
    vi.mocked(api.getRemoteDeploymentStatus).mockResolvedValue({
      ...deployed,
      operation: 'status',
      state: 'running',
      message: 'Collector is running.',
    });
    vi.mocked(api.startRemoteDeployment).mockResolvedValue({
      ...deployed,
      operation: 'start',
      state: 'running',
      message: 'Collector started.',
    });
    vi.mocked(api.stopRemoteDeployment).mockResolvedValue({
      ...deployed,
      operation: 'stop',
      state: 'stopped',
      message: 'Collector stopped.',
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('keeps shared API defaults separate from SSH target configuration', async () => {
    render(<DeploymentsPage />);
    await screen.findByText(/No deployment targets yet/);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Use TLS' }));
    expect(screen.getByText('Bearer credentials and process data will travel over unencrypted HTTP.'))
      .toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I understand and accept this remote exposure' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save API defaults' }));

    await waitFor(() => {
      expect(api.saveRemoteApiDefaults).toHaveBeenCalledWith(expect.objectContaining({
        tlsEnabled: false,
        tlsCertPath: null,
        tlsKeyPath: null,
        caFile: null,
        bearerEnabled: true,
        allowInsecureRemote: true,
      }));
    });
    expect(vi.mocked(api.saveRemoteApiDefaults).mock.calls[0][0]).not.toHaveProperty('sshHost');

    fireEvent.change(screen.getByLabelText('Target ID'), { target: { value: 'edge-01' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Edge host' } });
    fireEvent.change(screen.getByLabelText('SSH target address'), {
      target: { value: 'edge.example' },
    });
    fireEvent.change(screen.getByLabelText('SSH account'), { target: { value: 'operator' } });
    fireEvent.change(screen.getByLabelText('Remote install directory'), {
      target: { value: '/home/operator/sysmap' },
    });
    fireEvent.change(screen.getByLabelText('SSH authentication'), {
      target: { value: 'password' },
    });
    const saveTargetButton = screen.getByRole('button', { name: 'Save target' });
    await waitFor(() => expect(saveTargetButton).toBeEnabled());
    fireEvent.click(saveTargetButton);

    await waitFor(() => {
      expect(api.saveRemoteDeploymentTarget).toHaveBeenCalledWith(expect.objectContaining({
        id: 'edge-01',
        sshHost: 'edge.example',
        sshUser: 'operator',
        authMethod: 'password',
      }));
    });
    expect(vi.mocked(api.saveRemoteDeploymentTarget).mock.calls[0][0]).not.toHaveProperty('tlsEnabled');
    expect(vi.mocked(api.saveRemoteDeploymentTarget).mock.calls[0][0]).not.toHaveProperty('sshPassword');
  });

  it('uses and clears an entered SSH password for each remote operation', async () => {
    vi.mocked(api.getRemoteDeploymentConfiguration).mockResolvedValue({
      apiDefaults: defaults,
      targets: [target],
    });
    render(<DeploymentsPage />);
    await screen.findByText('operator@edge.example:22');

    const archive = new File(['portable'], 'sysmap-linux-x86_64.tar.gz', {
      type: 'application/gzip',
    });
    fireEvent.change(screen.getByLabelText('Portable bundle file'), {
      target: { files: [archive] },
    });
    const password = screen.getByLabelText('SSH password for Edge host');
    fireEvent.change(password, { target: { value: 'secret pass' } });

    const deployButton = screen.getByRole('button', { name: 'Deploy bundle' });
    await waitFor(() => expect(deployButton).toBeEnabled());
    fireEvent.click(deployButton);
    await waitFor(() => {
      expect(api.deployRemoteHost).toHaveBeenCalledWith(target.id, archive, 'secret pass');
      expect(password).toHaveValue('');
    });

    fireEvent.change(password, { target: { value: 'secret pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check status' }));
    await waitFor(() => {
      expect(api.getRemoteDeploymentStatus).toHaveBeenCalledWith(target.id, 'secret pass');
      expect(password).toHaveValue('');
    });

    fireEvent.change(password, { target: { value: 'secret pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => {
      expect(api.startRemoteDeployment).toHaveBeenCalledWith(target.id, 'secret pass');
      expect(password).toHaveValue('');
    });

    fireEvent.change(password, { target: { value: 'secret pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => {
      expect(api.stopRemoteDeployment).toHaveBeenCalledWith(target.id, 'secret pass');
      expect(password).toHaveValue('');
    });
    expect(document.querySelector('.deployment-host-card__message')).toHaveTextContent(
      'Collector stopped.',
    );
  });

  it('removes a target only after confirmation and explains that the remote collector remains running', async () => {
    const configuration: RemoteDeploymentConfiguration = {
      apiDefaults: defaults,
      targets: [target],
    };
    vi.mocked(api.getRemoteDeploymentConfiguration)
      .mockResolvedValueOnce(configuration)
      .mockResolvedValueOnce({ apiDefaults: defaults, targets: [] });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<DeploymentsPage />);
    await screen.findByText('operator@edge.example:22');

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining(
        'does not stop or uninstall the remote collector',
      ));
      expect(api.deleteRemoteDeploymentTarget).toHaveBeenCalledWith(target.id);
    });
    expect(await screen.findByText(/was removed\. The remote collector was not stopped or uninstalled/))
      .toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('operator@edge.example:22')).not.toBeInTheDocument();
    });
  });
});
