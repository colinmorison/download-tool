import { open } from '@tauri-apps/plugin-dialog';
import { useState, type FormEvent } from 'react';
import type { Settings } from '../types';
import { api } from '../lib/api';
import { Modal } from './Modal';

interface SettingsDialogProps {
  settings: Settings;
  onClose: () => void;
  onSaved: (settings: Settings) => void;
}

export function SettingsDialog({ settings, onClose, onSaved }: SettingsDialogProps) {
  const [form, setForm] = useState(settings);
  const [downloadMbps, setDownloadMbps] = useState(settings.globalDownloadLimit / 1048576);
  const [uploadMbps, setUploadMbps] = useState(settings.globalUploadLimit / 1048576);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function chooseDirectory() {
    const selected = await open({ directory: true, multiple: false, defaultPath: form.downloadDir });
    if (typeof selected === 'string') update('downloadDir', selected);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.downloadDir) return setError('请选择默认下载目录');
    if (!Number.isInteger(form.maxConcurrentDownloads) || form.maxConcurrentDownloads < 1 || form.maxConcurrentDownloads > 20) {
      return setError('并发任务数应为 1–20 的整数');
    }
    if (!Number.isInteger(form.maxConnectionPerServer) || form.maxConnectionPerServer < 1 || form.maxConnectionPerServer > 16) {
      return setError('单服务器连接数应为 1–16 的整数');
    }
    if (!Number.isFinite(downloadMbps) || downloadMbps < 0 || !Number.isFinite(uploadMbps) || uploadMbps < 0) {
      return setError('限速值不能小于 0');
    }
    if (!Number.isInteger(form.seedTime) || form.seedTime < 0) return setError('做种时间应为不小于 0 的整数');

    setBusy(true);
    setError('');
    try {
      const saved = await api.updateSettings({
        ...form,
        globalDownloadLimit: Math.round(downloadMbps * 1048576),
        globalUploadLimit: Math.round(uploadMbps * 1048576),
      });
      onSaved(saved);
      onClose();
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : reason instanceof Error ? reason.message : '保存设置失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="设置" description="调整下载行为和性能参数。" onClose={onClose} className="settings-modal">
      <form onSubmit={submit}>
        <div className="settings-section">
          <h3>存储</h3>
          <div className="field-group">
            <label htmlFor="default-directory">默认下载目录</label>
            <div className="directory-control">
              <input id="default-directory" value={form.downloadDir} readOnly />
              <button type="button" className="secondary-button" onClick={chooseDirectory}>更改</button>
            </div>
          </div>
        </div>

        <div className="settings-section">
          <h3>任务与速度</h3>
          <div className="settings-grid">
            <div className="field-group">
              <label htmlFor="max-tasks">最大并发任务</label>
              <input id="max-tasks" type="number" min={1} max={20} value={form.maxConcurrentDownloads}
                onChange={(event) => update('maxConcurrentDownloads', event.target.valueAsNumber)} />
            </div>
            <div className="field-group">
              <label htmlFor="max-connections">单服务器连接数</label>
              <input id="max-connections" type="number" min={1} max={16} value={form.maxConnectionPerServer}
                onChange={(event) => update('maxConnectionPerServer', event.target.valueAsNumber)} />
            </div>
            <div className="field-group">
              <label htmlFor="download-limit">下载限速（MB/s）</label>
              <input id="download-limit" type="number" min={0} step={0.1} value={downloadMbps}
                onChange={(event) => setDownloadMbps(event.target.valueAsNumber)} />
              <p className="field-hint">0 表示不限速</p>
            </div>
            <div className="field-group">
              <label htmlFor="upload-limit">上传限速（MB/s）</label>
              <input id="upload-limit" type="number" min={0} step={0.1} value={uploadMbps}
                onChange={(event) => setUploadMbps(event.target.valueAsNumber)} />
              <p className="field-hint">0 表示不限速</p>
            </div>
          </div>
          <p className="settings-note">连接数应用于新任务。跑满高速网络需要源站支持多连接，并且磁盘持续写入速度足够。</p>
        </div>

        <div className="settings-section">
          <h3>BitTorrent</h3>
          <div className="settings-grid">
            <div className="field-group">
              <label htmlFor="seed-time">下载完成后做种（分钟）</label>
              <input id="seed-time" type="number" min={0} step={1} value={form.seedTime}
                onChange={(event) => update('seedTime', event.target.valueAsNumber)} />
              <p className="field-hint">0 表示完成后自动停止做种</p>
            </div>
            <label className="toggle-row">
              <span><strong>启用 DHT</strong><small>通过分布式节点发现更多 Peer</small></span>
              <input type="checkbox" checked={form.enableDht} onChange={(event) => update('enableDht', event.target.checked)} />
            </label>
          </div>
          <p className="settings-note">DHT 开关在下次启动应用时生效，做种时间应用于新任务。</p>
        </div>

        {error && <div className="form-errors" role="alert">{error}</div>}
        <footer className="modal-footer">
          <button type="button" className="secondary-button" onClick={onClose}>取消</button>
          <button type="submit" className="primary-button" disabled={busy}>{busy ? '保存中…' : '保存设置'}</button>
        </footer>
      </form>
    </Modal>
  );
}
