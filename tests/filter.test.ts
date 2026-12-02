import { describe, expect, it } from 'vitest';
import { makeOffer } from './factory';
import { applyFilter, defaultFilter, facetCount } from '../src/lib/filter';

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
});

describe('facetCount', () => {
  it('排除自身分组后统计命中数', () => {
    const filter = { ...defaultFilter(), access: ['api' as const] };
    expect(facetCount(all, filter, 'claim', 'open', TODAY)).toBe(1);
    expect(facetCount(all, filter, 'claim', 'claimed', TODAY)).toBe(0);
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
