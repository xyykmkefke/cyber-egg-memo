import { describe, expect, it } from 'vitest';
import { makeOffer } from './factory';
import {
  buildBackup,
  coerceOffer,
  csvToOffers,
  dedupeKey,
  dedupeKeyFrom,
  offersToCSV,
  offersToMarkdown,
  parseBackup,
  planImport,
  redactCodes,
  summarizeParse,
  computeViewPreview
} from '../src/lib/transfer';
import { defaultFilter, type SavedView } from '../src/lib/filter';
import { earliestDeadline } from '../src/lib/status';
import { isNewerOffer } from '../src/lib/sync';

describe('coerceOffer', () => {
  it('拒绝缺少平台或标题的记录', () => {
    expect(coerceOffer({ provider: '', title: 'x' })).toBeNull();
    expect(coerceOffer({ provider: 'wiro', title: '' })).toBeNull();
    expect(coerceOffer(null)).toBeNull();
  });

  it('清洗平台、日期、链接与枚举', () => {
    const offer = coerceOffer({
      provider: 'Wiro AI',
      title: '  学生额度  ',
      claimUrl: 'javascript:alert(1)',
      claimWindow: { end: '2026-02-30' },
      usageDeadline: '2026-12-05',
      grants: [{ unit: 'usd', amount: '20' }],
      eligibility: ['student', 'unknown'],
      tags: [' 限时 ', '限时', ''],
      priority: 9
    });
    expect(offer).not.toBeNull();
    expect(offer?.provider).toBe('wiro-ai');
    expect(offer?.title).toBe('学生额度');
    expect(offer?.claimUrl).toBeUndefined();
    expect(offer?.claimWindow?.end).toBeUndefined();
    expect(offer?.usageDeadline).toBe('2026-12-05');
    expect(offer?.grants[0].amount).toBe(20);
    expect(offer?.eligibility).toEqual(['student']);
    expect(offer?.tags).toEqual(['限时']);
    expect(offer?.priority).toBe(0);
  });

  it('保留合法的 1/2 优先级', () => {
    expect(coerceOffer({ provider: 'wiro', title: 't', priority: 1 })?.priority).toBe(1);
    expect(coerceOffer({ provider: 'wiro', title: 't', priority: 2 })?.priority).toBe(2);
  });

  it('垃圾 deletedAt 不算墓碑，合法墓碑保留', () => {
    expect(
      coerceOffer({ provider: 'wiro', title: 't', deletedAt: 'not-a-date' })?.deletedAt
    ).toBeUndefined();
    expect(
      coerceOffer({ provider: 'wiro', title: 't', deletedAt: '2026-11-29T00:00:00.000Z' })
        ?.deletedAt
    ).toBe('2026-11-29T00:00:00.000Z');
  });
});

