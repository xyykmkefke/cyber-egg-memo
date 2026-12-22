import { addDays, diffDays, periodKey } from './dates';
import type { Grant, Offer } from './types';

export type ClaimState =
  | 'not_started'
  | 'open'
  | 'closed'
  | 'claimed'
  | 'auto'
  | 'not_required'
  | 'invalid';

export type HoldingState = 'none' | 'held' | 'partial' | 'used_up' | 'expired';

export const CLAIM_STATES: ClaimState[] = [
  'not_started',
  'open',
  'closed',
  'claimed',
  'auto',
  'not_required',
  'invalid'
];

export const HOLDING_STATES: HoldingState[] = ['none', 'held', 'partial', 'used_up', 'expired'];

/** 旧版本把清空的数字框存成 null；NaN 会让 addDays 抛 RangeError，都按「未填」处理。 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function claimState(offer: Offer, today: string): ClaimState {
  if (offer.status === 'invalid') return 'invalid';
  if (offer.acquisition.mode === 'none') return 'not_required';
  if (offer.acquisition.mode === 'auto') return 'auto';

  const cadence = offer.acquisition.cadence ?? 'once';
  if (cadence === 'once') {
    if (offer.status === 'claimed') return 'claimed';
  } else {
    const period = periodKey(today, cadence);
    if (offer.acquisition.lastClaimedPeriod === period) return 'claimed';
  }

  const start = offer.claimWindow?.start;
  const end = offer.claimWindow?.end;
  if (start && today < start) return 'not_started';
  if (end && today > end) return 'closed';
  return 'open';
}

export function isGrantExpired(grant: Grant, offer: Offer, today: string): boolean {
  if (grant.validUntil && today > grant.validUntil) return true;
  if (isFiniteNumber(grant.validDays) && offer.claimedAt) {
    // 超出可表示年份（或非法输入）时 addDays 返回空串：不能参与比较，否则会被当成已过期。
    const expires = addDays(offer.claimedAt, grant.validDays);
    if (expires && today > expires) return true;
  }
  return false;
}

export function remainingTotal(offer: Offer): number | null {
  const tracked = offer.grants.filter((g) => typeof g.remaining === 'number');
  if (tracked.length === 0) return null;
  return tracked.reduce((sum, g) => sum + (g.remaining ?? 0), 0);
}

export function holdingState(offer: Offer, today: string): HoldingState {
  if (offer.status === 'invalid') return 'none';
  // 「自动到账」按设计文档注册/登录后即持有，不要求手动标记已领。
  const held = offer.status === 'claimed' || offer.acquisition.mode === 'auto';
  if (!held) return 'none';
  if (offer.usageDeadline && today > offer.usageDeadline) return 'expired';
  if (offer.grants.length > 0 && offer.grants.every((g) => isGrantExpired(g, offer, today))) {
    return 'expired';
  }

  if (offer.quantity && offer.quantity.total > 0) {
    if (offer.quantity.used >= offer.quantity.total) return 'used_up';
    if (offer.quantity.used > 0) return 'partial';
  }

  const remaining = remainingTotal(offer);
  if (remaining !== null && remaining <= 0) return 'used_up';
  return 'held';
}

export function canUseInCode(offer: Offer): boolean {
  return offer.access.channels.includes('api');
}

/** 「待复核」天数：超过 30 天未核实或从未核实；失效记录不再提示。 */
export const REVIEW_DUE_DAYS = 30;

/** 列表角标与「待复核」筛选共用这一处判断，避免两处口径漂移。 */
export function reviewDue(offer: Offer, today: string): boolean {
  if (offer.status === 'invalid') return false;
  return !offer.verifiedAt || diffDays(offer.verifiedAt, today) > REVIEW_DUE_DAYS;
}

export function clientOnly(offer: Offer): boolean {
  const channels = offer.access.channels;
  if (channels.length === 0) return false;
  return channels.every((c) => c === 'client' || c === 'ide' || c === 'web');
}

export type CheckpointKind = 'claim' | 'usage' | 'grant' | 'review' | 'closed' | 'none';

