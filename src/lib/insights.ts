import { diffDays, monthISO } from './dates';
import { claimState, earliestDeadline } from './status';
import { dedupeKey } from './transfer';
import type { Eligibility, Offer, Unit } from './types';

/* ------------------------------------------------------------------ */
/* 平台分组与同单位合计                                                 */
/* ------------------------------------------------------------------ */

export interface PlatformGroup {
  provider: string;
  count: number;
  open: number;
  claimed: number;
  totals: Partial<Record<Unit, number>>;
  unlimited: Unit[];
}

export function groupByPlatform(offers: Offer[], today: string): PlatformGroup[] {
  const groups = new Map<string, PlatformGroup>();

  for (const offer of offers) {
    if (offer.deletedAt) continue;
    const provider = offer.provider || 'unknown';
    let group = groups.get(provider);
    if (!group) {
      group = { provider, count: 0, open: 0, claimed: 0, totals: {}, unlimited: [] };
      groups.set(provider, group);
    }

    group.count++;
    const state = claimState(offer, today);
    if (state === 'open' || state === 'not_started') group.open++;
    if (state === 'claimed') group.claimed++;

    for (const grant of offer.grants) {
      // 每周期额度（如「每日 100 积分」）不是总额度，按规范不参与同单位合计。
      if (grant.scope === 'per_cycle') continue;
      if (grant.unlimited) {
        if (!group.unlimited.includes(grant.unit)) group.unlimited.push(grant.unit);
        continue;
      }
      if (typeof grant.amount !== 'number') continue;
      group.totals[grant.unit] = (group.totals[grant.unit] ?? 0) + grant.amount;
    }
  }

  return [...groups.values()].sort(
    (a, b) => b.count - a.count || a.provider.localeCompare(b.provider)
  );
}

export function urgencyScore(offer: Offer, today: string): number {
  const deadline = earliestDeadline(offer);
  if (!deadline) return Number.POSITIVE_INFINITY;
  return diffDays(today, deadline);
}

export function mostUrgent(offers: Offer[], today: string, limit = 5): Offer[] {
  return offers
    .filter((offer) => !offer.deletedAt && earliestDeadline(offer) !== null)
    .sort((a, b) => urgencyScore(a, today) - urgencyScore(b, today))
    .slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* 月度统计                                                             */
/* ------------------------------------------------------------------ */

export interface MonthlyStats {
  month: string;
  added: number;
  claimed: number;
  expired: number;
}

export function monthlyStats(offers: Offer[], month: string, today: string): MonthlyStats {
  let added = 0;
  let claimed = 0;
  let expired = 0;

  for (const offer of offers) {
    if (offer.deletedAt) continue;
    if (monthISO(offer.createdAt) === month) added++;
    if (offer.claimedAt && monthISO(offer.claimedAt) === month) claimed++;

    const deadline = earliestDeadline(offer);
    if (
      deadline &&
      monthISO(deadline) === month &&
      deadline < today &&
      offer.status !== 'invalid'
    ) {
      expired++;
    }
  }

  return { month, added, claimed, expired };
}

/** 以 today 所在月为终点，返回连续 count 个月的 YYYY-MM（从旧到新）。 */
export function monthList(today: string, count = 6): string[] {
  const cursor = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  const months: string[] = [];
  for (let i = 0; i < count; i++) {
    months.unshift(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }
  return months;
}

/* ------------------------------------------------------------------ */
/* 重复建议                                                             */
/* ------------------------------------------------------------------ */

export interface DuplicatePair {
  a: Offer;
  b: Offer;
  reason: string;
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[\s\-_·:：,，.。()（）[\]【】]/g, '');
}

function collect(
  groups: Map<string, Offer[]>,
  key: string,
  offer: Offer
): void {
  if (!key) return;
  const list = groups.get(key);
  if (list) list.push(offer);
  else groups.set(key, [offer]);
}

/** 本地启发式：同去重键、同平台同标题、同领取链接，仅提示不自动合并。 */
export function findDuplicates(offers: Offer[], limit = 20): DuplicatePair[] {
  const live = offers.filter((offer) => !offer.deletedAt);
  const byKey = new Map<string, Offer[]>();
  const byTitle = new Map<string, Offer[]>();
  const byUrl = new Map<string, Offer[]>();

  for (const offer of live) {
    collect(byKey, dedupeKey(offer), offer);
    collect(byTitle, `${offer.provider}|${normalizeTitle(offer.title)}`, offer);
    if (offer.claimUrl) collect(byUrl, offer.claimUrl, offer);
  }

  const pairs: DuplicatePair[] = [];
  const seen = new Set<string>();

  function push(list: Offer[], reason: string): void {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const id = [list[i].id, list[j].id].sort().join('|');
        if (seen.has(id)) continue;
        seen.add(id);
        pairs.push({ a: list[i], b: list[j], reason });
        if (pairs.length >= limit) return;
      }
    }
  }

  for (const list of byKey.values()) if (list.length > 1) push(list, '平台/标题/截止日相同');
  for (const list of byTitle.values()) if (list.length > 1) push(list, '同平台标题相同');
  for (const list of byUrl.values()) if (list.length > 1) push(list, '领取链接相同');

  return pairs;
}