describe('去重与导入计划', () => {
  const existing = [makeOffer({ id: 'a' })];
  const incoming = makeOffer({
    id: '',
    provider: 'Wiro',
    title: '学生 $200 额度',
    claimWindow: { end: '2026-12-05' }
  });

  it('去重键忽略平台大小写与标题首尾空格', () => {
    expect(dedupeKey(existing[0])).toBe(dedupeKey(incoming));
  });

  it('非 slug 平台按原文区分，不会被归一成同一个键', () => {
    const aliyun = makeOffer({
      provider: '阿里云',
      title: '免费额度',
      claimWindow: { end: '2026-12-05' }
    });
    const tencent = makeOffer({
      provider: '腾讯云',
      title: '免费额度',
      claimWindow: { end: '2026-12-05' }
    });
    expect(dedupeKey(aliyun)).not.toBe(dedupeKey(tencent));
    expect(dedupeKey(aliyun)).toBe(dedupeKeyFrom(' 阿里云 ', '免费额度', '2026-12-05'));
  });

  it('没有领取截止时回退可用截止参与去重', () => {
    const avail = makeOffer({ claimWindow: {}, availability: { end: '2026-12-31' } });
    expect(dedupeKey(avail)).toBe(dedupeKeyFrom('wiro', avail.title, '2026-12-31'));

    const other = makeOffer({ claimWindow: {}, availability: { end: '2026-01-01' } });
    expect(dedupeKey(avail)).not.toBe(dedupeKey(other));
  });

  it('重复时按模式跳过 / 覆盖 / 新建', () => {
    expect(planImport(existing, [incoming], 'skip').counts).toEqual({ new: 0, update: 0, skip: 1 });
    expect(planImport(existing, [incoming], 'overwrite').entries[0]).toMatchObject({
      action: 'update',
      existingId: 'a'
    });
    expect(planImport(existing, [incoming], 'new').counts.new).toBe(1);
  });

  it('导入计划跳过删除墓碑，不用它覆盖存活记录', () => {
    const tombstone = makeOffer({
      id: 'tomb',
      provider: 'wiro',
      title: '学生 $200 额度',
      deletedAt: '2026-11-29T00:00:00.000Z'
    });
    const plan = planImport(existing, [tombstone], 'overwrite');
    expect(plan.counts).toEqual({ new: 0, update: 0, skip: 1 });
    expect(plan.entries[0].reason).toContain('墓碑');
  });

  it('本次导入内重复只保留一条', () => {
    const plan = planImport([], [incoming, { ...incoming }], 'skip');
    expect(plan.counts).toEqual({ new: 1, update: 0, skip: 1 });
  });
});

