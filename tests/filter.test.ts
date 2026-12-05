import { describe, expect, it } from 'vitest';
import { makeOffer } from './factory';
import {
  applyFilter,
  defaultFilter,
  facetCount,
  facetCounts,
  normalizeFilter,
  type FacetGroup,
  type SortMode
} from '../src/lib/filter';
import {
  ACCESS_CHANNELS,
  ACQUISITION_MODES,
  ASSET_TYPES,
  ELIGIBILITIES,
  UNITS
} from '../src/lib/labels';
import { CLAIM_STATES, HOLDING_STATES } from '../src/lib/status';

const TODAY = '2026-11-29';

const openOffer = makeOffer({
  id: 'a',
  provider: 'wiro',
  title: '学生 $200',
  tags: ['student', '限时']
});

const claimedOffer = makeOffer({
  id: 'b',
  provider: 'qoder',
  title: '每日 100 Credits',
  status: 'claimed',
  assetType: 'credits',
  acquisition: { mode: 'manual', cadence: 'daily', lastClaimedPeriod: '2026-11-29' },
  grants: [{ unit: 'credits', amount: 100, scope: 'per_cycle' }],
  access: { channels: ['client'], credential: 'account', apiCompat: 'none' },
  tags: ['每日'],
  claimWindow: { end: '2026-12-31' }
});

const noDeadline = makeOffer({
  id: 'c',
  provider: 'capy',
  title: '无限免费 DeepSeek',
  acquisition: { mode: 'none' },
  claimWindow: {},
  availability: { end: undefined },
  grants: [{ unit: 'tokens', unlimited: true }],
  access: { channels: ['api'], credential: 'api_key', apiCompat: 'openai' }
});

const all = [openOffer, claimedOffer, noDeadline];

describe('applyFilter', () => {
  it('组内 OR、组间 AND', () => {
    const filter = {
      ...defaultFilter(),
      claim: ['open' as const, 'not_required' as const],
      access: ['api' as const]
    };
    expect(applyFilter(all, filter, TODAY).map((o) => o.id)).toEqual(['a', 'c']);
  });

  it('按领取状态筛选', () => {
    const filter = { ...defaultFilter(), claim: ['claimed' as const] };
    expect(applyFilter(all, filter, TODAY).map((o) => o.id)).toEqual(['b']);
  });

  it('7 天内截止', () => {
    const filter = { ...defaultFilter(), deadline: 'next7' as const };
    expect(applyFilter(all, filter, TODAY).map((o) => o.id)).toEqual(['a']);
  });

  it('无期限', () => {
    const filter = { ...defaultFilter(), deadline: 'none' as const };
    expect(applyFilter(all, filter, TODAY).map((o) => o.id)).toEqual(['c']);
  });

  it('标签 all / any', () => {
    const allMode = { ...defaultFilter(), tags: ['student', '限时'], tagsMode: 'all' as const };
    expect(applyFilter(all, allMode, TODAY).map((o) => o.id)).toEqual(['a']);

    const anyMode = { ...defaultFilter(), tags: ['student', '每日'], tagsMode: 'any' as const };
    expect(applyFilter(all, anyMode, TODAY).map((o) => o.id)).toEqual(['a', 'b']);
  });

  it('本地搜索覆盖标题与备注', () => {
    const filter = { ...defaultFilter(), q: 'credits' };
    expect(applyFilter(all, filter, TODAY).map((o) => o.id)).toEqual(['b']);
  });

  it('智能排序把可领的排在已领之前', () => {
    expect(applyFilter(all, defaultFilter(), TODAY)[0].id).toBe('a');
  });

  it('待复核只保留从未核实或超过 30 天的记录', () => {
    const due = makeOffer({ id: 'due' });
    const stale = makeOffer({ id: 'stale', verifiedAt: '2026-10-01' });
    const fresh = makeOffer({ id: 'fresh', verifiedAt: '2026-11-20' });
    const invalid = makeOffer({ id: 'invalid', status: 'invalid' });

    const result = applyFilter(
      [due, stale, fresh, invalid],
      { ...defaultFilter(), review: 'due' },
      TODAY
    );
    expect(result.map((offer) => offer.id).sort()).toEqual(['due', 'stale']);
  });

  it('provider/holding/assetType/unit/eligibility/mode 六组各自生效', () => {
    const general = makeOffer({
      id: 'g',
      eligibility: ['general'],
      assetType: 'balance',
      grants: [{ unit: 'points', amount: 1, scope: 'total' }]
    });
    const pool = [...all, general];
    const ids = (patch: Partial<ReturnType<typeof defaultFilter>>) =>
      applyFilter(pool, { ...defaultFilter(), ...patch }, TODAY).map((offer) => offer.id);

    expect(ids({ provider: ['qoder'] })).toEqual(['b']);
    expect(ids({ holding: ['held'] })).toEqual(['b']);
    expect(ids({ assetType: ['credits'] })).toEqual(['b']);
    expect(ids({ unit: ['credits'] })).toEqual(['b']);
    expect(ids({ eligibility: ['general'] })).toEqual(['g']);
    expect(ids({ mode: ['none'] })).toEqual(['c']);
  });

  it('next7/next30 的整点上界包含、越界一天排除', () => {
    const edge7 = makeOffer({ id: 'e7', claimWindow: { end: '2026-12-06' } });
    const over7 = makeOffer({ id: 'e8', claimWindow: { end: '2026-12-07' } });
    expect(
      applyFilter([edge7, over7], { ...defaultFilter(), deadline: 'next7' }, TODAY).map((o) => o.id)
    ).toEqual(['e7']);

    const edge30 = makeOffer({ id: 'e30', claimWindow: { end: '2026-12-29' } });
    const over30 = makeOffer({ id: 'e31', claimWindow: { end: '2026-12-30' } });
    expect(
      applyFilter([edge30, over30], { ...defaultFilter(), deadline: 'next30' }, TODAY).map((o) => o.id)
    ).toEqual(['e30']);
  });
});