/* ------------------------------------------------------------------ */
/* 本地规则建议                                                         */
/* ------------------------------------------------------------------ */

interface Rule {
  pattern: RegExp;
  /** 只保留没有结构化字段支撑的横切标签；有资格字段的概念只写 eligibility，避免标签爆炸。 */
  tags?: string[];
  eligibility?: Eligibility;
  reason: string;
}

const RULES: Rule[] = [
  { pattern: /学生|student|校园|campus|学信/i, eligibility: 'student', reason: '提到学生' },
  { pattern: /edu|教育邮箱|校园邮箱/i, eligibility: 'edu_email', reason: '提到教育邮箱' },
  {
    pattern: /新用户|new user|首次|注册送|signup/i,
    eligibility: 'new_user',
    reason: '提到新用户'
  },
  { pattern: /邀请|invite|referral/i, eligibility: 'invite', reason: '提到邀请' },
  {
    pattern: /开源|open[ -]?source/i,
    eligibility: 'open_source',
    reason: '提到开源'
  },
  { pattern: /科研|research|学术/i, eligibility: 'research', reason: '提到科研' },
  { pattern: /免费|free|试用|trial|白嫖/i, tags: ['免费'], reason: '提到免费/试用' },
  { pattern: /限时|limited|截止|过期|expire/i, tags: ['限时'], reason: '提到限时/截止' }
];

export interface RuleSuggestion {
  tags: string[];
  eligibility: Eligibility[];
  reasons: string[];
}

export function suggestRules(offer: Offer, limitRules = 12): RuleSuggestion {
  const text = `${offer.title} ${offer.notes ?? ''} ${offer.tags.join(' ')}`;
  const tags = new Set<string>();
  const eligibility = new Set<Eligibility>();
  const reasons: string[] = [];

  // 接入方式标签：额度只在自家客户端/IDE 里用，还是拿 API Key 到处接，这是阅读时最关心的区分。
  if (offer.access.channels.includes('api')) {
    if (!offer.tags.includes('Key')) {
      tags.add('Key');
      reasons.push('API Key 接入，额度可接到任意工具');
    }
  } else if (offer.access.channels.some((c) => c === 'client' || c === 'ide')) {
    if (!offer.tags.includes('客户端')) {
      tags.add('客户端');
      reasons.push('额度只能在自家客户端/IDE 内使用');
    }
  }

  for (const rule of RULES) {
    if (!rule.pattern.test(text)) continue;
    const newTags = (rule.tags ?? []).filter((tag) => !offer.tags.includes(tag));
    const newEligibility =
      rule.eligibility && !offer.eligibility.includes(rule.eligibility) ? rule.eligibility : null;
    if (newTags.length === 0 && !newEligibility) continue;

    if (reasons.length >= limitRules) break;
    reasons.push(rule.reason);
    newTags.forEach((tag) => tags.add(tag));
    if (newEligibility) eligibility.add(newEligibility);
  }

  return { tags: [...tags], eligibility: [...eligibility], reasons };
}
