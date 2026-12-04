import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/lib/db';
import {
  createSnapshot,
  getPersistStatus,
  listSnapshots,
  maybeAutoSnapshot,
  MAX_SNAPSHOTS,
  restoreSnapshot,
  verifySnapshot
} from '../src/lib/snapshots';
import { defaultFilter, type SavedView } from '../src/lib/filter';
import { importOffers } from '../src/lib/store';
import { makeOffer } from './factory';

function makeView(id: string, name: string): SavedView {
  return {
    id,
    name,
    filter: { ...defaultFilter(), claim: ['open'] },
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z'
  };
}

beforeEach(async () => {
  await db.offers.clear();
  await db.views.clear();
  await db.ops.clear();
  await db.snapshots.clear();
  await db.meta.clear();
});

describe('快照恢复演练', () => {
  it('演练 1：创建快照带 SHA-256，回读校验通过', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    await db.views.put(makeView('v1', '学生'));

    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    expect(snapshot.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await verifySnapshot(snapshot)).toBe(true);

    const payload = JSON.parse(snapshot.payload) as { offers: unknown[]; views: unknown[] };
    expect(payload.offers).toHaveLength(1);
    expect(payload.views).toHaveLength(1);
  });

  it('演练 2：篡改内容后校验失败，恢复被拒绝', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    await db.snapshots.put({ ...snapshot, payload: snapshot.payload.replace('wiro', 'evil') });

    const tampered = await db.snapshots.get(snapshot.id);
    expect(tampered).toBeTruthy();
    expect(await verifySnapshot(tampered!)).toBe(false);
    await expect(restoreSnapshot(snapshot.id)).rejects.toThrow('校验失败');
    expect((await db.offers.get('o1'))?.provider).toBe('wiro');
  });

  it('演练 3：只保留最新 7 份', async () => {
    for (let day = 10; day <= 18; day++) {
      await createSnapshot('manual', `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z`);
    }
    const rows = await listSnapshots();
    expect(rows).toHaveLength(MAX_SNAPSHOTS);
    expect(rows[0].createdAt).toBe('2026-11-18T00:00:00.000Z');
    expect(rows[rows.length - 1].createdAt).toBe('2026-11-12T00:00:00.000Z');
  });

  it('演练 4：恢复后用快照内容替换当前记录与视图', async () => {
    await db.offers.put(makeOffer({ id: 'o1', title: '快照内' }));
    await db.views.put(makeView('v1', '快照视图'));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await db.offers.put(makeOffer({ id: 'o2', title: '后来新增' }));
    await db.views.put(makeView('v2', '后来视图'));

    const result = await restoreSnapshot(snapshot.id);
    expect(result).toEqual({ offers: 1, views: 1 });
    // 存活记录回到快照内容；快照后新增的记录以墓碑保留，删除意图才能同步出去。
    const rows = await db.offers.toArray();
    expect(rows.filter((offer) => !offer.deletedAt).map((offer) => offer.id)).toEqual(['o1']);
    expect(rows.find((offer) => offer.id === 'o2')?.deletedAt).toBeTruthy();
    expect((await db.views.toArray()).map((view) => view.id)).toEqual(['v1']);
  });

  it('演练 5：清空本地后可从快照完整恢复', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    await db.views.put(makeView('v1', '学生'));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await db.offers.clear();
    await db.views.clear();
    await db.ops.clear();

    const result = await restoreSnapshot(snapshot.id);
    expect(result.offers).toBe(1);
    expect(result.views).toBe(1);
    expect(await db.offers.get('o1')).toBeTruthy();
    expect(await db.views.get('v1')).toBeTruthy();
  });

  it('演练 6：空库快照默认拒绝恢复，撤销导入时允许清空', async () => {
    const empty = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    await db.offers.put(makeOffer({ id: 'o1' }));

    await expect(restoreSnapshot(empty.id)).rejects.toThrow('内容为空');
    const result = await restoreSnapshot(empty.id, { allowEmpty: true });
    expect(result).toEqual({ offers: 0, views: 0 });
    // 记录以墓碑保留（供同步删除），界面上（load 过滤墓碑后）为空。
    expect(await db.offers.filter((offer) => !offer.deletedAt).count()).toBe(0);
    expect((await db.offers.get('o1'))?.deletedAt).toBeTruthy();
  });
});

