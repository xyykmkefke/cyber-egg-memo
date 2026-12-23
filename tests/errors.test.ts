import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { errorText } from '../src/lib/errors';
import { batchClaim, saveOffer } from '../src/lib/store';
import { makeOffer } from './factory';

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

describe('真实写路径的配额错误', () => {
  beforeEach(async () => {
    await db.offers.clear();
    await db.views.clear();
    await db.ops.clear();
    await db.meta.clear();
  });

  function mockQuotaOnPut(): () => void {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      const error = new Error('The quota has been exceeded.');
      error.name = 'QuotaExceededError';
      throw error;
    } as typeof original;
    return () => {
      IDBObjectStore.prototype.put = original;
    };
  }

  it('saveOffer 写入配额不足时抛出可被 errorText 识别的 QuotaExceededError', async () => {
    const restore = mockQuotaOnPut();
    try {
      let caught: unknown;
      try {
        await saveOffer(makeOffer({ id: 'q1' }));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).name).toBe('QuotaExceededError');
      expect(errorText(caught)).toContain('本地存储已满');
      expect(await db.offers.count()).toBe(0);
    } finally {
      restore();
    }
  });

  it('批量写入配额不足时整批失败', async () => {
    await db.offers.put(makeOffer({ id: 'q2', updatedAt: '2026-11-01T00:00:00Z' }));
    const restore = mockQuotaOnPut();
    try {
      await expect(batchClaim(['q2'])).rejects.toMatchObject({ name: 'QuotaExceededError' });
      expect((await db.offers.get('q2'))?.status).toBe('unclaimed');
    } finally {
      restore();
    }
  });
});
