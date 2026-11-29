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
