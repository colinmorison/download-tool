import { describe, expect, it } from 'vitest';
import { parseDownloadLink, parseDownloadLinks, suggestFileName } from './links';

const HASH = '0123456789012345678901234567890123456789';

describe('下载链接解析', () => {
  it('接受 HTTP 和 HTTPS 并保留原始签名参数', () => {
    const uri = 'https://example.com/file.zip?token=a%2Fb&x=1';
    expect(parseDownloadLink(uri)).toEqual({ uri, kind: 'http' });
  });

  it('接受大小写不同的磁力协议、十六进制和 Base32 BTIH', () => {
    expect(parseDownloadLink(`MAGNET:?xt=urn:btih:${HASH}`).kind).toBe('magnet');
    expect(parseDownloadLink('magnet:?xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ234567').kind).toBe('magnet');
  });

  it('拒绝危险协议和无效磁力哈希', () => {
    expect(() => parseDownloadLink('file:///etc/passwd')).toThrow('仅支持');
    expect(() => parseDownloadLink('javascript:alert(1)')).toThrow('仅支持');
    expect(() => parseDownloadLink('magnet:?dn=no-hash')).toThrow('BTIH');
    expect(() => parseDownloadLink('magnet:?xt=urn:btih:bad')).toThrow('BTIH');
  });

  it('解析多行、去重并报告准确行号', () => {
    const result = parseDownloadLinks(`\nhttps://example.com/a\nhttps://example.com/a\ninvalid\nmagnet:?xt=urn:btih:${HASH}`);
    expect(result.links).toHaveLength(2);
    expect(result.errors).toEqual(['第 4 行：链接格式不正确']);
  });

  it('提取 URL 与磁力显示名称', () => {
    expect(suggestFileName('https://example.com/%E6%8A%A5%E5%91%8A.zip')).toBe('报告.zip');
    expect(suggestFileName(`magnet:?xt=urn:btih:${HASH}&dn=Example`)).toBe('Example');
  });
});
