import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { batchSetVerified, clearAllData, getBackupStatus, markExported, restoreOffers } from '../src/lib/store';
import { defaultFilter, type SavedView } from '../src/lib/filter';
import { makeOffer } from './factory';

function makeView(id: string): SavedView {
  return {
    id,
    name: '学生',
    filter: { ...defaultFilter(), claim: ['open'] },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z'
  };
}

beforeEach(async () => {
  await db.offers.clear();
  await db.views.clear();
  await db.ops.clear();
  await db.meta.clear();
});

describe('撤销与清空', () => {
  it('restoreOffers 清除墓碑并推进 rev', async () => {
    const deleted = makeOffer({
      id: 'o1',
      title: '被删',
      deletedAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
      rev: 3
    });
    await db.offers.put(deleted);

    await restoreOffers([deleted]);

    const restored = await db.offers.get('o1');
    expect(restored?.deletedAt).toBeUndefined();
    expect(restored?.rev).toBe(4);
    const ops = await db.ops.toArray();
    expect(ops.some((op) => op.type === 'restore' && op.recordId === 'o1')).toBe(true);
  });

  it('clearAllData 留下记录墓碑与视图删除痕迹', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    await db.offers.put(makeOffer({ id: 'o2' }));
    await db.views.put(makeView('v1'));

    const result = await clearAllData();

    expect(result).toEqual({ offers: 2, views: 1 });
    expect((await db.offers.get('o1'))?.deletedAt).toBeTruthy();
    expect((await db.offers.get('o2'))?.deletedAt).toBeTruthy();
    expect(await db.views.get('v1')).toBeUndefined();
    const ops = await db.ops.toArray();
    expect(ops.filter((op) => op.entity === 'offer' && op.type === 'delete')).toHaveLength(2);
    expect(ops.filter((op) => op.entity === 'view' && op.type === 'delete')).toHaveLength(1);
  });

  it('batchSetVerified 写入核实日期', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    await batchSetVerified(['o1'], '2026-11-29');
    expect((await db.offers.get('o1'))?.verifiedAt).toBe('2026-11-29');
  });

  it('备份状态统计导出后的操作数', async () => {
    await db.ops.put({
      opId: 'op1',
      clientId: 'dev-a',
      ts: '2026-11-29T00:00:00.000Z',
      type: 'update',
      entity: 'offer',
      recordId: 'o1'
    });

    expect((await getBackupStatus()).pending).toBe(1);
    await markExported();
    expect((await getBackupStatus()).pending).toBe(0);
  });
});