describe('CSV 导出与解析', () => {
  it('带 BOM、转义逗号引号，不含券码', () => {
    const offer = makeOffer({
      notes: '含,逗号与"引号"',
      acquisition: { mode: 'code', code: 'SECRET-CODE' }
    });
    const csv = offersToCSV([offer]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"含,逗号与""引号"""');
    expect(csv).not.toContain('SECRET-CODE');
  });

  it('导出后可重新解析', () => {
    const offer = makeOffer({
      notes: '备注',
      tags: ['限时', '学生'],
      grants: [{ unit: 'tokens', amount: 1000, scope: 'total', validUntil: '2026-12-31' }]
    });
    const [back] = csvToOffers(offersToCSV([offer])).offers;
    expect(back.provider).toBe('wiro');
    expect(back.title).toBe(offer.title);
    expect(back.notes).toBe('备注');
    expect(back.tags).toEqual(['限时', '学生']);
    expect(back.claimWindow?.end).toBe('2026-12-05');
    expect(back.grants[0]).toMatchObject({ unit: 'tokens', amount: 1000, validUntil: '2026-12-31' });
  });

  it('CSV 补齐重置周期、数量与费用', () => {
    const offer = makeOffer({
      quantity: { total: 5, used: 2 },
      acquisition: { mode: 'recharge', cadence: 'once', cost: { amount: 10, unit: 'cny' } },
      grants: [
        { unit: 'credits', amount: 100, scope: 'per_cycle', reset: { cycle: 'monthly', anchor: '1' } }
      ]
    });
    const [back] = csvToOffers(offersToCSV([offer])).offers;
    expect(back.quantity).toEqual({ total: 5, used: 2 });
    expect(back.acquisition.cost).toEqual({ amount: 10, unit: 'cny' });
    expect(back.grants[0].reset).toEqual({ cycle: 'monthly', anchor: '1' });
  });

  it('Markdown 导出为表格并转义竖线', () => {
    const offer = makeOffer({ title: '学生 | 额度', tags: ['限时'] });
    const md = offersToMarkdown([offer]);
    expect(md).toContain('| 平台 | 标题 |');
    expect(md).toContain('学生 \\| 额度');
    expect(md).toContain('| 限时 |');
  });

  it('Markdown 导出把导入的原始 HTML 转义，不留下可执行标签', () => {
    const offer = makeOffer({ title: '<img src=x onerror=alert(1)>', notes: '<b>&</b>' });
    const md = offersToMarkdown([offer]);
    expect(md).not.toContain('<img');
    expect(md).toContain('&lt;img');
  });
});

describe('JSON 备份', () => {
  it('包含记录与视图，可完整回读', () => {
    const offer = makeOffer();
    const views: SavedView[] = [
      {
        id: 'v1',
        name: '学生',
        filter: { ...defaultFilter(), claim: ['open'] },
        createdAt: '2026-11-01T00:00:00Z',
        updatedAt: '2026-11-01T00:00:00Z'
      }
    ];
    const text = buildBackup([offer], views);
    const parsed = parseBackup(text);
    expect(parsed.offers).toHaveLength(1);
    expect(parsed.offers[0].title).toBe(offer.title);
    expect(parsed.views).toHaveLength(1);
    expect(parsed.views[0].filter.claim).toEqual(['open']);
  });

  it('也接受裸数组格式', () => {
    const parsed = parseBackup(JSON.stringify([makeOffer()]));
    expect(parsed.offers).toHaveLength(1);
    expect(parsed.views).toEqual([]);
    expect(parsed.skippedViews).toBe(0);
  });

  it('被丢弃的视图单独计数，不再静默消失', () => {
    const parsed = parseBackup(
      JSON.stringify({
        offers: [],
        views: [
          {
            id: 'v1',
            name: '有效视图',
            filter: { ...defaultFilter(), claim: ['open'] },
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z'
          },
          { id: 'v2', name: '   ', filter: {} }
        ]
      })
    );

    expect(parsed.views.map((view) => view.id)).toEqual(['v1']);
    expect(parsed.skipped).toBe(0);
    expect(parsed.skippedViews).toBe(1);
  });
});

describe('备份来源校验', () => {
  it('异源或更高版本整体拒绝，裸数组旧格式仍接受', () => {
    expect(
      parseBackup(JSON.stringify({ app: 'other-app', offers: [makeOffer()] })).unsupported
    ).toBe('app');
    expect(
      parseBackup(JSON.stringify({ schemaVersion: 99, offers: [makeOffer()] })).unsupported
    ).toBe('version');
    expect(
      parseBackup(JSON.stringify({ schemaVersion: '99', offers: [makeOffer()] })).unsupported
    ).toBe('version');

    const legacy = parseBackup(JSON.stringify([makeOffer()]));
    expect(legacy.unsupported).toBeUndefined();
    expect(legacy.offers).toHaveLength(1);
  });
});

describe('导入跳过统计', () => {  it('JSON 备份里只有平台真正为空的记录计入 skipped，非 slug 原文保留', () => {
    const text = buildBackup(
      [
        makeOffer({ id: 'g', provider: 'openai' }),
        makeOffer({ id: 'b1', provider: '阿里云' }),
        makeOffer({ id: 'b2', provider: '' })
      ],
      []
    );
    const parsed = parseBackup(text);

    expect(parsed.offers.map((offer) => offer.provider)).toEqual(['openai', '阿里云']);
    expect(parsed.skipped).toBe(1);
  });

  it('CSV 导入保留非 slug 平台，只跳过空行', () => {
    const csv = offersToCSV([
      makeOffer({ id: 'g', provider: 'openai' }),
      makeOffer({ id: 'b', provider: 'wiro', title: '中文平台' })
    ]);
    const rows = csv.split('\r\n');
    rows[2] = rows[2].replace(',wiro,', ',阿里云,');
    const report = csvToOffers(`${rows.join('\r\n')}\r\n\r\n`);

    expect(report.offers.map((offer) => offer.provider)).toEqual(['openai', '阿里云']);
    expect(report.skipped).toBe(0);
  });
});

describe('视图导入的平台筛选', () => {
  it('非 slug 平台保留原值，别名归一为规范 slug', () => {
    const views: SavedView[] = [
      {
        id: 'v1',
        name: '中文平台',
        filter: { ...defaultFilter(), provider: ['阿里云'] },
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z'
      },
      {
        id: 'v2',
        name: '别名写法',
        filter: { ...defaultFilter(), provider: ['ChatGPT'] },
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z'
      }
    ];
    const parsed = parseBackup(buildBackup([], views));

    expect(parsed.views[0].filter.provider).toEqual(['阿里云']);
    expect(parsed.views[1].filter.provider).toEqual(['openai']);
  });
});

describe('CSV 引号与换行', () => {
  it('备注里的逗号、引号与换行能完整还原', () => {
    const notes = '第一行,\n第二行 "引号"';
    const csv = offersToCSV([makeOffer({ id: 'q1', notes })]);
    const report = csvToOffers(csv);

    expect(report.skipped).toBe(0);
    expect(report.offers).toHaveLength(1);
    expect(report.offers[0].notes).toBe(notes);
  });
});

describe('券码导出', () => {
  it('分享/筛选导出剔除券码，完整备份仍保留', () => {
    const offer = makeOffer({
      id: 'c1',
      acquisition: { mode: 'code', code: 'SECRET123' }
    });

    expect(buildBackup(redactCodes([offer]), [])).not.toContain('SECRET123');
    expect(buildBackup([offer], [])).toContain('SECRET123');
  });
});

describe('视图导入预览', () => {
  const view = (name: string) => ({ name });

  it('[A,A]：skip 为新增 1/跳过 1，overwrite 为新增 1/更新 1', () => {
    expect(computeViewPreview([view('A'), view('A')], [], 'skip')).toEqual({
      added: 1,
      updated: 0,
      skipped: 1,
      actionable: 1
    });
    expect(computeViewPreview([view('A'), view('A')], [], 'overwrite')).toEqual({
      added: 1,
      updated: 1,
      skipped: 0,
      actionable: 2
    });
  });

  it('已有同名：skip/new 跳过，overwrite 更新', () => {
    expect(computeViewPreview([view('A')], ['A'], 'skip')).toEqual({
      added: 0,
      updated: 0,
      skipped: 1,
      actionable: 0
    });
    expect(computeViewPreview([view('A')], ['A'], 'overwrite')).toEqual({
      added: 0,
      updated: 1,
      skipped: 0,
      actionable: 1
    });
  });
});

describe('导入预览判定', () => {
  it('只有视图也能导入', () => {
    expect(
      summarizeParse({ offers: [], views: [{ id: 'v1' }], skipped: 0, skippedViews: 0 })
    ).toEqual({ canImport: true, skipped: 0, skippedViews: 0 });
  });

  it('记录与视图都为空时不可导入，跳过数保留', () => {
    expect(
      summarizeParse({ offers: [], views: [], skipped: 2, skippedViews: 1 })
    ).toEqual({ canImport: false, skipped: 2, skippedViews: 1 });
  });

  it('CSV 报告没有视图字段时按 0', () => {
    expect(summarizeParse({ offers: [{}], skipped: 0 })).toEqual({
      canImport: true,
      skipped: 0,
      skippedViews: 0
    });
  });

  it('有记录但视图全被跳过时仍可导入，并保留视图跳过数', () => {
    expect(
      summarizeParse({ offers: [{ id: 'o1' }], views: [], skipped: 0, skippedViews: 3 })
    ).toEqual({ canImport: true, skipped: 0, skippedViews: 3 });
  });
});

describe('去重键的两种来源一致', () => {
  it('dedupeKeyFrom 与 dedupeKey(offer) 结果相同', () => {
    const offer = makeOffer({
      provider: 'ChatGPT',
      title: ' 学生 额度 ',
      claimWindow: { end: '2026-12-05' }
    });
    expect(dedupeKeyFrom(offer.provider, offer.title, offer.claimWindow?.end ?? '')).toBe(
      dedupeKey(offer)
    );
  });
});

describe('领取痕迹口径', () => {
  const base = {
    provider: 'wiro',
    title: '学生额度',
    acquisition: { mode: 'manual', cadence: 'daily', lastClaimedPeriod: '2026-01-05' },
    grants: [{ unit: 'usd', amount: 10, validDays: 30 }]
  };

  it('未领记录不保留 claimedAt 与 lastClaimedPeriod', () => {
    const offer = coerceOffer({ ...base, status: 'unclaimed', claimedAt: '2026-01-05' });
    expect(offer?.claimedAt).toBeUndefined();
    expect(offer?.acquisition.lastClaimedPeriod).toBeUndefined();
    // 没有领取日就没有「领取后 N 天」的推算截止日，不会混进时限筛选。
    expect(earliestDeadline(offer!)).toBeNull();
  });

  it('已领记录保留领取痕迹', () => {
    const offer = coerceOffer({ ...base, status: 'claimed', claimedAt: '2026-01-05' });
    expect(offer?.claimedAt).toBe('2026-01-05');
    expect(offer?.acquisition.lastClaimedPeriod).toBe('2026-01-05');
    expect(earliestDeadline(offer!)).toBe('2026-02-04');
  });
});

describe('自动到账的领取痕迹', () => {
  it('coerceOffer 保留自动到账记录的领取日', () => {
    const offer = coerceOffer({
      provider: 'wiro',
      title: '自动到账额度',
      status: 'unclaimed',
      claimedAt: '2026-01-05',
      acquisition: { mode: 'auto' }
    });
    expect(offer?.claimedAt).toBe('2026-01-05');
  });
});

describe('导入时间戳归一（同步 LWW 依赖字符串比较）', () => {
  it('非 ISO 的 createdAt/updatedAt 归一为 ISO，旧记录不再压过新记录', () => {
    const parsed = parseBackup(
      JSON.stringify({
        offers: [{ provider: 'wiro', title: '旧记录', createdAt: '2026/12/05', updatedAt: '2026/12/05' }],
        views: [{ id: 'v1', name: '视图', updatedAt: '2026/12/05' }]
      })
    );

    // `2026/12/05` 按运行环境时区解析（Node 与浏览器一致），这里只要求归一结果可比较。
    const expected = new Date('2026/12/05').toISOString();
    expect(parsed.offers[0].createdAt).toBe(expected);
    expect(parsed.offers[0].updatedAt).toBe(expected);
    expect(parsed.views[0].updatedAt).toBe(expected);

    // 修复前 "2026/12/05" 与 "2026-12-10T…" 比较时第 5 位 "/" > "-"，旧记录被判更新。
    const local = makeOffer({ id: 'x', updatedAt: '2026-12-10T00:00:00.000Z', clientId: 'a' });
    expect(isNewerOffer(parsed.offers[0], local)).toBe(false);
  });

  it('无法解析的时间戳归一为最旧值，缺字段才回退当前时间', () => {
    const bad = coerceOffer(
      { provider: 'wiro', title: '坏时间', createdAt: '昨天', updatedAt: '???' },
      '2026-12-03T00:00:00.000Z'
    );
    expect(bad?.createdAt).toBe('1970-01-01T00:00:00.000Z');
    expect(bad?.updatedAt).toBe('1970-01-01T00:00:00.000Z');

    const missing = coerceOffer({ provider: 'wiro', title: '缺字段' }, '2026-12-03T00:00:00.000Z');
    expect(missing?.createdAt).toBe('2026-12-03T00:00:00.000Z');
    expect(missing?.updatedAt).toBe('2026-12-03T00:00:00.000Z');
  });
});

describe('备份解析的混合与容器类型', () => {
  it('同一 payload 内合法/非法记录与视图分别计数', () => {
    const report = parseBackup(
      JSON.stringify({
        offers: [
          { provider: 'wiro', title: '好记录' },
          { provider: '', title: '坏记录' }
        ],
        views: [
          { id: 'v1', name: '好视图', filter: {} },
          { id: 'v2', name: '   ', filter: {} }
        ]
      })
    );

    expect(report.offers).toHaveLength(1);
    expect(report.views).toHaveLength(1);
    expect(report.skipped).toBe(1);
    expect(report.skippedViews).toBe(1);
  });

  it('offers/views 不是数组时按空处理，跳过量都为 0', () => {
    const report = parseBackup(JSON.stringify({ offers: 'x', views: {} }));
    expect(report.offers).toEqual([]);
    expect(report.views).toEqual([]);
    expect(report.skipped).toBe(0);
    expect(report.skippedViews).toBe(0);
  });
});
