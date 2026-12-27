import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../types';
import { AddDownloadDialog } from './AddDownloadDialog';
import { api } from '../lib/api';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import { save } from '@tauri-apps/plugin-dialog';

vi.mock('../lib/api', () => ({
  api: {
    addUriDownloads: vi.fn(),
    addTorrentDownload: vi.fn(),
  },
}));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ readText: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));

const settings: Settings = {
  downloadDir: '/tmp',
  maxConcurrentDownloads: 5,
  maxConnectionPerServer: 16,
  globalDownloadLimit: 0,
  globalUploadLimit: 0,
  seedTime: 0,
  enableDht: true,
};

describe('新建下载窗口', () => {
  beforeEach(() => {
    vi.mocked(readText).mockResolvedValue('');
    vi.mocked(api.addUriDownloads).mockResolvedValue(['0123456789abcdef']);
    vi.mocked(api.addTorrentDownload).mockResolvedValue('0123456789abcdef');
  });

  it('为单个直链使用另存为文件名', async () => {
    const user = userEvent.setup();
    vi.mocked(save).mockResolvedValue('/tmp/custom-name.zip');
    render(<AddDownloadDialog settings={settings} onClose={vi.fn()} onAdded={vi.fn().mockResolvedValue(undefined)} />);
    await user.type(screen.getByLabelText('下载链接'), 'https://example.com/original.zip');
    await user.click(screen.getByRole('button', { name: '另存为…' }));
    await user.click(screen.getByRole('button', { name: '开始下载' }));
    await waitFor(() => expect(api.addUriDownloads).toHaveBeenCalledWith(
      ['https://example.com/original.zip'], '/tmp', 'custom-name.zip',
    ));
  });

  it('批量输入存在错误时不添加任务', async () => {
    const user = userEvent.setup();
    render(<AddDownloadDialog settings={settings} onClose={vi.fn()} onAdded={vi.fn().mockResolvedValue(undefined)} />);
    await user.type(screen.getByLabelText('下载链接'), 'https://example.com/a.zip');
    await user.keyboard('{Enter}file:///private/data');
    await user.click(screen.getByRole('button', { name: '开始下载' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('仅支持 HTTP、HTTPS 和磁力链接');
    expect(api.addUriDownloads).not.toHaveBeenCalled();
  });

  it('打开窗口时仅填充完整有效的剪贴板链接', async () => {
    vi.mocked(readText).mockResolvedValue('https://example.com/from-clipboard.zip');
    render(<AddDownloadDialog settings={settings} onClose={vi.fn()} onAdded={vi.fn().mockResolvedValue(undefined)} />);
    expect(await screen.findByDisplayValue('https://example.com/from-clipboard.zip')).toBeInTheDocument();
    expect(readText).toHaveBeenCalled();
  });
});