export interface NextCheckpoint {
  kind: CheckpointKind;
  /** YYYY-MM-DD；没有具体日期（待复核 / 无需处理 / 未填截止）时为 null。 */
  date: string | null;
}

/** 额度是否已经全部用完：数量口径与 grant.remaining 口径任一归零即算。 */
function usedUp(offer: Offer): boolean {
  if (offer.quantity && offer.quantity.total > 0 && offer.quantity.used >= offer.quantity.total) {
    return true;
  }
  const remaining = remainingTotal(offer);
  return remaining !== null && remaining <= 0;
}

/**
 * 生命周期感知的「下一个待办节点」：
 * - 未领取（open / not_started / closed）只看领取窗口，已领取后窗口结束不再干扰；
 * - 已领 / 自动到账 / 无需领取看使用截止、额度有效期（validUntil / validDays），最后才落到待复核；
 * - 失效或已用完给 quiet 的无需处理。
 * earliestDeadline 仍保留原语义，供时限筛选与紧急度排序使用。
 */
export function nextCheckpoint(offer: Offer, today: string): NextCheckpoint {
  const claim = claimState(offer, today);
  if (claim === 'invalid' || usedUp(offer)) return { kind: 'none', date: null };

  if (claim === 'open' || claim === 'not_started' || claim === 'closed') {
    const end = offer.claimWindow?.end;
    if (claim === 'closed') return { kind: 'closed', date: end ?? null };
    return end ? { kind: 'claim', date: end } : { kind: 'none', date: null };
  }

  // claimed / auto / not_required：领取窗口已解决，按持有后的时限推进。
  let earliest: string | null = null;
  let kind: 'usage' | 'grant' = 'usage';
  const consider = (value: string, source: 'usage' | 'grant'): void => {
    if (!value) return;
    if (earliest === null || value < earliest) {
      earliest = value;
      kind = source;
    }
  };
  if (offer.usageDeadline) consider(offer.usageDeadline, 'usage');
  for (const grant of offer.grants) {
    if (grant.validUntil) consider(grant.validUntil, 'grant');
    if (isFiniteNumber(grant.validDays) && offer.claimedAt) {
      consider(addDays(offer.claimedAt, grant.validDays), 'grant');
    }
  }
  if (earliest) return { kind, date: earliest };

  if (reviewDue(offer, today)) {
    const due = offer.verifiedAt ? addDays(offer.verifiedAt, REVIEW_DUE_DAYS + 1) : '';
    return { kind: 'review', date: due || null };
  }
  return { kind: 'none', date: null };
}

function dayPhrase(date: string, today: string): string {
  const days = diffDays(today, date);
  if (days < 0) return `已过期 ${Math.abs(days)} 天`;
  if (days === 0) return '今天截止';
  return `剩 ${days} 天`;
}

/** 账页「截止」列的紧凑文案（窄列可容纳）。 */
export function checkpointShortText(checkpoint: NextCheckpoint, today: string): string {
  if (checkpoint.kind === 'closed') return '领取已关闭';
  if (checkpoint.kind === 'review') return '未核实';
  if (checkpoint.kind === 'none' || !checkpoint.date) return '无需处理';
  return dayPhrase(checkpoint.date, today);
}

export type LedgerDeadlineKind = 'expiry' | 'claim' | 'claimed' | 'none';

export interface LedgerDeadline {
  /** 「截止」列显示的紧凑文案。 */
  text: string;
  /** 取到的日期（YYYY-MM-DD）；none 时为 null。 */
  date: string | null;
  kind: LedgerDeadlineKind;
  /** 完整说明，供列头 / 取值的 title 提示「取的是哪个日期」。 */
  title: string;
}

/** M-DD（账页列放得下，且用户一眼认得出是哪个日期）。 */
function monthDay(iso: string): string {
  return `${iso.slice(5, 7)}-${iso.slice(8, 10)}`;
}