describe('恢复快照与视图墓碑', () => {
  it('恢复视图时清掉它的删除标记，否则下次同步会按墓碑再删一次', async () => {
    await db.views.put(makeView('v1', '学生'));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    // 快照之后才有 v2；随后 v1、v2 都被删掉
    await db.views.put(makeView('v2', '备用'));
    for (const id of ['v1', 'v2']) {
      await db.views.delete(id);
      await db.ops.put({
        opId: `del-${id}`,
        clientId: 'c1',
        ts: '2026-11-29T01:00:00.000Z',
        type: 'delete',
        entity: 'view',
        recordId: id
      });
    }

    await restoreSnapshot(snapshot.id);

    expect((await db.views.get('v1'))?.name).toBe('学生');
    expect(await db.views.get('v2')).toBeUndefined();
    const deleteOps = await db.ops
      .filter((op) => op.entity === 'view' && op.type === 'delete')
      .toArray();
    expect(deleteOps.map((op) => op.recordId)).toEqual(['v2']);
  });

  it('非 ISO 的旧墓碑早于视图更新时会补写新墓碑', async () => {
    await db.views.put(makeView('v1', '2026-11-01T00:00:00.000Z'));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await db.views.put({ ...makeView('v2', '备用'), updatedAt: '2026-03-01T00:00:00.000Z' });
    await db.ops.put({
      opId: 'del-v2',
      clientId: 'c1',
      ts: '2026/02/01',
      type: 'delete',
      entity: 'view',
      recordId: 'v2'
    });

    await restoreSnapshot(snapshot.id);

    const ops = (await db.ops.toArray()).filter(
      (op) => op.entity === 'view' && op.type === 'delete' && op.recordId === 'v2'
    );
    // 修复前 '2026/02/01' 按字符串大于 '2026-03-01T…'，误判为已覆盖而跳过补写。
    expect(ops).toHaveLength(2);
    const newest = ops.map((op) => Date.parse(op.ts)).reduce((a, b) => (b > a ? b : a), 0);
    expect(newest).toBeGreaterThan(Date.parse('2026-03-01T00:00:00.000Z'));
  });

  it('非 ISO 的旧墓碑晚于视图更新时不会重复写', async () => {
    await db.views.put(makeView('v1', '2026-11-01T00:00:00.000Z'));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await db.views.put({ ...makeView('v2', '备用'), updatedAt: '2026-04-01T00:00:00.000Z' });
    await db.ops.put({
      opId: 'del-v2b',
      clientId: 'c1',
      ts: '05/01/2026',
      type: 'delete',
      entity: 'view',
      recordId: 'v2'
    });

    await restoreSnapshot(snapshot.id);

    const ops = (await db.ops.toArray()).filter(
      (op) => op.entity === 'view' && op.type === 'delete' && op.recordId === 'v2'
    );
    // 修复前 '05/01/2026' 按字符串小于 '2026-04-01T…'，会多写一条。
    expect(ops).toHaveLength(1);
  });
});

describe('恢复快照的跨标签页通知', () => {
  it('恢复后广播变更，让其他标签页重新读库', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    const bus = new BroadcastChannel('cyber-egg-memo-tab');
    const message = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('没有收到跨标签页广播')), 1000);
      bus.addEventListener('message', (event) => {
        clearTimeout(timer);
        resolve(String(event.data));
      });
    });

    try {
      await restoreSnapshot(snapshot.id);
      expect(await message).toBe('changed');
    } finally {
      bus.close();
    }
  });
});

describe('导入后撤销', () => {
  it('恢复导入前快照：存活记录一致，导入记录以墓碑保留', async () => {
    await db.offers.put(makeOffer({ id: 'o1', title: '原有记录' }));
    await db.offers.put(
      makeOffer({ id: 'dead', title: '已删除记录', deletedAt: '2026-11-01T00:00:00.000Z' })
    );
    const snapshot = await createSnapshot('manual');

    await importOffers([makeOffer({ id: 'n1', title: '导入记录' })], 'skip');
    expect((await db.offers.toArray()).map((row) => row.id).sort()).toEqual(['dead', 'n1', 'o1']);

    await restoreSnapshot(snapshot.id, { allowEmpty: true });

    const rows = await db.offers.toArray();
    expect(rows.filter((row) => !row.deletedAt).map((row) => row.id)).toEqual(['o1']);
    expect(rows.find((row) => row.id === 'dead')?.deletedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(rows.find((row) => row.id === 'o1')?.title).toBe('原有记录');
    // 导入记录必须以墓碑留下，否则下一次同步会把它从远端拉回，撤销失效。
    expect(rows.find((row) => row.id === 'n1')?.deletedAt).toBeTruthy();
  });
});

describe('自动快照节流', () => {
  it('空库不建自动快照', async () => {
    expect(await maybeAutoSnapshot(12)).toBeNull();
    expect(await db.snapshots.count()).toBe(0);
  });

  it('有数据且从未快照过时建一份 auto 快照', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    const snap = await maybeAutoSnapshot(12);
    expect(snap?.kind).toBe('auto');
    expect(await db.snapshots.count()).toBe(1);
    const meta = await db.meta.get('lastSnapshotAt');
    expect(meta?.value).toBe(snap?.createdAt);
  });

  it('12 小时内不重复建，超过后才再建', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    const first = await maybeAutoSnapshot(12);
    expect(first).not.toBeNull();

    expect(await maybeAutoSnapshot(12)).toBeNull();

    const stale = new Date(Date.now() - 13 * 3_600_000).toISOString();
    await db.meta.put({ key: 'lastSnapshotAt', value: stale });
    expect(await maybeAutoSnapshot(12)).not.toBeNull();
    expect(await db.snapshots.count()).toBe(2);
  });
});