describe('normalizeFilter 上限', () => {
  it('provider/tags 截到 20 且归一后去重', () => {
    const many = (prefix: string): string[] =>
      Array.from({ length: 50 }, (_, index) => `${prefix}${index}`);
    const filter = normalizeFilter({ provider: many('p'), tags: many('t') });
    expect(filter.provider).toHaveLength(20);
    expect(filter.tags).toHaveLength(20);
    expect(normalizeFilter({ provider: ['ChatGPT', 'openai'] }).provider).toEqual(['openai']);
    expect(normalizeFilter({ provider: ['阿里云'] }).provider).toEqual(['阿里云']);
  });
});

describe('facetCount', () => {
  it('排除自身分组后统计命中数', () => {
    const filter = { ...defaultFilter(), claim: ['claimed' as const], access: ['api' as const] };
    // claim 组自身条件被放宽：open(a) 仍应计入；不放松则为 0。
    expect(facetCount(all, filter, 'claim', 'open', TODAY)).toBe(1);
    expect(facetCount(all, filter, 'claim', 'claimed', TODAY)).toBe(0);
    // access 组放宽：client(b) 仍应计入；不放松则为 0。
    expect(facetCount(all, filter, 'access', 'client', TODAY)).toBe(1);
  });

  it('八组计数与数据一致', () => {
    const f = defaultFilter();
    const counts = (group: FacetGroup, values: readonly string[]) =>
      values.map((value) => facetCount(all, f, group, value, TODAY));

    expect(counts('claim', CLAIM_STATES)).toEqual([0, 1, 0, 1, 0, 1, 0]);
    expect(counts('holding', HOLDING_STATES)).toEqual([2, 1, 0, 0, 0]);
    expect(counts('assetType', ASSET_TYPES)).toEqual(
      ASSET_TYPES.map((value) => (value === 'token_quota' ? 2 : value === 'credits' ? 1 : 0))
    );
    expect(counts('unit', UNITS)).toEqual(
      UNITS.map((value) => (value === 'usd' || value === 'credits' || value === 'tokens' ? 1 : 0))
    );
    expect(counts('eligibility', ELIGIBILITIES)).toEqual(
      ELIGIBILITIES.map((value) => (value === 'student' ? 3 : 0))
    );
    expect(counts('provider', ['wiro', 'qoder', 'capy'])).toEqual([1, 1, 1]);
    expect(counts('mode', ACQUISITION_MODES)).toEqual(
      ACQUISITION_MODES.map((value) => (value === 'manual' ? 2 : value === 'none' ? 1 : 0))
    );
    expect(counts('access', ACCESS_CHANNELS)).toEqual(
      ACCESS_CHANNELS.map((value) => (value === 'api' ? 2 : value === 'client' ? 1 : 0))
    );
  });

  it('facetCounts 批量结果与逐个 facetCount 完全一致', () => {
    const f = { ...defaultFilter(), claim: ['claimed' as const], access: ['api' as const] };
    const groups: Array<[FacetGroup, readonly string[]]> = [
      ['claim', CLAIM_STATES],
      ['holding', HOLDING_STATES],
      ['assetType', ASSET_TYPES],
      ['unit', UNITS],
      ['eligibility', ELIGIBILITIES],
      ['provider', ['wiro', 'qoder', 'capy']],
      ['mode', ACQUISITION_MODES],
      ['access', ACCESS_CHANNELS]
    ];

    for (const [group, values] of groups) {
      const batch = facetCounts(all, f, group, values, TODAY);
      for (const value of values) {
        expect(batch[value]).toBe(facetCount(all, f, group, value, TODAY));
      }
    }
  });
});

