import { describe, expect, it } from 'vitest';
import { formatBytes, formatEta, formatMbps, formatSpeed, progressPercent, splitSavePath } from './format';

describe('下载数据格式化', () => {
  it('格式化字节、速度和 Mbps', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(formatSpeed(250 * 1024 * 1024)).toBe('250 MB/s');
    expect(formatMbps(250_000_000)).toBe('2000.0 Mbps');
  });

  it('计算进度和剩余时间', () => {
    expect(progressPercent(50, 100)).toBe(50);
    expect(progressPercent(200, 100)).toBe(100);
    expect(progressPercent(0, 0)).toBe(0);
    expect(formatEta(100, 0, 10)).toBe('10 秒');
    expect(formatEta(100, 0, 0)).toBe('--');
  });

  it('拆分 macOS 和 Windows 另存为路径', () => {
    expect(splitSavePath('/Users/test/file.zip')).toEqual({ directory: '/Users/test', fileName: 'file.zip' });
    expect(splitSavePath('/file.zip')).toEqual({ directory: '/', fileName: 'file.zip' });
    expect(splitSavePath('C:\\Users\\test\\file.zip')).toEqual({ directory: 'C:\\Users\\test', fileName: 'file.zip' });
    expect(splitSavePath('C:\\file.zip')).toEqual({ directory: 'C:\\', fileName: 'file.zip' });
  });
});
