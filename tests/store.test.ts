import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { db } from '../src/lib/db';
import {
  batchAddTags,
  batchClaim,
  batchSetStatus,
  batchSetVerified,
  clearAllData,
  getBackupStatus,
  getDefaultViewId,
  importOffers,
  load,
  loadViews,
  markClaimed,
  markExported,
  normalizeProviders,
  offers,
  renameView,
  restoreOffers,
  restoreView,
  saveOffer,
  savedViews,
  setDefaultView
} from '../src/lib/store';
import { defaultFilter, applyFilter, type SavedView } from '../src/lib/filter';
import { parseBackup } from '../src/lib/transfer';
import { earliestDeadline, holdingState, isGrantExpired } from '../src/lib/status';
import { todayISO } from '../src/lib/dates';
import { formatAmount } from '../src/lib/labels';
import type { Offer } from '../src/lib/types';
import { makeOffer } from './factory';

function makeView(id: string, name = '学生'): SavedView {
  return {
    id,
    name,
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

describe('视图管理', () => {
  it('renameView 更新名称并记录 op', async () => {
    await db.views.put(makeView('v1'));

    await renameView('v1', '  新名字  ');

    expect((await db.views.get('v1'))?.name).toBe('新名字');
    const ops = await db.ops.toArray();
    expect(ops.some((op) => op.entity === 'view' && op.type === 'update' && op.recordId === 'v1')).toBe(true);
  });

  it('restoreView 写回被删除的视图', async () => {
    const view = makeView('v1');
    await db.views.put(view);
    await db.views.delete('v1');

    await restoreView(view);

    const restored = await db.views.get('v1');
    expect(restored?.name).toBe('学生');
    expect((restored?.updatedAt ?? '') > view.updatedAt).toBe(true);
    const ops = await db.ops.toArray();
    expect(ops.some((op) => op.entity === 'view' && op.type === 'create' && op.recordId === 'v1')).toBe(true);
  });

  it('默认视图可设置与清除', async () => {
    expect(await getDefaultViewId()).toBe('');

    await setDefaultView('v1');
    expect(await getDefaultViewId()).toBe('v1');

    await setDefaultView(null);
    expect(await getDefaultViewId()).toBe('');
  });
});

describe('平台别名归一', () => {
  it('只改别名，不把非 slug 平台（中文）改成空串', async () => {
    await db.offers.bulkPut([
      makeOffer({ id: 'a', provider: 'ChatGPT', title: '别名写法' }),
      makeOffer({ id: 'b', provider: '阿里云', title: '中文平台' }),
      makeOffer({ id: 'c', provider: 'openai', title: '已是规范' }),
      makeOffer({ id: 'd', provider: 'claude', title: '墓碑', deletedAt: '2026-11-29T00:00:00.000Z' })
    ]);

    const changed = await normalizeProviders();

    expect(changed).toBe(1);
    expect((await db.offers.get('a'))?.provider).toBe('openai');
    expect((await db.offers.get('b'))?.provider).toBe('阿里云');
    expect((await db.offers.get('c'))?.provider).toBe('openai');
    expect((await db.offers.get('d'))?.provider).toBe('claude');
  });

  it('保存与标记已领不会把非 slug 平台名清空', async () => {
    const legacy = makeOffer({ id: 'legacy', provider: '阿里云', status: 'available' });
    await db.offers.put(legacy);

    await markClaimed(legacy);
    expect((await db.offers.get('legacy'))?.provider).toBe('阿里云');

    const copy = await saveOffer({ ...legacy, id: 'copy', title: '副本' });
    expect(copy.provider).toBe('阿里云');
    expect((await db.offers.get('copy'))?.provider).toBe('阿里云');
  });

  it('载入时归一存量别名平台，与视图/URL 筛选同口径', async () => {
    await db.offers.put(makeOffer({ id: 'alias', provider: 'ChatGPT' }));

    await load();

    const row = get(offers).find((offer) => offer.id === 'alias');
    expect(row?.provider).toBe('openai');
    const filter = { ...defaultFilter(), provider: ['openai'] };
    expect(applyFilter([row!], filter, '2026-12-06')).toHaveLength(1);
  });
});

describe('并发编辑保护', () => {
  it('基于旧草稿保存时拒绝覆盖其他标签页的新改动', async () => {
    const base = makeOffer({
      id: 'cc',
      title: '原始',
      updatedAt: '2026-11-01T00:00:00.000Z'
    });
    await db.offers.put(base);
    await db.offers.put({ ...base, title: '其他页新增', updatedAt: '2026-12-01T00:00:00.000Z' });

    await expect(saveOffer({ ...base, title: '我的修改' })).rejects.toThrow('重新加载');
    expect((await db.offers.get('cc'))?.title).toBe('其他页新增');

    const saved = await saveOffer({
      ...base,
      title: '正常修改',
      updatedAt: '2026-12-01T00:00:00.000Z'
    });
    expect(saved.title).toBe('正常修改');
  });
});

describe('周期领取', () => {
  it('再次领取重置 claimedAt，过期判定从本次领取日算', async () => {
    const recurring = makeOffer({
      id: 'r1',
      status: 'claimed',
      claimedAt: '2026-11-01',
      acquisition: { mode: 'manual', cadence: 'daily', lastClaimedPeriod: '2026-11-28' },
      claimWindow: {},
      availability: {},
      grants: [{ unit: 'usd', amount: 10, scope: 'total', validDays: 1 }]
    });
    await db.offers.put(recurring);

    await markClaimed(recurring);

    const row = await db.offers.get('r1');
    expect(row?.claimedAt).toBe(todayISO());
    expect(isGrantExpired(row!.grants[0], row!, todayISO())).toBe(false);

    const once = makeOffer({
      id: 'r2',
      status: 'claimed',
      claimedAt: '2026-11-01',
      acquisition: { mode: 'manual', cadence: 'once' }
    });
    await db.offers.put(once);
    await markClaimed(once);
    expect((await db.offers.get('r2'))?.claimedAt).toBe('2026-11-01');
  });
});

describe('视图重命名唯一性', () => {
  it('重命名成已有视图名时拒绝，保持名字唯一', async () => {
    await db.views.put(makeView('v1', '学生'));
    await db.views.put(makeView('v2', '备用'));

    await expect(renameView('v2', '学生')).rejects.toThrow('已有同名视图');

    expect((await db.views.get('v2'))?.name).toBe('备用');
    expect((await db.views.get('v1'))?.name).toBe('学生');
  });

  it('改成自己的名字仍然允许', async () => {
    await db.views.put(makeView('v1', '学生'));
    await renameView('v1', '学生');
    expect((await db.views.get('v1'))?.name).toBe('学生');
  });
});

describe('领取痕迹与状态一致', () => {
  it('改回未领时清掉 claimedAt 与 lastClaimedPeriod', async () => {
    const saved = await saveOffer(
      makeOffer({
        id: 'u1',
        status: 'unclaimed',
        claimedAt: '2026-11-29',
        acquisition: { mode: 'manual', cadence: 'once', lastClaimedPeriod: 'once' }
      })
    );

    expect(saved.claimedAt).toBeUndefined();
    expect(saved.acquisition.lastClaimedPeriod).toBeUndefined();
    expect((await db.offers.get('u1'))?.claimedAt).toBeUndefined();
  });

  it('已领状态保留领取痕迹', async () => {
    const saved = await saveOffer(
      makeOffer({
        id: 'c1',
        status: 'claimed',
        claimedAt: '2026-11-29',
        acquisition: { mode: 'manual', cadence: 'once', lastClaimedPeriod: 'once' }
      })
    );

    expect(saved.claimedAt).toBe('2026-11-29');
    expect(saved.acquisition.lastClaimedPeriod).toBe('once');
  });

  it('状态改为已领但未填领取日时补今天，自动到账不凭空补', async () => {
    const saved = await saveOffer(
      makeOffer({
        id: 'c2',
        status: 'claimed',
        claimedAt: undefined,
        claimWindow: {},
        availability: {},
        grants: [{ unit: 'usd', amount: 10, scope: 'total', validDays: 7 }]
      })
    );

    expect(saved.claimedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(isGrantExpired(saved.grants[0], saved, '2099-01-01')).toBe(true);

    const auto = await saveOffer(
      makeOffer({
        id: 'a2',
        status: 'unclaimed',
        claimedAt: undefined,
        acquisition: { mode: 'auto', cadence: 'once' }
      })
    );
    expect(auto.claimedAt).toBeUndefined();
  });
});

describe('批量状态与领取痕迹', () => {
  it('批量标记失效时清掉领取痕迹，与 saveOffer 口径一致', async () => {
    await db.offers.put(
      makeOffer({
        id: 'b1',
        status: 'claimed',
        claimedAt: '2026-11-29',
        acquisition: { mode: 'manual', cadence: 'once', lastClaimedPeriod: 'once' }
      })
    );

    await batchSetStatus(['b1'], 'invalid');

    const row = await db.offers.get('b1');
    expect(row?.status).toBe('invalid');
    expect(row?.claimedAt).toBeUndefined();
    expect(row?.acquisition.lastClaimedPeriod).toBeUndefined();
  });

  it('批量标记已领补上领取日与周期，与单条 markClaimed 一致', async () => {
    await db.offers.put(
      makeOffer({
        id: 'b2',
        status: 'unclaimed',
        claimedAt: undefined,
        acquisition: { mode: 'manual', cadence: 'monthly' },
        grants: [{ unit: 'usd', amount: 10, scope: 'total', validDays: 7 }]
      })
    );

    await batchSetStatus(['b2'], 'claimed');

    const row = await db.offers.get('b2');
    expect(row?.status).toBe('claimed');
    expect(row?.claimedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(row?.acquisition.lastClaimedPeriod).toBe(row?.claimedAt?.slice(0, 7));
    // 有领取日后「领取后 N 天」才能参与过期判断（无 claimedAt 时恒不过期）。
    expect(isGrantExpired(row!.grants[0], row!, '2099-01-01')).toBe(true);
  });
});

describe('导入口径', () => {
  it('同一份导入里 id 相同但去重键不同时分配不同 id', async () => {
    const incoming = [
      makeOffer({ id: 'dup', provider: 'wiro', title: '第一条', claimWindow: { end: '2026-12-01' } }),
      makeOffer({ id: 'dup', provider: 'wiro', title: '第二条', claimWindow: { end: '2026-12-02' } })
    ];

    const result = await importOffers(incoming, 'skip');

    const rows = await db.offers.toArray();
    expect(rows).toHaveLength(2);
    expect(result.added).toBe(2);
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
  });

  it('导入墓碑不会落库或覆盖存活记录', async () => {
    await db.offers.put(makeOffer({ id: 'live', provider: 'wiro', title: '额度' }));

    const result = await importOffers(
      [
        makeOffer({
          id: 'tomb',
          provider: 'wiro',
          title: '额度',
          deletedAt: '2026-11-29T00:00:00.000Z'
        })
      ],
      'overwrite'
    );

    expect(result.added).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.skipped).toBe(1);
    expect((await db.offers.get('live'))?.deletedAt).toBeUndefined();
    expect(await db.offers.get('tomb')).toBeUndefined();
  });
  it('导入的未领记录不保留领取痕迹（与 saveOffer 一致）', async () => {
    const parsed = parseBackup(
      JSON.stringify({
        offers: [
          {
            provider: 'wiro',
            title: '导入的额度',
            status: 'unclaimed',
            claimedAt: '2026-01-05',
            acquisition: { mode: 'manual', cadence: 'daily', lastClaimedPeriod: '2026-01-05' }
          }
        ]
      })
    );
    await importOffers(parsed.offers, 'new');

    const [row] = await db.offers.toArray();
    expect(row.claimedAt).toBeUndefined();
    expect(row.acquisition.lastClaimedPeriod).toBeUndefined();
  });
});

describe('视图兼容读取', () => {
  it('旧版本保存的视图缺少新筛选键时，加载后补齐且可安全套用', async () => {
    await db.views.put({
      id: 'v-old',
      name: '旧视图',
      // v1.3 之前没有 review / priority / tagsMode 等键
      filter: { q: '', claim: ['open'] } as unknown as SavedView['filter'],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    });

    await loadViews();
    const [view] = get(savedViews);
    expect(view.filter.priority).toEqual([]);
    expect(view.filter.review).toBe('any');
    expect(view.filter.tagsMode).toBe('all');
    // 套用后筛选引擎不能因为 undefined.length 抛错
    expect(() => applyFilter([], view.filter, '2026-12-02')).not.toThrow();
  });
});

describe('保存口径', () => {
  it('标签去空、去重并截到 20 个', async () => {
    const saved = await saveOffer(
      makeOffer({
        id: 't1',
        tags: [' 限时 ', '限时', '', '学生', ...Array.from({ length: 25 }, (_, i) => `t${i}`)]
      })
    );
    expect(saved.tags.slice(0, 2)).toEqual(['限时', '学生']);
    expect(saved.tags).toHaveLength(20);
    expect(saved.tags.filter((tag) => tag === '限时')).toHaveLength(1);
  });

  it('张数/次数的已用夹在 [0, total]，非正总数不保存', async () => {
    const overflow = await saveOffer(makeOffer({ id: 'q1', quantity: { total: 10, used: 20 } }));
    expect(overflow.quantity).toEqual({ total: 10, used: 10 });

    const negative = await saveOffer(makeOffer({ id: 'q2', quantity: { total: 10, used: -3 } }));
    expect(negative.quantity).toEqual({ total: 10, used: 0 });

    const zero = await saveOffer(makeOffer({ id: 'q3', quantity: { total: 0, used: 5 } }));
    expect(zero.quantity).toBeUndefined();
  });
});

describe('自动到账的领取痕迹', () => {
  it('保存时保留到账日，批量改状态也不丢', async () => {
    const saved = await saveOffer(
      makeOffer({
        id: 'auto1',
        status: 'unclaimed',
        acquisition: { mode: 'auto', cadence: 'once' },
        claimedAt: '2026-11-01'
      })
    );
    expect(saved.claimedAt).toBe('2026-11-01');

    await batchSetStatus(['auto1'], 'invalid');
    const row = await db.offers.get('auto1');
    expect(row?.claimedAt).toBe('2026-11-01');
  });
});

describe('数字输入框清空（null）不写入额度字段', () => {
  it('清空「领取后有效天数」不会让记录立刻过期', async () => {
    const saved = await saveOffer(
      makeOffer({
        id: 'n1',
        status: 'claimed',
        claimedAt: '2026-11-29',
        claimWindow: {},
        grants: [{ unit: 'usd', amount: 10, scope: 'total', validDays: null as never }]
      })
    );

    expect(saved.grants[0]).not.toHaveProperty('validDays');
    // 修复前 validDays=null 被当作 0 天，领取次日即判过期。
    expect(isGrantExpired(saved.grants[0], saved, '2026-11-30')).toBe(false);
    expect(holdingState(saved, '2026-11-30')).toBe('held');
    expect(earliestDeadline(saved)).toBeNull();
  });

  it('清空「剩余量」不会把 null 写进额度', async () => {
    const saved = await saveOffer(
      makeOffer({
        id: 'n2',
        status: 'claimed',
        grants: [{ unit: 'usd', amount: 10, scope: 'total', remaining: null as never }]
      })
    );

    expect(saved.grants[0]).not.toHaveProperty('remaining');
    expect(holdingState(saved, '2026-11-30')).toBe('held');
  });

  it('清空「数量」不会在列表里显示 $null', async () => {
    const saved = await saveOffer(
      makeOffer({
        id: 'n3',
        grants: [{ unit: 'usd', amount: null as never, scope: 'total' }]
      })
    );

    expect(saved.grants[0]).not.toHaveProperty('amount');
    // 修复前 amount=null 会渲染成字面量「$null」。
    expect(formatAmount(saved.grants[0])).not.toContain('null');
  });
});

describe('视图导入统计与 op', () => {
  it('新视图计数并写 create op，同名视图计入 viewsSkipped', async () => {
    await db.views.put(makeView('v0', '已有'));

    const result = await importOffers([], 'skip', [
      { id: '', name: '已有', filter: defaultFilter(), createdAt: '', updatedAt: '' },
      { id: '', name: '新视图', filter: defaultFilter(), createdAt: '', updatedAt: '' }
    ]);

    expect(result.viewsAdded).toBe(1);
    expect(result.viewsSkipped).toBe(1);
    const ops = await db.ops.toArray();
    const created = ops.filter((op) => op.entity === 'view' && op.type === 'create');
    expect(created).toHaveLength(1);
    const view = await db.views.where('name').equals('新视图').first();
    expect(view).toBeTruthy();
    expect(created[0].recordId).toBe(view!.id);
  });

  it('全部同名时不新增视图也不写 op', async () => {
    await db.views.put(makeView('v0', '已有'));

    const result = await importOffers([], 'skip', [
      { id: '', name: '已有', filter: defaultFilter(), createdAt: '', updatedAt: '' }
    ]);

    expect(result.viewsAdded).toBe(0);
    expect(result.viewsSkipped).toBe(1);
    expect((await db.ops.toArray()).filter((op) => op.entity === 'view')).toHaveLength(0);
  });

  it('覆盖模式更新同名视图 filter 并写 update op', async () => {
    await db.views.put(makeView('v0', '已有'));
    const imported = { ...defaultFilter(), claim: ['closed' as const] };

    const result = await importOffers([], 'overwrite', [
      { id: '', name: '已有', filter: imported, createdAt: '', updatedAt: '' }
    ]);

    expect(result.viewsUpdated).toBe(1);
    expect(result.viewsAdded).toBe(0);
    expect(result.viewsSkipped).toBe(0);
    const view = await db.views.where('name').equals('已有').first();
    expect(view?.id).toBe('v0');
    expect(view?.filter.claim).toEqual(['closed']);
    const ops = (await db.ops.toArray()).filter((op) => op.entity === 'view');
    expect(ops).toHaveLength(1);
    expect(ops[0].type).toBe('update');
    expect(ops[0].recordId).toBe('v0');
  });

  it('新建副本模式对同名视图仍是跳过并计数', async () => {
    await db.views.put(makeView('v0', '已有'));

    const result = await importOffers([], 'new', [
      { id: '', name: '已有', filter: defaultFilter(), createdAt: '', updatedAt: '' }
    ]);

    expect(result.viewsAdded).toBe(0);
    expect(result.viewsSkipped).toBe(1);
  });

  it('导入视图后待备份改动递增', async () => {
    const before = (await getBackupStatus()).pending;

    await importOffers([], 'skip', [
      { id: '', name: '新视图', filter: defaultFilter(), createdAt: '', updatedAt: '' }
    ]);

    expect((await getBackupStatus()).pending).toBe(before + 1);
  });

  it('覆盖模式写入时间晚于既有未来 updatedAt', async () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    await db.views.put({ ...makeView('v0', '已有'), updatedAt: future });

    const result = await importOffers([], 'overwrite', [
      {
        id: '',
        name: '已有',
        filter: { ...defaultFilter(), claim: ['closed' as const] },
        createdAt: '',
        updatedAt: ''
      }
    ]);

    expect(result.viewsUpdated).toBe(1);
    const view = await db.views.where('name').equals('已有').first();
    // 修复前写 now，比未来时间旧，下次同步会被旧 filter 覆盖回去。
    expect(Date.parse(view!.updatedAt)).toBeGreaterThan(Date.parse(future));
  });
});
describe('载入时补齐损坏行的结构字段', () => {
  it('缺 grants/tags/eligibility/access/acquisition 的行不会让列表与编辑器崩', async () => {
    const broken = {
      ...makeOffer({ id: 'broken' }),
      grants: undefined,
      tags: undefined,
      eligibility: undefined,
      access: undefined,
      acquisition: undefined
    } as unknown as Offer;
    await db.offers.put(broken);

    await load();

    const row = get(offers).find((item) => item.id === 'broken');
    expect(row).toBeTruthy();
    // 修复前这些字段是 undefined：EggRow 读 grants[0]/tags.slice、
    // EggEditor.normalize 读 grants.length 都会直接抛 TypeError。
    expect(row?.grants).toEqual([]);
    expect(row?.tags).toEqual([]);
    expect(row?.eligibility).toEqual(['general']);
    expect(row?.access.channels).toEqual([]);
    expect(row?.access.apiCompat).toBe('none');
    expect(row?.access.credential).toBe('none');
    expect(row?.acquisition.mode).toBe('manual');
  });

  it('缺 access.channels 但 access 对象存在时也会补齐', async () => {
    await db.offers.put(
      makeOffer({
        id: 'half',
        access: { channels: undefined as never, apiCompat: 'native', credential: 'api_key' }
      })
    );

    await load();

    const row = get(offers).find((item) => item.id === 'half');
    expect(row?.access.channels).toEqual([]);
    expect(row?.access.apiCompat).toBe('native');
  });

  it('批量操作对损坏行不再抛错，rev 正常递增', async () => {
    await db.offers.put({
      ...makeOffer({ id: 'b2' }),
      grants: undefined,
      tags: undefined,
      acquisition: undefined,
      rev: undefined
    } as unknown as Offer);

    // 修复前 updateMany 里 [...offer.tags] / offer.acquisition.cadence 会抛 TypeError，整批回滚。
    await batchAddTags(['b2'], [' 新标签 ']);
    const afterTag = await db.offers.get('b2');
    expect(afterTag?.tags).toEqual(['新标签']);
    expect(afterTag?.rev).toBe(1);

    await db.offers.put({
      ...makeOffer({ id: 'b4' }),
      grants: undefined,
      tags: undefined,
      acquisition: undefined,
      rev: undefined
    } as unknown as Offer);
    await batchClaim(['b4']);
    const afterClaim = await db.offers.get('b4');
    expect(afterClaim?.status).toBe('claimed');
    expect(afterClaim?.acquisition.mode).toBe('manual');
    expect(afterClaim?.rev).toBe(1);
  });

  it('saveOffer 对缺字段的行补默认值后再保存', async () => {
    // 修复前 input.grants.map 直接抛 TypeError。
    const saved = await saveOffer({
      ...makeOffer({ id: 'b3' }),
      grants: undefined,
      tags: undefined,
      acquisition: undefined,
      rev: undefined as never
    } as unknown as Offer);

    expect(saved.grants).toEqual([]);
    expect(saved.tags).toEqual([]);
    expect(saved.acquisition.mode).toBe('manual');
    expect(saved.rev).toBe(1);
  });

  it('载入时把非 ISO 时间戳归一为 ISO', async () => {
    await db.offers.put(
      makeOffer({ id: 'stamp', createdAt: '2026/12/05', updatedAt: '2026/12/05' })
    );

    await load();

    const row = get(offers).find((item) => item.id === 'stamp');
    const expected = new Date('2026/12/05').toISOString();
    // 修复前原样保留，按字符串排序/比较会把 12-05 排在 12-10 之后。
    expect(row?.createdAt).toBe(expected);
    expect(row?.updatedAt).toBe(expected);
  });
});
