import { addDays, periodKey } from './dates';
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

export type AvailabilityState = 'none' | 'upcoming' | 'active' | 'ended';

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

export function availabilityState(offer: Offer, today: string): AvailabilityState {
  const window = offer.availability;
  if (!window?.start && !window?.end) return 'none';
  if (window.start && today < window.start) return 'upcoming';
  if (window.end && today > window.end) return 'ended';
  return 'active';
}

export function isGrantExpired(grant: Grant, offer: Offer, today: string): boolean {
  if (grant.validUntil && today > grant.validUntil) return true;
  if (grant.validDays !== undefined && offer.claimedAt && today > addDays(offer.claimedAt, grant.validDays)) {
    return true;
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

export function clientOnly(offer: Offer): boolean {
  const channels = offer.access.channels;
  if (channels.length === 0) return false;
  return channels.every((c) => c === 'client' || c === 'ide' || c === 'web');
}

/** 所有可能的时间点里最早的一个，用于「时限」筛选与紧急度排序。 */
export function earliestDeadline(offer: Offer): string | null {
  const dates: string[] = [];
  if (offer.claimWindow?.end) dates.push(offer.claimWindow.end);
  if (offer.availability?.end) dates.push(offer.availability.end);
  if (offer.usageDeadline) dates.push(offer.usageDeadline);
  for (const g of offer.grants) {
    if (g.validUntil) dates.push(g.validUntil);
    if (g.validDays !== undefined && offer.claimedAt) dates.push(addDays(offer.claimedAt, g.validDays));
  }
  if (dates.length === 0) return null;
  return dates.sort()[0];
}
