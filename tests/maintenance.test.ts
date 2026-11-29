import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { compactOps, getStorageStats } from '../src/lib/maintenance';
import { defaultFilter, type SavedView } from '../src/lib/filter';
import { makeOffer } from './factory';
import type { OpLog } from '../src/lib/types';

function makeView(id: string): SavedView {
  return {
    id,
    name: '学生',
    filter: { ...defaultFilter(), claim: ['open'] },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z'
  };
}

function makeOp(
  opId: string,
  ts: string,
  entity: 'offer' | 'view',
  type: OpLog['type']
): OpLog {
  return { opId, clientId: 'dev-a', ts, type, entity, recordId: `${entity}-1` };
}

beforeEach(async () => {
  await db.offers.clear();
  await db.views.clear();
  await db.ops.clear();
  await db.snapshots.clear();
  await db.meta.clear();
});

describe('本地存储维护', () => {
  it('统计记录、墓碑、视图、日志与快照', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    await db.offers.put(
      makeOffer({ id: 'o2', deletedAt: '2026-11-20T00:00:00.000Z' })
    );
    await db.views.put(makeView('v1'));
    await db.ops.put(makeOp('op1', '2026-11-20T00:00:00.000Z', 'offer', 'update'));
    await db.snapshots.put({
      id: 's1',
      createdAt: '2026-11-20T00:00:00.000Z',
      schemaVersion: 2,
      payload: '{}',
      kind: 'manual'
    });

    const stats = await getStorageStats();
    expect(stats).toMatchObject({
      offers: 1,
      tombstones: 1,
      views: 1,
      ops: 1,
      snapshots: 1
    });
  });

  it('压缩旧日志但保留视图删除记录', async () => {
    const now = new Date('2026-11-29T00:00:00.000Z');
    await db.ops.put(makeOp('old-update', '2026-10-01T00:00:00.000Z', 'offer', 'update'));
    await db.ops.put(makeOp('old-view-delete', '2026-01-01T00:00:00.000Z', 'view', 'delete'));
    await db.ops.put(makeOp('recent-update', '2026-11-20T00:00:00.000Z', 'offer', 'update'));

    const result = await compactOps(30, now);
    expect(result).toEqual({ removed: 1, kept: 2 });

    const ids = (await db.ops.toArray()).map((op) => op.opId).sort();
    expect(ids).toEqual(['old-view-delete', 'recent-update']);
  });
});
