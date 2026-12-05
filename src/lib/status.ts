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