describe('排序全序', () => {
  const permutations = [
    [openOffer, claimedOffer, noDeadline],
    [claimedOffer, noDeadline, openOffer],
    [noDeadline, openOffer, claimedOffer],
    [claimedOffer, openOffer, noDeadline]
  ];

  function expectOrder(sort: SortMode, expected: string[]): void {
    for (const items of permutations) {
      expect(applyFilter(items, { ...defaultFilter(), sort }, TODAY).map((o) => o.id)).toEqual(
        expected
      );
    }
  }

  it('五种排序的 id 顺序不随输入顺序变化', () => {
    expectOrder('smart', ['a', 'c', 'b']);
    expectOrder('urgency', ['a', 'b', 'c']);
    expectOrder('updated', ['a', 'b', 'c']);
    expectOrder('priority', ['a', 'b', 'c']);
    expectOrder('provider', ['c', 'b', 'a']);
  });

  it('排序不修改输入数组', () => {
    const input = [...all];
    applyFilter(input, { ...defaultFilter(), sort: 'provider' }, TODAY);
    expect(input.map((offer) => offer.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('today 跨日', () => {
  it('daily 已领在次日回到可领', () => {
    const filter = { ...defaultFilter(), claim: ['claimed' as const] };
    expect(applyFilter(all, filter, TODAY).map((o) => o.id)).toEqual(['b']);
    expect(applyFilter(all, filter, '2026-11-30').map((o) => o.id)).toEqual([]);
  });

  it('「今天截止」与 7 天窗口随 today 变化', () => {
    const todayFilter = { ...defaultFilter(), deadline: 'today' as const };
    expect(applyFilter(all, todayFilter, '2026-12-05').map((o) => o.id)).toEqual(['a']);
    expect(applyFilter(all, todayFilter, '2026-12-06').map((o) => o.id)).toEqual([]);

    const next7 = { ...defaultFilter(), deadline: 'next7' as const };
    expect(applyFilter(all, next7, '2026-12-05').map((o) => o.id)).toEqual(['a']);
    expect(applyFilter(all, next7, '2026-12-06').map((o) => o.id)).toEqual([]);
  });

  it('待复核 30 天边界', () => {
    const edge = makeOffer({ id: 'edge', verifiedAt: '2026-10-30' });
    const review = { ...defaultFilter(), review: 'due' as const };
    expect(applyFilter([edge], review, '2026-11-29').map((o) => o.id)).toEqual([]);
    expect(applyFilter([edge], review, '2026-11-30').map((o) => o.id)).toEqual(['edge']);
  });
});

describe('全文搜索范围', () => {
  const withLinks = makeOffer({
    id: 'link',
    provider: 'wiro',
    title: '学生额度',
    claimUrl: 'https://wiro.ai/student-offer',
    sourceUrl: 'https://news.example.org/daily-1129',
    access: {
      channels: ['api'],
      credential: 'api_key',
      apiCompat: 'openai',
      baseUrl: 'https://api.wiro.ai/v1'
    },
    acquisition: {
      mode: 'apply',
      requirements: ['学生证', '教育邮箱'],
      code: 'SECRET-CODE-9'
    }
  });

  it('能搜到领取链接、来源链接、接入地址与申请要求', () => {
    for (const q of ['wiro.ai', 'news.example.org', 'api.wiro.ai', '学生证', '教育邮箱']) {
      const result = applyFilter([withLinks], { ...defaultFilter(), q }, TODAY);
      expect(result.map((offer) => offer.id)).toEqual(['link']);
    }
  });

  it('券码不参与搜索（与「券码默认打码」一致）', () => {
    const result = applyFilter([withLinks], { ...defaultFilter(), q: 'SECRET-CODE-9' }, TODAY);
    expect(result).toEqual([]);
  });
});

describe('时限与优先级筛选', () => {
  const expired = makeOffer({ id: 'x1', claimWindow: { end: '2026-11-01' } });
  const dueToday = makeOffer({ id: 'x2', claimWindow: { end: TODAY } });
  const later = makeOffer({ id: 'x3', claimWindow: { end: '2026-12-20' } });
  const pool = [expired, dueToday, later];

  it('已过期只取最早截止日早于今天', () => {
    const filter = { ...defaultFilter(), deadline: 'overdue' as const };
    expect(applyFilter(pool, filter, TODAY).map((o) => o.id)).toEqual(['x1']);
  });

  it('今天截止只取截止日等于今天', () => {
    const filter = { ...defaultFilter(), deadline: 'today' as const };
    expect(applyFilter(pool, filter, TODAY).map((o) => o.id)).toEqual(['x2']);
  });

  it('30 天内含今天且不超过 30 天，排除已过期', () => {
    const filter = { ...defaultFilter(), deadline: 'next30' as const };
    expect(applyFilter(pool, filter, TODAY).map((o) => o.id)).toEqual(['x2', 'x3']);
  });

  it('按优先级 0/1/2 筛选', () => {
    const normal = makeOffer({ id: 'p0', priority: 0 });
    const watch = makeOffer({ id: 'p1', priority: 1 });
    const critical = makeOffer({ id: 'p2', priority: 2 });
    const filter = { ...defaultFilter(), priority: [1, 2] };
    const ids = applyFilter([normal, watch, critical], filter, TODAY).map((o) => o.id);
    expect(ids.sort()).toEqual(['p1', 'p2']);
  });
});
