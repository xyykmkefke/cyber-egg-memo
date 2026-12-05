import { addDays } from './dates';
import { canonicalProvider } from './providers';
import {
  CLAIM_STATES,
  claimState,
  earliestDeadline,
  holdingState,
  HOLDING_STATES,
  reviewDue
} from './status';
import {
  ACCESS_CHANNELS,
  ACQUISITION_MODES,
  ASSET_TYPES,
  ELIGIBILITIES,
  UNITS
} from './labels';
import type {
  AccessChannel,
  AcquisitionMode,
  AssetType,
  Eligibility,
  Unit
} from './types';
import type { ClaimState, HoldingState } from './status';
import type { Offer } from './types';

export type SortMode = 'smart' | 'urgency' | 'updated' | 'priority' | 'provider';
export type DeadlineFilter = 'any' | 'overdue' | 'today' | 'next7' | 'next30' | 'none';
export type ReviewFilter = 'any' | 'due';

export const SORT_MODES: SortMode[] = ['smart', 'urgency', 'updated', 'priority', 'provider'];
export const DEADLINE_FILTERS: DeadlineFilter[] = [
  'any',
  'overdue',
  'today',
  'next7',
  'next30',
  'none'
];

export interface FilterState {
  q: string;
  claim: ClaimState[];
  holding: HoldingState[];
  assetType: AssetType[];
  unit: Unit[];
  eligibility: Eligibility[];
  provider: string[];
  mode: AcquisitionMode[];
  access: AccessChannel[];
  deadline: DeadlineFilter;
  review: ReviewFilter;
  priority: number[];
  tags: string[];
  tagsMode: 'any' | 'all';
  sort: SortMode;
}

export interface SavedView {
  id: string;
  name: string;
  filter: FilterState;
  createdAt: string;
  updatedAt: string;
}

export function defaultFilter(): FilterState {
  return {
    q: '',
    claim: [],
    holding: [],
    assetType: [],
    unit: [],
    eligibility: [],
    provider: [],
    mode: [],
    access: [],
    deadline: 'any',
    review: 'any',
    priority: [],
    tags: [],
    tagsMode: 'all',
    sort: 'smart'
  };
}

function pick<T extends string>(value: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(value)) return [];
  const set = new Set<string>(allowed);
  const out: T[] = [];
  for (const item of value) {
    if (typeof item === 'string' && set.has(item) && !out.includes(item as T)) out.push(item as T);
  }
  return out;
}

/** 把任意来源（URL、导入文件、旧版本）的筛选条件收敛成合法 FilterState。 */
export function normalizeFilter(input: unknown): FilterState {
  const base = defaultFilter();
  if (!input || typeof input !== 'object') return base;
  const raw = input as Record<string, unknown>;

  const q = typeof raw.q === 'string' ? raw.q.slice(0, 120) : '';
  const deadline = DEADLINE_FILTERS.includes(raw.deadline as DeadlineFilter)
    ? (raw.deadline as DeadlineFilter)
    : 'any';
  const sort = SORT_MODES.includes(raw.sort as SortMode) ? (raw.sort as SortMode) : 'smart';
  const priority = Array.isArray(raw.priority)
    ? raw.priority
        .filter((n): n is number => typeof n === 'number' && (n === 0 || n === 1 || n === 2))
        .filter((n, i, arr) => arr.indexOf(n) === i)
    : [];
  const tags: string[] = [];
  if (Array.isArray(raw.tags)) {
    const seen = new Set<string>();
    for (const t of raw.tags) {
      if (typeof t !== 'string') continue;
      const clean = t.trim();
      if (!clean || clean.length > 40 || seen.has(clean)) continue;
      seen.add(clean);
      tags.push(clean);
      if (tags.length >= 20) break;
    }
  }
  const provider: string[] = [];
  if (Array.isArray(raw.provider)) {
    const seen = new Set<string>();
    for (const p of raw.provider) {
      if (typeof p !== 'string') continue;
      const text = p.trim();
      if (!text || text.length > 40) continue;
      // 别名归一为规范 slug；中文等非 slug 原文要保留（归一为空不能当结果），
      // 否则 URL 往返会把这类平台筛选整条丢掉、刷新后筛选被悄悄放宽。
      const value = canonicalProvider(text) || text;
      if (seen.has(value)) continue;
      seen.add(value);
      provider.push(value);
      if (provider.length >= 20) break;
    }
  }

  return {
    q,
    claim: pick(raw.claim, CLAIM_STATES),
    holding: pick(raw.holding, HOLDING_STATES),
    assetType: pick(raw.assetType, ASSET_TYPES),
    unit: pick(raw.unit, UNITS),
    eligibility: pick(raw.eligibility, ELIGIBILITIES),
    provider,
    mode: pick(raw.mode, ACQUISITION_MODES),
    access: pick(raw.access, ACCESS_CHANNELS),
    deadline,
    review: raw.review === 'due' ? 'due' : 'any',
    priority,
    tags,
    tagsMode: raw.tagsMode === 'any' ? 'any' : 'all',
    sort
  };
}

