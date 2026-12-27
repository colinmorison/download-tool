import type { DownloadKind } from '../types';

export interface ParsedLink {
  uri: string;
  kind: Extract<DownloadKind, 'http' | 'magnet'>;
}

export interface LinkParseResult {
  links: ParsedLink[];
  errors: string[];
}

function validInfoHash(value: string): boolean {
  return /^[a-fA-F0-9]{40}$/.test(value) || /^[a-zA-Z2-7]{32}$/.test(value);
}

export function parseDownloadLink(value: string): ParsedLink {
  const uri = value.trim();
  if (!uri) throw new Error('链接不能为空');
  if (uri.length > 16_384) throw new Error('链接过长');

  if (/^magnet:/i.test(uri)) {
    const normalized = `magnet:${uri.slice(uri.indexOf(':') + 1)}`;
    let url: URL;
    try {
      url = new URL(normalized);
    } catch {
      throw new Error('磁力链接格式不正确');
    }
    const hasBtih = url.searchParams
      .getAll('xt')
      .some((xt) => /^urn:btih:/i.test(xt) && validInfoHash(xt.slice('urn:btih:'.length)));
    if (!hasBtih) throw new Error('磁力链接缺少有效的 BTIH 信息哈希');
    return { uri: normalized, kind: 'magnet' };
  }

  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new Error('链接格式不正确');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('仅支持 HTTP、HTTPS 和磁力链接');
  }
  if (!url.hostname) throw new Error('链接缺少主机名');
  return { uri, kind: 'http' };
}

export function parseDownloadLinks(text: string): LinkParseResult {
  const links: ParsedLink[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  text.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) return;
    try {
      const link = parseDownloadLink(line);
      if (!seen.has(link.uri)) {
        seen.add(link.uri);
        links.push(link);
      }
    } catch (error) {
      errors.push(`第 ${index + 1} 行：${error instanceof Error ? error.message : '链接无效'}`);
    }
  });

  if (!links.length && !errors.length) errors.push('请先粘贴下载链接');
  return { links, errors };
}

export function suggestFileName(uri: string): string {
  try {
    const url = new URL(uri);
    if (url.protocol === 'magnet:') return url.searchParams.get('dn') || 'BT 下载';
    const part = url.pathname.split('/').filter(Boolean).pop();
    return part ? decodeURIComponent(part) : 'download';
  } catch {
    return 'download';
  }
}
