import { describe, expect, it } from 'vitest';
import { makeOffer } from './factory';
import {
  findDuplicates,
  groupByPlatform,
  monthList,
  monthlyStats,
  mostUrgent,
  suggestRules,
  urgencyScore
} from '../src/lib/insights';
import { canonicalProvider } from '../src/lib/providers';
import { dedupeKey } from '../src/lib/transfer';

const TODAY = '2026-11-29';

describe('平台分组与合计', () => {
  it('按平台聚合数量、可领数与同单位金额', () => {
    const offers = [
      makeOffer({
        id: 'a',
        provider: 'openai',
        grants: [
          { unit: 'usd', amount: 100, scope: 'total' },
          { unit: 'credits', amount: 50, scope: 'total' }
        ]
      }),
      makeOffer({
        id: 'b',
        provider: 'openai',
        title: '另一份',
        grants: [{ unit: 'usd', amount: 20, scope: 'total' }, { unit: 'tokens', unlimited: true }]
      }),
      makeOffer({
        id: 'c',
        provider: 'qoder',
        title: '每日额度',
        status: 'claimed',
        grants: [{ unit: 'credits', amount: 100, scope: 'per_cycle' }]
      })
    ];

    const groups = groupByPlatform(offers, TODAY);
    const openai = groups.find((group) => group.provider === 'openai');
    expect(openai).toMatchObject({ count: 2, open: 2, claimed: 0 });
    expect(openai?.totals.usd).toBe(120);
    expect(openai?.totals.credits).toBe(50);
    expect(openai?.unlimited).toEqual(['tokens']);

    const qoder = groups.find((group) => group.provider === 'qoder');
    expect(qoder).toMatchObject({ count: 1, open: 0, claimed: 1 });
  });

  it('紧急度按剩余天数升序，无期限排最后', () => {
    const soon = makeOffer({ id: 'soon', claimWindow: { end: '2026-12-01' } });
    const later = makeOffer({ id: 'later', claimWindow: { end: '2026-12-20' } });
    const none = makeOffer({ id: 'none', claimWindow: {}, grants: [{ unit: 'tokens', unlimited: true }] });

    expect(urgencyScore(soon, TODAY)).toBeLessThan(urgencyScore(later, TODAY));
    expect(urgencyScore(none, TODAY)).toBe(Number.POSITIVE_INFINITY);
    expect(mostUrgent([later, none, soon], TODAY).map((offer) => offer.id)).toEqual([
      'soon',
      'later'
    ]);
  });
});

describe('月度统计', () => {
  it('统计当月新增、领取与过期', () => {
    const offers = [
      makeOffer({ id: 'new', createdAt: '2026-11-02T00:00:00.000Z' }),
      makeOffer({ id: 'claimed', status: 'claimed', claimedAt: '2026-11-20' }),
      makeOffer({ id: 'expired', claimWindow: { end: '2026-11-10' }, createdAt: '2026-10-01T00:00:00.000Z' }),
      makeOffer({ id: 'deleted', deletedAt: '2026-11-05T00:00:00.000Z' })
    ];

    const stats = monthlyStats(offers, '2026-11', TODAY);
    expect(stats.added).toBe(2);
    expect(stats.claimed).toBe(1);
    expect(stats.expired).toBe(1);
  });

  it('月份列表从旧到新，连续 6 个月', () => {
    expect(monthList('2026-11-29', 6)).toEqual([
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11'
    ]);
  });
});

describe('重复建议', () => {
  it('同去重键、同标题与同链接都会提示', () => {
    const a = makeOffer({ id: 'a' });
    const b = makeOffer({ id: 'b' });
    const c = makeOffer({ id: 'c', claimWindow: { end: '2026-12-31' } });
    const d = makeOffer({ id: 'd', provider: 'capy', title: '别的', claimUrl: 'https://wiro.ai/x' });
    const e = makeOffer({ id: 'e', provider: 'wiro', title: '链接相同', claimUrl: 'https://wiro.ai/x' });

    const pairs = findDuplicates([a, b, c, d, e]);
    expect(pairs.some((pair) => pair.reason === '平台/标题/截止日相同')).toBe(true);
    expect(pairs.some((pair) => pair.reason === '同平台标题相同')).toBe(true);
    expect(pairs.some((pair) => pair.reason === '领取链接相同')).toBe(true);
  });
});

