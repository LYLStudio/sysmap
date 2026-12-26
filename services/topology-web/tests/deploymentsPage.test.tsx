import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import type { RemoteDeploymentResult, RemoteDeploymentSettings } from '../src/types/topology';
import { DeploymentsPage } from '../src/pages/DeploymentsPage';

vi.mock('../src/api', () => ({
  api: {
    listRemoteDeployments: vi.fn(),
    saveRemoteDeployment: vi.fn(),
    deployRemoteHost: vi.fn(),
    getRemoteDeploymentStatus: vi.fn(),
    startRemoteDeployment: vi.fn(),
    stopRemoteDeployment: vi.fn(),
  },
}));

const settings: RemoteDeploymentSettings = {
  id: 'edge-01',
  name: 'Edge host',
  sshHost: 'edge.example',
  sshPort: 22,
  sshUser: 'operator',
  bindHost: '0.0.0.0',
  serviceHost: 'edge.example',
  servicePort: 8443,
  installDir: '/home/operator/sysmap',
  tlsEnabled: true,
  tlsCertPath: '/home/operator/cert.pem',
  tlsKeyPath: '/home/operator/key.pem',
  caFile: null,
  bearerEnabled: true,
  allowInsecureRemote: false,
};
const deployed: RemoteDeploymentResult = {
  hostId: settings.id,
  operation: 'deploy',
  state: 'deployed',
  message: 'Portable release deployed.',
};

describe('remote deployment management', () => {
  beforeEach(() => {
    vi.mocked(api.listRemoteDeployments).mockResolvedValue([]);
    vi.mocked(api.saveRemoteDeployment).mockImplementation(async (value) => value);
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

  it('requires acknowledgment when disabling TLS and saves that setting explicitly', async () => {
    render(<DeploymentsPage />);
    await screen.findByText(/No remote deployment profiles yet/);

    fireEvent.change(screen.getByLabelText('Host ID'), { target: { value: 'edge-01' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Edge host' } });
    fireEvent.change(screen.getByLabelText('SSH host'), { target: { value: 'edge.example' } });
    fireEvent.change(screen.getByLabelText('SSH user'), { target: { value: 'operator' } });
    fireEvent.change(screen.getByLabelText('Peer URL host'), { target: { value: 'edge.example' } });
    fireEvent.change(screen.getByLabelText('Remote install directory'), {
      target: { value: '/home/operator/sysmap' },
    });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Use TLS' }));

    expect(screen.getByText('Bearer credentials and process data will travel over unencrypted HTTP.'))
      .toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I understand and accept this remote exposure' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save host settings' }));

    await waitFor(() => {
      expect(api.saveRemoteDeployment).toHaveBeenCalledWith(expect.objectContaining({
        id: 'edge-01',
        tlsEnabled: false,
        tlsCertPath: null,
        tlsKeyPath: null,
        caFile: null,
        bearerEnabled: true,
        allowInsecureRemote: true,
      }));
    });
  });

  it('uploads a selected package and exposes status, start, and stop controls', async () => {
    vi.mocked(api.listRemoteDeployments).mockResolvedValue([settings]);
    render(<DeploymentsPage />);
    await screen.findByText('operator@edge.example:22');

    const archive = new File(['portable'], 'sysmap-linux-x86_64.tar.gz', {
      type: 'application/gzip',
    });
    fireEvent.change(screen.getByLabelText('Portable bundle file'), {
      target: { files: [archive] },
    });

    const deployButton = screen.getByRole('button', { name: 'Deploy bundle' });
    await waitFor(() => expect(deployButton).toBeEnabled());
    fireEvent.click(deployButton);
    await waitFor(() => expect(api.deployRemoteHost).toHaveBeenCalledWith(settings.id, archive));

    fireEvent.click(screen.getByRole('button', { name: 'Check status' }));
    await waitFor(() => expect(api.getRemoteDeploymentStatus).toHaveBeenCalledWith(settings.id));
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(api.startRemoteDeployment).toHaveBeenCalledWith(settings.id));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(api.stopRemoteDeployment).toHaveBeenCalledWith(settings.id));
    await waitFor(() => {
      expect(document.querySelector('.deployment-host-card__message')).toHaveTextContent(
        'Collector stopped.',
      );
    });
  });
});