/**
 * 账页「截止」列的取值口径（R7 走查修复，独立于生命周期 nextCheckpoint）：
 *  - 有到期日 → 显示到期日；
 *  - 没有到期日但有领取截止 → 显示领取截止；
 *  - 两者都没有 → 「无需处理」。
 * 之前直接复用 nextCheckpoint，导致「未领取但只填了到期日」时被判定为「无需处理」，
 * 且已领取后无使用截止会回退成「待复核」而丢掉原截止信息 —— 这两类走查问题都在这里收口。
 * 「到期日」= 使用截止 / 额度有效期（validUntil、claimedAt+validDays）里最早的一个。
 */
export function ledgerDeadline(offer: Offer, today: string): LedgerDeadline {
  if (offer.status === 'invalid') {
    return { text: '无需处理', date: null, kind: 'none', title: '记录已失效，无需处理' };
  }

  let expiry: string | null = null;
  const considerExpiry = (value?: string): void => {
    if (value && (expiry === null || value < expiry)) expiry = value;
  };
  if (offer.usageDeadline) considerExpiry(offer.usageDeadline);
  for (const grant of offer.grants ?? []) {
    if (grant.validUntil) considerExpiry(grant.validUntil);
    if (isFiniteNumber(grant.validDays) && offer.claimedAt) {
      considerExpiry(addDays(offer.claimedAt, grant.validDays) || undefined);
    }
  }

  const claimEnd = offer.claimWindow?.end;
  const claim = claimState(offer, today);
  const claimed = claim === 'claimed' || claim === 'auto';

  if (expiry) {
    const suffix = claimed && offer.claimedAt ? `（已于 ${offer.claimedAt} 领取）` : '';
    return { text: dayPhrase(expiry, today), date: expiry, kind: 'expiry', title: `到期日 ${expiry}${suffix}` };
  }

  if (claimEnd) {
    if (claimed) {
      const suffix = offer.claimedAt ? `（已于 ${offer.claimedAt} 领取）` : '（已领取）';
      return {
        text: `原截止 ${monthDay(claimEnd)}`,
        date: claimEnd,
        kind: 'claimed',
        title: `原领取截止 ${claimEnd}${suffix}`
      };
    }
    return { text: dayPhrase(claimEnd, today), date: claimEnd, kind: 'claim', title: `领取截止 ${claimEnd}` };
  }

  return { text: '无需处理', date: null, kind: 'none', title: '没有到期日，也没有领取截止' };
}

/** 凭证「下一步」的完整说明（含日期）。 */
export function checkpointText(checkpoint: NextCheckpoint, today: string): string {
  const date = checkpoint.date;
  switch (checkpoint.kind) {
    case 'closed':
      return date ? `领取已关闭（${date}）` : '领取已关闭';
    case 'review':
      return '未核实';
    case 'claim':
    case 'usage':
    case 'grant': {
      if (!date) return '无需处理';
      const subject =
        checkpoint.kind === 'claim' ? '领取窗口' : checkpoint.kind === 'usage' ? '使用期限' : '额度有效期';
      const days = diffDays(today, date);
      if (days < 0) return `${subject}已过期 ${Math.abs(days)} 天（${date}）`;
      if (days === 0) return `${subject}今天截止（${date}）`;
      return `${subject}剩 ${days} 天（${date}）`;
    }
    default:
      return '无需处理';
  }
}

/** 所有可能的时间点里最早的一个，用于「时限」筛选与紧急度排序。 */
export function earliestDeadline(offer: Offer): string | null {
  let earliest: string | null = null;
  // ISO 日期字符串的字典序与日期序一致：线性取最小即可，避免每次分配数组并排序。
  const consider = (value: string): void => {
    if (earliest === null || value < earliest) earliest = value;
  };
  if (offer.claimWindow?.end) consider(offer.claimWindow.end);
  if (offer.availability?.end) consider(offer.availability.end);
  if (offer.usageDeadline) consider(offer.usageDeadline);
  for (const g of offer.grants) {
    if (g.validUntil) consider(g.validUntil);
    if (isFiniteNumber(g.validDays) && offer.claimedAt) {
      const derived = addDays(offer.claimedAt, g.validDays);
      if (derived) consider(derived);
    }
  }
  return earliest;
}
