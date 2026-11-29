import { defaultFilter, normalizeFilter, type FilterState } from './filter';

/** URL 里只存与默认值不同的字段，键名压到 1–2 个字符。 */
interface CompactFilter {
  q?: string;
  c?: string[];
  h?: string[];
  a?: string[];
  u?: string[];
  e?: string[];
  p?: string[];
  m?: string[];
  x?: string[];
  d?: string;
  rv?: 'due';
  r?: number[];
  t?: string[];
  tm?: 'any';
  s?: string;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
  const binary = atob(base64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** 返回不带 `#` 的 `f=...`；条件全部为默认值时返回空串。 */
export function encodeFilterHash(filter: FilterState): string {
  const compact: CompactFilter = {};
  const q = filter.q.trim();
  if (q) compact.q = q;
  if (filter.claim.length) compact.c = filter.claim;
  if (filter.holding.length) compact.h = filter.holding;
  if (filter.assetType.length) compact.a = filter.assetType;
  if (filter.unit.length) compact.u = filter.unit;
  if (filter.eligibility.length) compact.e = filter.eligibility;
  if (filter.provider.length) compact.p = filter.provider;
  if (filter.mode.length) compact.m = filter.mode;
  if (filter.access.length) compact.x = filter.access;
  if (filter.deadline !== 'any') compact.d = filter.deadline;
  if (filter.review === 'due') compact.rv = 'due';
  if (filter.priority.length) compact.r = filter.priority;
  if (filter.tags.length) compact.t = filter.tags;
  if (filter.tagsMode === 'any') compact.tm = 'any';
  if (filter.sort !== 'smart') compact.s = filter.sort;

  if (Object.keys(compact).length === 0) return '';
  return `f=${toBase64Url(JSON.stringify(compact))}`;
}

/** 解析 hash；格式非法时返回 null，由调用方回退默认视图。 */
export function decodeFilterHash(hash: string): FilterState | null {
  const raw = hash.replace(/^#/, '');
  const match = /(?:^|&)f=([^&]+)/.exec(raw);
  if (!match) return null;
  try {
    const data = JSON.parse(fromBase64Url(match[1])) as CompactFilter;
    if (!data || typeof data !== 'object') return null;
    return normalizeFilter({
      q: data.q,
      claim: data.c,
      holding: data.h,
      assetType: data.a,
      unit: data.u,
      eligibility: data.e,
      provider: data.p,
      mode: data.m,
      access: data.x,
      deadline: data.d,
      review: data.rv,
      priority: data.r,
      tags: data.t,
      tagsMode: data.tm,
      sort: data.s
    });
  } catch {
    return null;
  }
}

export function isDefaultFilter(filter: FilterState): boolean {
  return JSON.stringify(filter) === JSON.stringify(defaultFilter());
}
