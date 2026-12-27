import type { DownloadTask, TaskFilter } from '../types';
import { formatBytes, formatEta, formatSpeed, kindLabel, progressPercent, statusLabel } from '../lib/format';

interface TaskListProps {
  tasks: DownloadTask[];
  filter: TaskFilter;
  onFilterChange: (filter: TaskFilter) => void;
  onPause: (task: DownloadTask) => void;
  onResume: (task: DownloadTask) => void;
  onRetry: (task: DownloadTask) => void;
  onReveal: (task: DownloadTask) => void;
  onRemove: (task: DownloadTask) => void;
  onDeleteFiles: (task: DownloadTask) => void;
  onAdd: () => void;
}

const FILTERS: { value: TaskFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'downloading', label: '下载中' },
  { value: 'complete', label: '已完成' },
  { value: 'error', label: '出错' },
];

export function TaskList(props: TaskListProps) {
  const { tasks, filter } = props;
  const visible = tasks.filter((task) => {
    if (filter === 'all') return true;
    if (filter === 'downloading') return ['active', 'waiting', 'paused'].includes(task.status);
    return task.status === filter;
  });

  return (
    <section className="task-section">
      <div className="task-section-header">
        <div className="filter-tabs" aria-label="筛选任务">
          {FILTERS.map((item) => {
            const count = tasks.filter((task) => item.value === 'all'
              || (item.value === 'downloading' ? ['active', 'waiting', 'paused'].includes(task.status) : task.status === item.value)).length;
            return (
              <button key={item.value} className={filter === item.value ? 'selected' : ''} onClick={() => props.onFilterChange(item.value)}>
                {item.label}<span>{count}</span>
              </button>
            );
          })}
        </div>
        <span className="task-count">{visible.length} 个任务</span>
      </div>

      {!visible.length ? (
        <div className="empty-state">
          <div className="empty-illustration" aria-hidden="true">↓</div>
          <h3>{tasks.length ? '此分类下没有任务' : '开始你的第一个下载'}</h3>
          <p>{tasks.length ? '切换分类查看其他任务。' : '粘贴直链或磁力链接，也可以添加本地 Torrent 文件。'}</p>
          {!tasks.length && <button className="primary-button" onClick={props.onAdd}>新建下载</button>}
        </div>
      ) : (
        <div className="task-list">
          {visible.map((task) => <TaskRow key={task.gid} task={task} {...props} />)}
        </div>
      )}
    </section>
  );
}

interface TaskRowProps extends Omit<TaskListProps, 'tasks' | 'filter' | 'onFilterChange' | 'onAdd'> {
  task: DownloadTask;
}

function TaskRow({ task, onPause, onResume, onRetry, onReveal, onRemove, onDeleteFiles }: TaskRowProps) {
  const percent = task.status === 'complete' ? 100 : progressPercent(task.completedLength, task.totalLength);
  const seeding = task.kind !== 'http' && task.status === 'active' && task.totalLength > 0 && task.completedLength >= task.totalLength;
  const displayStatus = seeding ? '做种中' : statusLabel(task.status);
  const hasFiles = task.files.some((file) => file.path);

  return (
    <article className={`task-card status-${task.status}`}>
      <div className="task-main">
        <div className={`task-type type-${task.kind}`}>{kindLabel(task.kind)}</div>
        <div className="task-content">
          <div className="task-title-row">
            <h3 title={task.name}>{task.name}</h3>
            <span className={`status-badge status-${seeding ? 'active' : task.status}`}>
              {task.status === 'active' && !seeding && <i className="status-dot" />}{displayStatus}
            </span>
          </div>

          <div className="progress-track" role="progressbar" aria-label={`${task.name} 下载进度`}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
            <div className="progress-value" style={{ width: `${percent}%` }} />
          </div>

          <div className="task-metrics">
            <span className="progress-number">{percent.toFixed(percent >= 99.95 && percent < 100 ? 2 : 1)}%</span>
            <span>{formatBytes(task.completedLength)} / {task.totalLength > 0 ? formatBytes(task.totalLength) : '未知'}</span>
            {task.status === 'active' && !seeding && <>
              <span className="metric-emphasis">↓ {formatSpeed(task.downloadSpeed)}</span>
              <span>剩余 {formatEta(task.totalLength, task.completedLength, task.downloadSpeed)}</span>
            </>}
            {seeding && <span className="metric-emphasis">↑ {formatSpeed(task.uploadSpeed)}</span>}
            {task.status !== 'complete' && task.connections > 0 && <span>{task.connections} 连接</span>}
            {task.kind !== 'http' && task.numSeeders > 0 && <span>{task.numSeeders} 做种节点</span>}
            {task.uploadLength > 0 && <span>已上传 {formatBytes(task.uploadLength)}</span>}
          </div>

          {task.status === 'error' && (
            <p className="task-error" title={task.errorMessage}>
              {task.errorMessage || `下载失败${task.errorCode ? `（错误码 ${task.errorCode}）` : ''}`}
            </p>
          )}
        </div>
      </div>

      <div className="task-actions">
        {(task.status === 'active' || task.status === 'waiting') && <button onClick={() => onPause(task)}>暂停</button>}
        {task.status === 'paused' && <button onClick={() => onResume(task)}>继续</button>}
        {task.status === 'error' && task.canRetry && <button onClick={() => onRetry(task)}>重试</button>}
        <button onClick={() => onReveal(task)} disabled={!hasFiles}>打开位置</button>
        <button onClick={() => onRemove(task)}>移除任务</button>
        <button className="danger-text" onClick={() => onDeleteFiles(task)} disabled={!hasFiles}>删除文件</button>
      </div>
    </article>
  );
}
