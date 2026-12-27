import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Bootstrap, Settings, TasksSnapshot } from '../types';

export const api = {
  getBootstrap: () => invoke<Bootstrap>('get_bootstrap'),
  getSnapshot: () => invoke<TasksSnapshot>('get_snapshot'),
  addUriDownloads: (uris: string[], downloadDir: string, fileName?: string) =>
    invoke<string[]>('add_uri_downloads', { uris, downloadDir, fileName }),
  addTorrentDownload: (torrentPath: string, downloadDir: string) =>
    invoke<string>('add_torrent_download', { torrentPath, downloadDir }),
  pauseTask: (gid: string) => invoke<void>('pause_task', { gid }),
  resumeTask: (gid: string) => invoke<void>('resume_task', { gid }),
  pauseAll: () => invoke<void>('pause_all'),
  resumeAll: () => invoke<void>('resume_all'),
  removeTask: (gid: string, deleteFiles: boolean) =>
    invoke<void>('remove_task', { gid, deleteFiles }),
  retryTask: (gid: string) => invoke<string>('retry_task', { gid }),
  revealTask: (gid: string) => invoke<void>('reveal_task', { gid }),
  updateSettings: (settings: Settings) => invoke<Settings>('update_settings', { settings }),
};

export function onTasksSnapshot(callback: (snapshot: TasksSnapshot) => void) {
  return listen<TasksSnapshot>('tasks-updated', (event) => callback(event.payload));
}

export function onEngineError(callback: (message: string) => void) {
  return listen<string>('engine-error', (event) => callback(event.payload));
}
