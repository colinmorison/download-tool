export type TaskStatus =
  | 'active'
  | 'waiting'
  | 'paused'
  | 'complete'
  | 'error'
  | 'removed';

export type DownloadKind = 'http' | 'magnet' | 'torrent';

export interface TaskFile {
  path: string;
  length: number;
  completedLength: number;
}

export interface DownloadTask {
  gid: string;
  name: string;
  kind: DownloadKind;
  status: TaskStatus;
  totalLength: number;
  completedLength: number;
  uploadLength: number;
  downloadSpeed: number;
  uploadSpeed: number;
  connections: number;
  numSeeders: number;
  directory: string;
  files: TaskFile[];
  infoHash?: string;
  errorCode?: string;
  errorMessage?: string;
  createdAt: number;
  canRetry: boolean;
}

export interface GlobalStats {
  downloadSpeed: number;
  uploadSpeed: number;
  numActive: number;
  numWaiting: number;
  numStopped: number;
}

export interface TasksSnapshot {
  tasks: DownloadTask[];
  stats: GlobalStats;
}

export interface Settings {
  downloadDir: string;
  maxConcurrentDownloads: number;
  maxConnectionPerServer: number;
  globalDownloadLimit: number;
  globalUploadLimit: number;
  seedTime: number;
  enableDht: boolean;
}

export interface Bootstrap {
  settings: Settings;
  snapshot: TasksSnapshot;
  startupWarning?: string;
}

export type TaskFilter = 'all' | 'downloading' | 'complete' | 'error';