const CLAIM_RANK: Record<ClaimState, number> = {
  open: 0,
  not_started: 1,
  auto: 2,
  not_required: 3,
  claimed: 4,
  closed: 5,
  invalid: 6
};

function matches(
  offer: Offer,
  filter: FilterState,
  today: string,
  q: string,
  bounds: DeadlineBounds = {}
): boolean {
  if (q) {
    const haystack = [
      offer.provider,
      offer.providerLabel ?? '',
      offer.title,
      offer.tags.join(' '),
      offer.notes ?? '',
      offer.claimUrl ?? '',
      offer.sourceUrl ?? '',
      offer.access.baseUrl ?? '',
      (offer.acquisition.requirements ?? []).join(' ')
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  if (filter.claim.length > 0 && !filter.claim.includes(claimState(offer, today))) return false;
  if (filter.holding.length > 0 && !filter.holding.includes(holdingState(offer, today))) return false;
  if (filter.assetType.length > 0 && !filter.assetType.includes(offer.assetType)) return false;
  if (filter.mode.length > 0 && !filter.mode.includes(offer.acquisition.mode)) return false;

  if (filter.unit.length > 0 && !offer.grants.some((g) => filter.unit.includes(g.unit))) return false;

  if (filter.eligibility.length > 0 && !offer.eligibility.some((e) => filter.eligibility.includes(e))) {
    return false;
  }

  if (filter.provider.length > 0 && !filter.provider.includes(offer.provider)) return false;
  if (
    filter.access.length > 0 &&
    !offer.access.channels.some((c) => filter.access.includes(c))
  ) {
    return false;
  }

  if (filter.priority.length > 0 && !filter.priority.includes(offer.priority)) return false;

  if (filter.review === 'due' && !reviewDue(offer, today)) return false;

  if (filter.tags.length > 0) {
    const hit =
      filter.tagsMode === 'all'
        ? filter.tags.every((t) => offer.tags.includes(t))
        : filter.tags.some((t) => offer.tags.includes(t));
    if (!hit) return false;
  }

  if (filter.deadline !== 'any') {
    const deadline = earliestDeadline(offer);
    if (filter.deadline === 'none') return deadline === null;
    if (!deadline) return false;
    if (filter.deadline === 'overdue') return deadline < today;
    if (filter.deadline === 'today') return deadline === today;
    if (filter.deadline === 'next7') return deadline >= today && deadline <= (bounds.next7 ?? addDays(today, 7));
    if (filter.deadline === 'next30') return deadline >= today && deadline <= (bounds.next30 ?? addDays(today, 30));
  }

  return true;
}

export function applyFilter(items: Offer[], filter: FilterState, today: string): Offer[] {
  const q = filter.q.trim().toLowerCase();
  const bounds = deadlineBounds(filter, today);
  const result = items.filter((offer) => matches(offer, filter, today, q, bounds));
  if (result.length < 2) return result;
  // 排序键按 offer 只算一次：比较器会被调用 O(n log n) 次，之前每次都重算 claim/deadline。
  const acc = sortAccessors(filter.sort, today);
  return result.sort((a, b) => compare(a, b, filter.sort, acc));
}

interface SortAccessors {
  rank: (offer: Offer) => number;
  deadline: (offer: Offer) => string | null;
}

function sortAccessors(sort: SortMode, today: string): SortAccessors {
  const ranks = new Map<Offer, number>();
  const deadlines = new Map<Offer, string | null>();
  const usesRank = sort === 'smart';
  const usesDeadline = sort === 'smart' || sort === 'urgency' || sort === 'priority';
  return {
    rank: (offer) => {
      if (!usesRank) return 0;
      if (!ranks.has(offer)) ranks.set(offer, CLAIM_RANK[claimState(offer, today)]);
      return ranks.get(offer)!;
    },
    deadline: (offer) => {
      if (!usesDeadline) return null;
      if (!deadlines.has(offer)) deadlines.set(offer, earliestDeadline(offer));
      return deadlines.get(offer)!;
    }
  };
}

interface DeadlineBounds {
  next7?: string;
  next30?: string;
}

/** next7/next30 的上界按 today 只算一次，避免每条 offer 重算 addDays。 */
function deadlineBounds(filter: FilterState, today: string): DeadlineBounds {
  return {
    next7: filter.deadline === 'next7' ? addDays(today, 7) : undefined,
    next30: filter.deadline === 'next30' ? addDays(today, 30) : undefined
  };
}

function compare(a: Offer, b: Offer, sort: SortMode, acc: SortAccessors): number {
  const base = compareKeys(a, b, sort, acc);
  // 并列时用 id 兜底，保证排序结果与输入顺序无关（列表插入/同步顺序不影响展示）。
  return base !== 0 ? base : a.id.localeCompare(b.id);
}

function compareKeys(a: Offer, b: Offer, sort: SortMode, acc: SortAccessors): number {
  if (sort === 'updated') return b.updatedAt.localeCompare(a.updatedAt);
  if (sort === 'priority') {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return byDeadline(a, b, acc);
  }
  if (sort === 'provider') {
    const p = a.provider.localeCompare(b.provider);
    return p !== 0 ? p : a.title.localeCompare(b.title);
  }
  if (sort === 'urgency') return byDeadline(a, b, acc);

  const rank = acc.rank(a) - acc.rank(b);
  if (rank !== 0) return rank;
  const d = byDeadline(a, b, acc);
  if (d !== 0) return d;
  return b.priority - a.priority;
}

function byDeadline(a: Offer, b: Offer, acc: SortAccessors): number {
  const da = acc.deadline(a);
  const db = acc.deadline(b);
  if (da === db) return 0;
  if (da === null) return 1;
  if (db === null) return -1;
  return da.localeCompare(db);
}

export type FacetGroup =
  | 'claim'
  | 'holding'
  | 'assetType'
  | 'unit'
  | 'eligibility'
  | 'provider'
  | 'mode'
  | 'access';

/** 计算某个 chip 的命中数：排除该组自身条件，其余条件照常生效。 */
export function facetCount(
  items: Offer[],
  filter: FilterState,
  group: FacetGroup,
  value: string,
  today: string
): number {
  return facetCounts(items, filter, group, [value], today)[value];
}

/**
 * 一次算出同组多个 chip 的命中数：组内条件统一放宽，只做一遍 matches，
 * 避免 App 里 30 个 chip 各扫一遍全部记录。返回键覆盖传入的全部 value（无命中为 0）。
 */
export function facetCounts<T extends string>(
  items: Offer[],
  filter: FilterState,
  group: FacetGroup,
  values: readonly T[],
  today: string
): Record<T, number> {
  const relaxed = { ...filter, [group]: [] } as unknown as FilterState;
  const q = relaxed.q.trim().toLowerCase();
  const bounds = deadlineBounds(relaxed, today);
  const counts = Object.fromEntries(values.map((value) => [value, 0])) as Record<T, number>;
  for (const offer of items) {
    if (!matches(offer, relaxed, today, q, bounds)) continue;
    for (const value of values) {
      if (matchesValue(offer, group, value, today)) counts[value]++;
    }
  }
  return counts;
}

function matchesValue(offer: Offer, group: FacetGroup, value: string, today: string): boolean {
  switch (group) {
    case 'claim':
      return claimState(offer, today) === value;
    case 'holding':
      return holdingState(offer, today) === value;
    case 'assetType':
      return offer.assetType === value;
    case 'unit':
      return offer.grants.some((g) => g.unit === value);
    case 'eligibility':
      return offer.eligibility.includes(value as Eligibility);
    case 'provider':
      return offer.provider === value;
    case 'mode':
      return offer.acquisition.mode === value;
    case 'access':
      return offer.access.channels.includes(value as AccessChannel);
  }
}
