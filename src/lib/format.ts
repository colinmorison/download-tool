import type { DownloadKind, TaskStatus } from '../types';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), UNITS.length - 1);
  const amount = value / 1024 ** index;
  const digits = index === 0 || amount >= 100 ? 0 : amount >= 10 ? 1 : 2;
  return `${amount.toFixed(digits)} ${UNITS[index]}`;
}

export function formatSpeed(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatMbps(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 Mbps';
  return `${(bytesPerSecond * 8 / 1_000_000).toFixed(1)} Mbps`;
}

export function formatEta(total: number, completed: number, speed: number): string {
  if (total <= 0 || speed <= 0) return '--';
  const seconds = Math.max(0, Math.ceil((total - completed) / speed));
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours < 100 ? `${hours} 小时 ${minutes} 分` : '99+ 小时';
}

export function progressPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, completed / total * 100));
}

export function statusLabel(status: TaskStatus): string {
  const labels: Record<TaskStatus, string> = {
    active: '下载中',
    waiting: '等待中',
    paused: '已暂停',
    complete: '已完成',
    error: '出错',
    removed: '已移除',
  };
  return labels[status];
}

export function kindLabel(kind: DownloadKind): string {
  return { http: '直链', magnet: '磁力', torrent: 'BT' }[kind];
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export function splitSavePath(path: string): { directory: string; fileName: string } {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (index < 0) return { directory: '', fileName: path };
  const directory = index === 2 && path[1] === ':'
    ? path.slice(0, 3)
    : path.slice(0, index) || path.slice(0, 1);
  return { directory, fileName: path.slice(index + 1) };
}
