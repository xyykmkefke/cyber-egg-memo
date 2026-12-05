import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { MIGRATIONS, pendingMigrations, runMigrations } from '../src/lib/migrations';
import { SCHEMA_VERSION } from '../src/lib/types';

beforeEach(async () => {
  await db.meta.clear();
});

describe('迁移框架', () => {
  it('全新数据从 1 升到当前版本', async () => {
    const applied = await runMigrations();
    expect(applied).toBe(1);
    expect((await db.meta.get('schemaVersion'))?.value).toBe(SCHEMA_VERSION);
  });

  it('重复运行不再迁移', async () => {
    await runMigrations();
    expect(await runMigrations()).toBe(0);
  });

  it('已是当前版本时直接返回', async () => {
    await db.meta.put({ key: 'schemaVersion', value: SCHEMA_VERSION });
    expect(await runMigrations()).toBe(0);
  });

  it('本地版本高于应用版本时报错而不是降级', async () => {
    await db.meta.put({ key: 'schemaVersion', value: 99 });
    await expect(runMigrations()).rejects.toThrow('高于');
  });

  it('版本号低于迁移链起点时报错而不是静默写回', async () => {
    await db.meta.put({ key: 'schemaVersion', value: 0 });

    await expect(runMigrations()).rejects.toThrow('迁移');

    expect((await db.meta.get('schemaVersion'))?.value).toBe(0);
  });

  it('迁移链连续且覆盖到当前版本', () => {
    for (let i = 1; i < MIGRATIONS.length; i++) {
      expect(MIGRATIONS[i].from).toBe(MIGRATIONS[i - 1].to);
    }
    expect(pendingMigrations(1).map((step) => step.to)).toContain(SCHEMA_VERSION);
  });
});
