import { useCallback, useEffect, useMemo, useState } from 'react';
import { AddDownloadDialog } from './components/AddDownloadDialog';
import { Modal } from './components/Modal';
import { SettingsDialog } from './components/SettingsDialog';
import { TaskList } from './components/TaskList';
import { api, onEngineError, onTasksSnapshot } from './lib/api';
import { formatMbps, formatSpeed } from './lib/format';
import type { Bootstrap, DownloadTask, Settings, TaskFilter, TasksSnapshot } from './types';

const EMPTY_SNAPSHOT: TasksSnapshot = {
  tasks: [],
  stats: { downloadSpeed: 0, uploadSpeed: 0, numActive: 0, numWaiting: 0, numStopped: 0 },
};

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [snapshot, setSnapshot] = useState<TasksSnapshot>(EMPTY_SNAPSHOT);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [showAdd, setShowAdd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [deleteTask, setDeleteTask] = useState<DownloadTask | null>(null);
  const [toast, setToast] = useState('');
  const [engineError, setEngineError] = useState('');
  const [loadingError, setLoadingError] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    let mounted = true;
    let unlistenTasks: (() => void) | undefined;
    let unlistenErrors: (() => void) | undefined;
    onTasksSnapshot((next) => {
      if (mounted) {
        setSnapshot(next);
        setEngineError('');
      }
    }).then((unlisten) => {
      if (mounted) unlistenTasks = unlisten;
      else unlisten();
    });
    onEngineError((message) => { if (mounted) setEngineError(message); })
      .then((unlisten) => {
        if (mounted) unlistenErrors = unlisten;
        else unlisten();
      });
    api.getBootstrap().then((bootstrap: Bootstrap) => {
      if (!mounted) return;
      setSettings(bootstrap.settings);
      setSnapshot(bootstrap.snapshot);
      if (bootstrap.startupWarning) setToast(bootstrap.startupWarning);
    }).catch((error) => {
      if (mounted) setLoadingError(typeof error === 'string' ? error : error instanceof Error ? error.message : '下载引擎启动失败');
    });
    return () => {
      mounted = false;
      unlistenTasks?.();
      unlistenErrors?.();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refresh = useCallback(async () => {
    setSnapshot(await api.getSnapshot());
  }, []);

  async function runAction(action: () => Promise<unknown>, message: string) {
    setBusyAction(true);
    try {
      await action();
      await refresh();
      if (message) setToast(message);
      return true;
    } catch (error) {
      setToast(typeof error === 'string' ? error : error instanceof Error ? error.message : '操作失败');
      return false;
    } finally {
      setBusyAction(false);
    }
  }

  const activeTasks = useMemo(() => snapshot.tasks.filter((task) => task.status === 'active').length, [snapshot.tasks]);

  if (!settings) {
    return (
      <main className="loading-screen">
        <div className="brand-mark large">S</div>
        <h1>SwiftDown</h1>
        {loadingError ? <><p className="startup-error">{loadingError}</p><p>请检查应用日志后重新启动。</p></> : <p>正在启动下载引擎…</p>}
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand-mark">S</div>
          <div><strong>SwiftDown</strong><span>轻量、多协议下载</span></div>
        </div>
        <div className="header-actions">
          <button className="secondary-button" onClick={() => setShowSettings(true)}><span aria-hidden="true">⚙</span> 设置</button>
          <button className="primary-button" onClick={() => setShowAdd(true)}><span aria-hidden="true">＋</span> 新建下载</button>
        </div>
      </header>

      <main className="main-content">
        {engineError && <div className="engine-error" role="alert">{engineError}</div>}
        <section className="overview">
          <div className="welcome-block">
            <p className="eyebrow">下载控制台</p>
            <h1>{activeTasks ? `正在下载 ${activeTasks} 个任务` : '一切准备就绪'}</h1>
            <p>{activeTasks ? '任务正在后台高速传输，可随时暂停或查看进度。' : '添加链接，让下载开始。'}</p>
          </div>
          <div className="stats-grid">
            <div className="stat-card download-stat">
              <div className="stat-icon">↓</div>
              <div><span>下载速度</span><strong>{formatSpeed(snapshot.stats.downloadSpeed)}</strong><small>{formatMbps(snapshot.stats.downloadSpeed)}</small></div>
            </div>
            <div className="stat-card">
              <div className="stat-icon upload">↑</div>
              <div><span>上传速度</span><strong>{formatSpeed(snapshot.stats.uploadSpeed)}</strong><small>BT 做种与数据交换</small></div>
            </div>
            <div className="stat-card">
              <div className="stat-icon tasks-icon">▤</div>
              <div><span>活动任务</span><strong>{snapshot.stats.numActive}</strong><small>{snapshot.stats.numWaiting} 个等待中</small></div>
            </div>
          </div>
        </section>

        <div className="task-toolbar">
          <div>
            <h2>下载任务</h2>
            <span>{snapshot.tasks.length} 个记录</span>
          </div>
          <div className="toolbar-buttons">
            <button className="secondary-button" disabled={busyAction || !snapshot.stats.numActive} onClick={() => runAction(api.pauseAll, '已暂停所有任务')}>全部暂停</button>
            <button className="secondary-button" disabled={busyAction} onClick={() => runAction(api.resumeAll, '已继续可恢复的任务')}>全部继续</button>
          </div>
        </div>

        <TaskList
          tasks={snapshot.tasks}
          filter={filter}
          onFilterChange={setFilter}
          onPause={(task) => runAction(() => api.pauseTask(task.gid), '任务已暂停')}
          onResume={(task) => runAction(() => api.resumeTask(task.gid), '任务已继续')}
          onRetry={(task) => runAction(() => api.retryTask(task.gid), '已重新加入下载队列')}
          onReveal={(task) => runAction(() => api.revealTask(task.gid), '')}
          onRemove={(task) => runAction(() => api.removeTask(task.gid, false), '任务已移除，本地文件保留')}
          onDeleteFiles={setDeleteTask}
          onAdd={() => setShowAdd(true)}
        />

        <footer className="app-footer">
          <span><i className={engineError ? 'offline' : ''} />下载引擎{engineError ? '连接异常' : '运行正常'}</span>
          <span>默认保存至 {settings.downloadDir}</span>
        </footer>
      </main>

      {showAdd && <AddDownloadDialog settings={settings} onClose={() => setShowAdd(false)} onAdded={refresh} />}
      {showSettings && <SettingsDialog settings={settings} onClose={() => setShowSettings(false)} onSaved={setSettings} />}

      {deleteTask && (
        <Modal title="删除任务和本地文件？" onClose={() => setDeleteTask(null)} className="confirm-modal">
          <p className="confirm-description">将移除“{deleteTask.name}”，并永久删除该任务已关联的本地文件。此操作无法撤销。</p>
          <div className="delete-path">{deleteTask.directory}</div>
          <p className="field-hint">空的父目录会保留，不会影响目录中的其他文件。</p>
          <footer className="modal-footer">
            <button className="secondary-button" onClick={() => setDeleteTask(null)}>取消</button>
            <button className="danger-button" disabled={busyAction} onClick={() => {
              const task = deleteTask;
              runAction(() => api.removeTask(task.gid, true), '任务及关联文件已删除')
                .then((removed) => { if (removed) setDeleteTask(null); });
            }}>确认删除</button>
          </footer>
        </Modal>
      )}

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