describe('本地规则建议', () => {
  it('从标题与备注建议标签和资格，跳过已有标签', () => {
    const offer = makeOffer({
      title: '学生免费 API 额度',
      notes: '需教育邮箱，限时领取',
      eligibility: ['general'],
      tags: ['限时']
    });

    const suggestion = suggestRules(offer);
    // 有资格字段的概念（学生/教育邮箱）只建议资格，不再制造标签，避免标签爆炸
    expect(suggestion.tags).toContain('免费');
    expect(suggestion.tags).not.toContain('学生');
    expect(suggestion.tags).not.toContain('教育邮箱');
    expect(suggestion.tags).not.toContain('API');
    expect(suggestion.tags).not.toContain('限时');
    expect(suggestion.eligibility).toContain('student');
    expect(suggestion.eligibility).toContain('edu_email');
    expect(suggestion.reasons.length).toBeGreaterThan(0);
  });

  it('无需补充时返回空建议', () => {
    const offer = makeOffer({
      title: '普通额度',
      notes: '',
      tags: [],
      eligibility: ['general'],
      access: { channels: [], credential: 'none', apiCompat: 'none' }
    });
    const suggestion = suggestRules(offer);
    expect(suggestion.tags).toEqual([]);
    expect(suggestion.eligibility).toEqual([]);
  });

  it('按接入渠道区分客户端与 Key 标签', () => {
    const apiKey = makeOffer({ title: '某平台 API 额度', tags: [] });
    expect(suggestRules(apiKey).tags).toContain('Key');

    const client = makeOffer({
      title: '某平台客户端额度',
      tags: [],
      access: { channels: ['client'], credential: 'account', apiCompat: 'none' }
    });
    const suggestion = suggestRules(client);
    expect(suggestion.tags).toContain('客户端');
    expect(suggestion.tags).not.toContain('Key');
  });
});

describe('平台别名归一', () => {
  it('常见别名收敛到规范 slug', () => {
    expect(canonicalProvider('ChatGPT')).toBe('openai');
    expect(canonicalProvider('Claude')).toBe('anthropic');
    expect(canonicalProvider('Gemini')).toBe('google');
    expect(canonicalProvider('Silicon Flow')).toBe('siliconflow');
    expect(canonicalProvider('wiro')).toBe('wiro');
  });

  it('去重键使用规范 slug', () => {
    const a = makeOffer({ id: 'a', provider: 'chatgpt' });
    const b = makeOffer({ id: 'b', provider: 'openai' });
    expect(dedupeKey(a)).toBe(dedupeKey(b));
  });
});

describe('月度统计的时区口径', () => {
  it('创建时间按上海月份归桶，不按 UTC 月份', () => {
    // 2026-11-30T18:00:00Z = 上海 12-01 02:00，应计入 12 月
    const offer = makeOffer({ id: 'boundary', createdAt: '2026-11-30T18:00:00.000Z' });

    expect(monthlyStats([offer], '2026-12', '2026-12-05').added).toBe(1);
    expect(monthlyStats([offer], '2026-11', '2026-12-05').added).toBe(0);
  });

  it('带时间的领取时间同样按上海月份归桶', () => {
    const offer = makeOffer({
      id: 'claimed-boundary',
      status: 'claimed',
      claimedAt: '2026-11-30T18:00:00.000Z'
    });

    expect(monthlyStats([offer], '2026-12', '2026-12-05').claimed).toBe(1);
    expect(monthlyStats([offer], '2026-11', '2026-12-05').claimed).toBe(0);
  });
});

describe('平台合计只算总额度', () => {
  it('per_cycle 额度不计入同单位合计', () => {
    const offers = [
      makeOffer({
        id: 'mix',
        provider: 'cycleco',
        grants: [
          { unit: 'usd', amount: 10, scope: 'per_cycle' },
          { unit: 'usd', amount: 5, scope: 'total' }
        ]
      })
    ];

    const [group] = groupByPlatform(offers, '2026-11-30');
    expect(group.totals.usd).toBe(5);
  });
});