describe('持久化存储状态', () => {
  it('浏览器不提供 storage.persist 时返回 unsupported', async () => {
    vi.stubGlobal('navigator', {});
    try {
      expect(await getPersistStatus()).toBe('unsupported');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('已授予持久化时返回 granted', async () => {
    vi.stubGlobal('navigator', {
      storage: { persist: async () => true, persisted: async () => true }
    });
    try {
      expect(await getPersistStatus()).toBe('granted');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('快照恢复的安全边界', () => {
  it('只有墓碑的快照默认拒绝恢复，不清空当前存活数据', async () => {
    await db.offers.put(
      makeOffer({ id: 'gone', deletedAt: '2026-11-01T00:00:00.000Z' })
    );
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await db.offers.put(makeOffer({ id: 'live', title: '当前数据' }));

    // 修复前按行数判空，墓碑让保护失效，恢复会把 live 清掉再写回墓碑。
    await expect(restoreSnapshot(snapshot.id)).rejects.toThrow('内容为空');
    expect((await db.offers.get('live'))?.title).toBe('当前数据');
  });

  it('只有墓碑时不建自动快照', async () => {
    await db.offers.put(
      makeOffer({ id: 'gone', deletedAt: '2026-11-01T00:00:00.000Z' })
    );

    expect(await maybeAutoSnapshot(12)).toBeNull();
    expect(await db.snapshots.count()).toBe(0);
  });

  it('哈希正确但含无法解析的行时拒绝恢复，不静默丢记录', async () => {
    await db.offers.put({ ...makeOffer({ id: 'raw' }), provider: '' });
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    expect(await verifySnapshot(snapshot)).toBe(true);

    await db.offers.clear();
    await db.offers.put(makeOffer({ id: 'live', title: '当前数据' }));

    // 修复前 parseBackup 丢弃非法行后继续恢复，等于用 0 条记录覆盖当前库。
    await expect(restoreSnapshot(snapshot.id)).rejects.toThrow('无法解析');
    expect((await db.offers.get('live'))?.title).toBe('当前数据');
  });

  it('哈希正确但含非法视图时也拒绝恢复，本地视图不被删', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    // 名字为空的行会被 coerceView 丢弃；此前不计入 skipped，恢复照常清库。
    await db.views.put({ ...makeView('bad', '学生'), name: '   ' });
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await db.views.clear();
    await db.views.put(makeView('v1', '当前视图'));

    await expect(restoreSnapshot(snapshot.id)).rejects.toThrow('无法解析');
    expect((await db.views.get('v1'))?.name).toBe('当前视图');
  });
});

describe('快照恢复与同步的一致性', () => {
  it('快照外的记录改写成墓碑并写 delete op，同步不会把它们拉回', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    await db.views.put(makeView('v1', '学生'));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await db.offers.put(makeOffer({ id: 'n1', title: '快照后新增' }));
    await db.views.put(makeView('v2', '快照后视图'));

    await restoreSnapshot(snapshot.id);

    const n1 = await db.offers.get('n1');
    expect(n1?.deletedAt).toBeTruthy();
    const ops = await db.ops.toArray();
    expect(
      ops.some((op) => op.entity === 'offer' && op.type === 'delete' && op.recordId === 'n1')
    ).toBe(true);
    expect(
      ops.some((op) => op.entity === 'view' && op.type === 'delete' && op.recordId === 'v2')
    ).toBe(true);
    expect(await db.views.get('v2')).toBeUndefined();
  });

  it('恢复的存活记录 bump updatedAt/rev 并写 restore op，远端旧墓碑不再胜出', async () => {
    await db.offers.put(
      makeOffer({ id: 'o1', rev: 2, updatedAt: '2026-11-01T00:00:00.000Z' })
    );
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    await db.offers.put(
      makeOffer({
        id: 'o1',
        deletedAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        rev: 5
      })
    );

    await restoreSnapshot(snapshot.id);

    const row = await db.offers.get('o1');
    expect(row?.deletedAt).toBeUndefined();
    expect(row?.rev).toBe(6);
    // 恢复后的时间必须晚于远端墓碑，否则 isNewerOffer 会判远端胜出、记录再次被删。
    expect(Date.parse(row!.updatedAt)).toBeGreaterThan(Date.parse('2026-12-01T00:00:00.000Z'));
    const ops = await db.ops.toArray();
    expect(
      ops.some((op) => op.entity === 'offer' && op.type === 'restore' && op.recordId === 'o1')
    ).toBe(true);
  });

  it('恢复的视图 bump updatedAt 并写 create op', async () => {
    await db.views.put(makeView('v1', '2026-11-01T00:00:00.000Z'));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    await db.views.delete('v1');
    await db.ops.put({
      opId: 'del-v1',
      clientId: 'c1',
      ts: '2026-12-01T00:00:00.000Z',
      type: 'delete',
      entity: 'view',
      recordId: 'v1'
    });

    await restoreSnapshot(snapshot.id);

    const view = await db.views.get('v1');
    expect(view).toBeTruthy();
    expect(Date.parse(view!.updatedAt)).toBeGreaterThan(Date.parse('2026-12-01T00:00:00.000Z'));
    const ops = await db.ops.toArray();
    expect(
      ops.some((op) => op.entity === 'view' && op.type === 'create' && op.recordId === 'v1')
    ).toBe(true);
  });

  it('快照外的未来时间戳记录：墓碑时间也要越过它', async () => {
    await db.offers.put(makeOffer({ id: 'o1' }));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    await db.offers.put(makeOffer({ id: 'future', updatedAt: '2099-01-01T00:00:00.000Z' }));

    await restoreSnapshot(snapshot.id);

    const tomb = await db.offers.get('future');
    expect(tomb?.deletedAt).toBeTruthy();
    // 修复前墓碑用真实 now（2026），比行本身 2099 旧，下次同步会被远端复活。
    expect(Date.parse(tomb!.deletedAt!)).toBeGreaterThan(Date.parse('2099-01-01T00:00:00.000Z'));
  });

  it('快照内的未来时间戳记录恢复后会被推到未来之上', async () => {
    await db.offers.put(makeOffer({ id: 'o1', updatedAt: '2099-01-01T00:00:00.000Z' }));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await restoreSnapshot(snapshot.id);

    const row = await db.offers.get('o1');
    expect(Date.parse(row!.updatedAt)).toBeGreaterThan(Date.parse('2099-01-01T00:00:00.000Z'));
  });
});

describe('恢复时间越过所有未来时间戳', () => {
  it('快照内的未来视图恢复后 updatedAt 越过未来', async () => {
    await db.views.put({
      ...makeView('v1', '学生'),
      updatedAt: '2099-01-01T00:00:00.000Z'
    });
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await restoreSnapshot(snapshot.id);

    const view = await db.views.get('v1');
    expect(Date.parse(view!.updatedAt)).toBeGreaterThan(Date.parse('2099-01-01T00:00:00.000Z'));
  });

  it('op.ts 为未来时，恢复写入也越过它', async () => {
    await db.views.put(makeView('v1', '学生'));
    await db.ops.put({
      opId: 'future-op',
      clientId: 'c1',
      ts: '2099-01-01T00:00:00.000Z',
      type: 'delete',
      entity: 'view',
      recordId: 'other'
    });
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');

    await restoreSnapshot(snapshot.id);

    const view = await db.views.get('v1');
    expect(Date.parse(view!.updatedAt)).toBeGreaterThan(Date.parse('2099-01-01T00:00:00.000Z'));
  });

  it('allowEmpty 恢复空快照时，未来记录的墓碑越过未来', async () => {
    const empty = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    await db.offers.put(makeOffer({ id: 'f', updatedAt: '2099-01-01T00:00:00.000Z' }));

    await restoreSnapshot(empty.id, { allowEmpty: true });

    const tomb = await db.offers.get('f');
    expect(tomb?.deletedAt).toBeTruthy();
    expect(Date.parse(tomb!.deletedAt!)).toBeGreaterThan(Date.parse('2099-01-01T00:00:00.000Z'));
  });
});
