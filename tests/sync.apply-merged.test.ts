import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { defaultFilter, type SavedView } from '../src/lib/filter';
import { applyMerged, type SyncPayload } from '../src/lib/sync';
import type { Offer } from '../src/lib/types';
import { makeOffer } from './factory';

/** 独立连接代表「另一标签页」，与主连接共享同一个 fake-indexeddb 数据库。 */
function otherTab(): Dexie {
  const other = new Dexie('cyber-egg-memo');
  other.version(1).stores({
    offers: 'id, provider, updatedAt, deletedAt',
    ops: 'opId, ts, recordId',
    snapshots: 'id, createdAt',
    meta: 'key'
  });
  other.version(2).stores({
    offers: 'id, provider, updatedAt, deletedAt',
    ops: 'opId, ts, recordId',
    snapshots: 'id, createdAt',
    meta: 'key',
    views: 'id, name, updatedAt'
  });
  return other;
}

function payload(offers: Offer[], views: SavedView[]): SyncPayload {
  return {
    app: 'cyber-egg-memo',
    schemaVersion: 2,
    exportedAt: '2026-11-29T00:00:00.000Z',
    offers,
    views,
    viewDeletes: {}
  };
}

const OLD = '2026-11-01T00:00:00.000Z';
const NEWER = '2026-11-02T00:00:00.000Z';

function makeView(id: string, name: string, updatedAt: string): SavedView {
  return { id, name, filter: defaultFilter(), createdAt: OLD, updatedAt };
}

beforeEach(async () => {
  await db.offers.clear();
  await db.views.clear();
  await db.ops.clear();
  await db.snapshots.clear();
  await db.meta.clear();
});

describe('applyMerged 使用事务内合并基准', () => {
  it('offers：另一标签页在快照之后写入的更新记录不被旧 merged 覆盖', async () => {
    const other = otherTab();
    await other.open();

    const pending = applyMerged(
      payload([makeOffer({ id: 'o1', title: '旧 merged 版本', updatedAt: OLD, clientId: 'dev-a' })], [])
    );
    // 快照读取之后、事务比较之前，另一标签页写入更新版本。
    await other.table('offers').put(
      makeOffer({ id: 'o1', title: '另一标签页新版本', updatedAt: NEWER, clientId: 'dev-b' })
    );
    await pending;

    const row = await db.offers.get('o1');
    expect(row?.updatedAt).toBe(NEWER);
    expect(row?.title).toBe('另一标签页新版本');
    await other.close();
  });

  it('views：另一标签页在快照之后写入的更新视图不被旧 merged 覆盖', async () => {
    const other = otherTab();
    await other.open();

    const pending = applyMerged(payload([], [makeView('v1', '旧 merged 视图', OLD)]));
    await other.table('views').put(makeView('v1', '另一标签页新视图', NEWER));
    await pending;

    const row = await db.views.get('v1');
    expect(row?.updatedAt).toBe(NEWER);
    expect(row?.name).toBe('另一标签页新视图');
    await other.close();
  });
});