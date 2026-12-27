import { open, save } from '@tauri-apps/plugin-dialog';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { Settings } from '../types';
import { api } from '../lib/api';
import { baseName, splitSavePath } from '../lib/format';
import { parseDownloadLinks, suggestFileName } from '../lib/links';
import { Modal } from './Modal';

interface AddDownloadDialogProps {
  settings: Settings;
  onClose: () => void;
  onAdded: () => Promise<void>;
}

export function AddDownloadDialog({ settings, onClose, onAdded }: AddDownloadDialogProps) {
  const [mode, setMode] = useState<'links' | 'torrent'>('links');
  const [text, setText] = useState('');
  const [torrentPath, setTorrentPath] = useState('');
  const [directory, setDirectory] = useState(settings.downloadDir);
  const [savePath, setSavePath] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => parseDownloadLinks(text), [text]);
  const singleHttp = parsed.links.length === 1 && parsed.links[0].kind === 'http';

  useEffect(() => {
    let active = true;
    readText().then((clipboard) => {
      if (!active || !clipboard) return;
      const result = parseDownloadLinks(clipboard);
      if (result.links.length && !result.errors.length) {
        setText((current) => current.trim() ? current : clipboard.trim());
      }
    }).catch(() => {
      // 自动填充失败时仍可使用系统粘贴快捷键或“剪贴板”按钮。
    });
    return () => { active = false; };
  }, []);

  async function chooseDirectory() {
    const selected = await open({ directory: true, multiple: false, defaultPath: directory });
    if (typeof selected === 'string') {
      setDirectory(selected);
      setSavePath('');
    }
  }

  async function chooseSavePath() {
    const name = parsed.links[0] ? suggestFileName(parsed.links[0].uri) : 'download';
    const selected = await save({ defaultPath: savePath || `${directory}/${name}` });
    if (selected) {
      setSavePath(selected);
      const parts = splitSavePath(selected);
      if (parts.directory) setDirectory(parts.directory);
    }
  }

  async function chooseTorrent() {
    const selected = await open({
      multiple: false,
      filters: [{ name: 'BitTorrent 种子', extensions: ['torrent'] }],
    });
    if (typeof selected === 'string') setTorrentPath(selected);
  }

  async function pasteClipboard() {
    try {
      const clipboard = await readText();
      if (!clipboard.trim()) throw new Error('剪贴板中没有文本');
      setText(clipboard.trim());
      setErrors([]);
    } catch (error) {
      setErrors([error instanceof Error ? error.message : '无法读取剪贴板，请使用系统粘贴快捷键']);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!directory) {
      setErrors(['请选择下载位置']);
      return;
    }
    setBusy(true);
    setErrors([]);
    try {
      if (mode === 'torrent') {
        if (!torrentPath) throw new Error('请选择 .torrent 文件');
        await api.addTorrentDownload(torrentPath, directory);
      } else {
        if (parsed.errors.length || !parsed.links.length) {
          setErrors(parsed.errors);
          return;
        }
        let fileName: string | undefined;
        if (singleHttp && savePath) fileName = splitSavePath(savePath).fileName;
        await api.addUriDownloads(parsed.links.map((link) => link.uri), directory, fileName);
      }
      await onAdded();
      onClose();
    } catch (error) {
      setErrors([typeof error === 'string' ? error : error instanceof Error ? error.message : '添加下载失败']);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="新建下载"
      description="粘贴链接或选择种子，下载位置可为本次任务单独设置。"
      onClose={onClose}
      className="add-download-modal"
    >
      <form onSubmit={submit}>
        <div className="segmented" aria-label="下载类型">
          <button type="button" className={mode === 'links' ? 'selected' : ''} onClick={() => setMode('links')}>下载链接</button>
          <button type="button" className={mode === 'torrent' ? 'selected' : ''} onClick={() => setMode('torrent')}>Torrent 文件</button>
        </div>

        {mode === 'links' ? (
          <div className="field-group">
            <div className="field-label-row">
              <label htmlFor="download-links">下载链接</label>
              <button type="button" className="text-button" onClick={pasteClipboard}>从剪贴板粘贴</button>
            </div>
            <textarea
              id="download-links"
              autoFocus
              spellCheck={false}
              value={text}
              onChange={(event) => { setText(event.target.value); setSavePath(''); }}
              placeholder={'每行一个链接，支持批量添加\nhttps://example.com/file.zip\nmagnet:?xt=urn:btih:...'}
              rows={6}
            />
            <p className="field-hint">支持 HTTP、HTTPS 和磁力链接。仅在打开窗口或点击粘贴时读取剪贴板。</p>
          </div>
        ) : (
          <div className="field-group">
            <span className="field-label">Torrent 文件</span>
            <button type="button" className="file-picker" onClick={chooseTorrent}>
              <span className="file-picker-icon">BT</span>
              <span>{torrentPath ? baseName(torrentPath) : '选择 .torrent 文件'}</span>
              <span className="picker-action">浏览</span>
            </button>
          </div>
        )}

        <div className="field-group">
          <div className="field-label-row">
            <label htmlFor="download-directory">保存到</label>
            {singleHttp && mode === 'links' && (
              <button type="button" className="text-button" onClick={chooseSavePath}>另存为…</button>
            )}
          </div>
          <div className="directory-control">
            <input id="download-directory" value={savePath || directory} readOnly aria-label="保存位置" />
            <button type="button" className="secondary-button" onClick={chooseDirectory}>选择目录</button>
          </div>
        </div>

        {errors.length > 0 && (
          <div className="form-errors" role="alert">
            {errors.map((error) => <div key={error}>{error}</div>)}
          </div>
        )}

        <footer className="modal-footer">
          <button type="button" className="secondary-button" onClick={onClose}>取消</button>
          <button type="submit" className="primary-button" disabled={busy}>
            {busy ? '正在添加…' : mode === 'torrent' ? '开始 BT 下载' : `开始下载${parsed.links.length > 1 ? ` (${parsed.links.length})` : ''}`}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
