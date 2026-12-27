import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { DownloadTask } from '../types';
import { TaskList } from './TaskList';

const task: DownloadTask = {
  gid: '0123456789abcdef',
  name: 'example.zip',
  kind: 'http',
  status: 'active',
  totalLength: 2000,
  completedLength: 500,
  uploadLength: 0,
  downloadSpeed: 100,
  uploadSpeed: 0,
  connections: 4,
  numSeeders: 0,
  directory: '/tmp',
  files: [{ path: '/tmp/example.zip', length: 2000, completedLength: 500 }],
  createdAt: 1,
  canRetry: true,
};

function renderList(overrides = {}) {
  const props = {
    tasks: [task],
    filter: 'all' as const,
    onFilterChange: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onRetry: vi.fn(),
    onReveal: vi.fn(),
    onRemove: vi.fn(),
    onDeleteFiles: vi.fn(),
    onAdd: vi.fn(),
    ...overrides,
  };
  render(<TaskList {...props} />);
  return props;
}

describe('任务列表', () => {
  it('显示实时进度、速度和连接数', () => {
    renderList();
    expect(screen.getByText('example.zip')).toBeInTheDocument();
    expect(screen.getByText('25.0%')).toBeInTheDocument();
    expect(screen.getByText('↓ 100 B/s')).toBeInTheDocument();
    expect(screen.getByText('4 连接')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  });

  it('将移除任务与删除文件分派为不同操作', async () => {
    const user = userEvent.setup();
    const props = renderList();
    await user.click(screen.getByRole('button', { name: '移除任务' }));
    await user.click(screen.getByRole('button', { name: '删除文件' }));
    expect(props.onRemove).toHaveBeenCalledWith(task);
    expect(props.onDeleteFiles).toHaveBeenCalledWith(task);
    expect(props.onRemove).not.toHaveBeenCalledWith(task, true);
  });

  it('空列表提供新建下载入口', async () => {
    const user = userEvent.setup();
    const props = renderList({ tasks: [] });
    await user.click(screen.getByRole('button', { name: '新建下载' }));
    expect(props.onAdd).toHaveBeenCalledOnce();
  });
});
