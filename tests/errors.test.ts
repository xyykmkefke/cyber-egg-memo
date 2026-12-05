import { describe, expect, it } from 'vitest';
import { errorText } from '../src/lib/errors';

describe('错误提示', () => {
  it('按 name 识别 Dexie 包装的配额错误', () => {
    // Dexie 的 rejectionMapper 会包成 DexieError，name 保留但不再是 DOMException。
    const quota = new Error('The quota has been exceeded.');
    quota.name = 'QuotaExceededError';
    expect(errorText(quota)).toContain('本地存储已满');
  });

  it('隐私模式禁存储时给中文提示', () => {
    const denied = new Error('The operation is insecure.');
    denied.name = 'SecurityError';
    expect(errorText(denied)).toContain('隐私模式');
  });

  it('普通错误保留原 message，空 message 用兜底文案', () => {
    expect(errorText(new Error('boom'))).toBe('boom');
    expect(errorText(new Error(''))).toContain('未知错误');
    expect(errorText('plain')).toBe('plain');
  });
});
