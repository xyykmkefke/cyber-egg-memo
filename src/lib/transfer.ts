import {
  ACCESS_CHANNELS,
  ACQUISITION_MODES,
  API_COMPATS,
  ASSET_TYPES,
  CADENCES,
  CREDENTIALS,
  ELIGIBILITIES,
  OFFER_STATUSES,
  RESET_CYCLES,
  UNITS
} from './labels';
import { normalizeFilter, type SavedView } from './filter';
import { newId } from './id';
import { canonicalProvider } from './providers';
import { SCHEMA_VERSION } from './types';
import type {
  AccessChannel,
  AcquisitionMode,
  ApiCompat,
  AssetType,
  Cadence,
  Credential,
  Eligibility,
  Grant,
  Offer,
  OfferStatus,
  ResetCycle,
  Unit
} from './types';

export { normalizeProvider } from './providers';

/* ------------------------------------------------------------------ */
/* 归一化与校验                                                         */
/* ------------------------------------------------------------------ */

function asString(value: unknown, max = 500): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, max);
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function asDate(value: unknown): string | undefined {
  const text = asString(value, 32);
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10) === text ? text : undefined;
}

/** 墓碑时间：只接受 YYYY-MM-DD 开头的可解析时间，任意垃圾串按「非墓碑」处理。 */
function tombstoneAt(value: unknown): string | undefined {
  const text = asString(value, 40);
  if (!text || !/^\d{4}-\d{2}-\d{2}/.test(text)) return undefined;
  return asTimestamp(text);
}

/** 毫秒/秒级 epoch → ISO；越界返回 undefined（new Date 越界会抛 RangeError）。 */
function epochToIso(value: number): string | undefined {
  if (!Number.isFinite(value)) return undefined;
  // 秒级 epoch 上限取 1e11（约公元 5138 年）；1e11~1e12 之间的毫秒戳对应
  // 1973~2001 年，沿用 1e12 阈值会把 2001 年前的毫秒戳误放大 1000 倍。
  const ms = Math.abs(value) < 1e11 ? value * 1000 : value;
  if (Math.abs(ms) > 8.64e15) return undefined;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * 字段存在但无法解析的时间戳统一归一成最旧值：不能每次回填 now（canonical/回读会漂移），
 * 也不应让它赢得同步 LWW。
 */
const OLDEST_STAMP = '1970-01-01T00:00:00.000Z';

/**
 * 时间戳归一成 ISO。导入的 JSON/CSV 可能写 `2026/12/05` 这类格式，
 * 而同步的 LWW 用字符串比较：第 5 位的 `/` 大于 `-`，旧记录会压过新记录。
 */
export function asTimestamp(value: unknown): string | undefined {
  if (typeof value === 'number') return epochToIso(value);
  const text = asString(value, 40);
  if (!text) return undefined;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

function asUrl(value: unknown): string | undefined {
  const text = asString(value, 2048);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function enumList<T extends string>(value: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(value)) return [];
  const set = new Set<string>(allowed);
  const out: T[] = [];
  for (const item of value) {
    if (typeof item === 'string' && set.has(item) && !out.includes(item as T)) out.push(item as T);
  }
  return out;
}

function coerceGrant(raw: unknown): Grant | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const grant: Grant = {
    unit: oneOf<Unit>(r.unit, UNITS, 'usd'),
    scope: r.scope === 'per_cycle' ? 'per_cycle' : 'total'
  };
  const amount = asNumber(r.amount);
  if (amount !== undefined) grant.amount = amount;
  if (r.unlimited === true) grant.unlimited = true;
  grant.validFrom = asDate(r.validFrom);
  grant.validUntil = asDate(r.validUntil);
  const validDays = asNumber(r.validDays);
  if (validDays !== undefined) grant.validDays = validDays;
  const remaining = asNumber(r.remaining);
  if (remaining !== undefined) grant.remaining = remaining;
  if (r.reset && typeof r.reset === 'object') {
    const reset = r.reset as Record<string, unknown>;
    const cycle = oneOf<ResetCycle>(reset.cycle, RESET_CYCLES, 'none');
    const anchor = asString(reset.anchor, 32);
    if (cycle !== 'none' || anchor) grant.reset = { cycle, anchor };
  }
  return grant;
}

/** 把任意外部记录收敛成合法 Offer；无法修复时返回 null。 */
export function coerceOffer(raw: unknown, now: string = new Date().toISOString()): Offer | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  // 非 slug 原文（中文平台名）是合法历史数据：归一为空时保留原文，只有真正为空才丢行。
  // 之前直接以归一结果判空，导致备份/快照/同步静默少一条记录。
  const providerText = asString(r.provider, 60) ?? '';
  const provider = canonicalProvider(providerText) || providerText;
  const title = asString(r.title, 120);
  if (!provider || !title) return null;

  const grants = Array.isArray(r.grants)
    ? r.grants.map(coerceGrant).filter((g): g is Grant => g !== null)
    : [];

  const acquisitionRaw =
    r.acquisition && typeof r.acquisition === 'object'
      ? (r.acquisition as Record<string, unknown>)
      : {};
  const costRaw =
    acquisitionRaw.cost && typeof acquisitionRaw.cost === 'object'
      ? (acquisitionRaw.cost as Record<string, unknown>)
      : undefined;
  const costAmount = costRaw ? asNumber(costRaw.amount) : undefined;
  const acquisition: Offer['acquisition'] = {
    mode: oneOf<AcquisitionMode>(acquisitionRaw.mode, ACQUISITION_MODES, 'manual')
  };
  const cadence = asString(acquisitionRaw.cadence, 16);
  if (cadence) {
    acquisition.cadence = oneOf<Cadence>(cadence, CADENCES, 'once');
  }
  const lastPeriod = asString(acquisitionRaw.lastClaimedPeriod, 32);
  if (lastPeriod) acquisition.lastClaimedPeriod = lastPeriod;
  if (Array.isArray(acquisitionRaw.requirements)) {
    acquisition.requirements = acquisitionRaw.requirements
      .filter((x): x is string => typeof x === 'string')
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  if (costAmount !== undefined) {
    acquisition.cost = { amount: costAmount, unit: costRaw?.unit === 'usd' ? 'usd' : 'cny' };
  }
  const code = asString(acquisitionRaw.code, 200);
  if (code) acquisition.code = code;

  const accessRaw =
    r.access && typeof r.access === 'object' ? (r.access as Record<string, unknown>) : {};
  const access: Offer['access'] = {
    channels: enumList<AccessChannel>(accessRaw.channels, ACCESS_CHANNELS),
    apiCompat: oneOf<ApiCompat>(accessRaw.apiCompat, API_COMPATS, 'none'),
    credential: oneOf<Credential>(accessRaw.credential, CREDENTIALS, 'none')
  };
  const baseUrl = asUrl(accessRaw.baseUrl);
  if (baseUrl) access.baseUrl = baseUrl;

  const claimRaw =
    r.claimWindow && typeof r.claimWindow === 'object'
      ? (r.claimWindow as Record<string, unknown>)
      : {};
  const availabilityRaw =
    r.availability && typeof r.availability === 'object'
      ? (r.availability as Record<string, unknown>)
      : {};
  const claimWindow = { start: asDate(claimRaw.start), end: asDate(claimRaw.end) };
  const availability = {
    start: asDate(availabilityRaw.start),
    end: asDate(availabilityRaw.end)
  };

  const quantityRaw =
    r.quantity && typeof r.quantity === 'object' ? (r.quantity as Record<string, unknown>) : undefined;
  const total = quantityRaw ? asNumber(quantityRaw.total) : undefined;
  const used = quantityRaw ? asNumber(quantityRaw.used) : undefined;
  const quantity =
    total !== undefined && total > 0
      ? { total, used: Math.max(0, Math.min(total, used ?? 0)) }
      : undefined;

  const tags = Array.isArray(r.tags)
    ? r.tags
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter(Boolean)
        .filter((t, i, arr) => arr.indexOf(t) === i)
        .slice(0, 20)
    : [];

  const priorityRaw = asNumber(r.priority);
  const priority = priorityRaw === 1 || priorityRaw === 2 ? priorityRaw : 0;

  const createdAt = asTimestamp(r.createdAt) ?? (r.createdAt === undefined ? now : OLDEST_STAMP);
  const updatedAt = asTimestamp(r.updatedAt) ?? createdAt;
  const rev = Math.max(0, Math.floor(asNumber(r.rev) ?? 0));
  const clientId = asString(r.clientId, 80) ?? '';
  // 与 store.saveOffer 同一口径：只有「已领」或「自动到账」保留领取痕迹。导入/同步来的
  // 未领记录若带着 claimedAt，时限筛选与紧急度排序会按一个从未发生的领取日算出假截止日；
  // 自动到账的领取日就是到账日，是「领取后 N 天」到期的依据，必须保留。
  const status = oneOf<OfferStatus>(r.status, OFFER_STATUSES, 'unclaimed');
  const keepClaimTraces = status === 'claimed' || acquisition.mode === 'auto';
  if (!keepClaimTraces) delete acquisition.lastClaimedPeriod;

  return {
    id: asString(r.id, 80) ?? '',
    provider,
    providerLabel: asString(r.providerLabel, 60),
    title,
    assetType: oneOf<AssetType>(r.assetType, ASSET_TYPES, 'token_quota'),
    eligibility:
      enumList<Eligibility>(r.eligibility, ELIGIBILITIES).length > 0
        ? enumList<Eligibility>(r.eligibility, ELIGIBILITIES)
        : ['general'],
    grants,
    quantity,
    acquisition,
    claimWindow,
    availability,
    usageDeadline: asDate(r.usageDeadline),
    access,
    status,
    claimedAt: keepClaimTraces ? asDate(r.claimedAt) : undefined,
    tags,
    notes: asString(r.notes, 2000),
    claimUrl: asUrl(r.claimUrl),
    sourceUrl: asUrl(r.sourceUrl),
    verifiedAt: asDate(r.verifiedAt),
    priority,
    createdAt,
    updatedAt,
    deletedAt: tombstoneAt(r.deletedAt),
    rev,
    clientId
  };
}

export function coerceView(raw: unknown, now: string = new Date().toISOString()): SavedView | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = asString(r.name, 40);
  if (!name) return null;
  return {
    id: asString(r.id, 80) ?? newId(),
    name,
    filter: normalizeFilter(r.filter),
    createdAt: asTimestamp(r.createdAt) ?? (r.createdAt === undefined ? now : OLDEST_STAMP),
    updatedAt: asTimestamp(r.updatedAt) ?? (r.updatedAt === undefined ? now : OLDEST_STAMP)
  };
}

/* ------------------------------------------------------------------ */
/* 去重与导入计划                                                       */
/* ------------------------------------------------------------------ */

/** 去重键：平台 + 标题 + 领取/可用窗口截止日。非 slug 平台保留原文，避免中文名互相吞并。 */
export function dedupeKeyFrom(provider: string, title: string, windowEnd = ''): string {
  return `${canonicalProvider(provider) || provider.trim()}|${title.trim().toLowerCase()}|${windowEnd}`;
}

export function dedupeKey(offer: Offer): string {
  const windowEnd = offer.claimWindow?.end ?? offer.availability?.end ?? '';
  return dedupeKeyFrom(offer.provider, offer.title, windowEnd);
}

export type ConflictMode = 'skip' | 'overwrite' | 'new';
export type ImportAction = 'new' | 'update' | 'skip';

export interface ImportEntry {
  offer: Offer;
  action: ImportAction;
  existingId?: string;
  reason?: string;
}

export interface ImportPlan {
  entries: ImportEntry[];
  counts: Record<ImportAction, number>;
}

export function planImport(existing: Offer[], incoming: Offer[], mode: ConflictMode): ImportPlan {
  const byKey = new Map<string, Offer>();
  for (const offer of existing) {
    const key = dedupeKey(offer);
    if (!byKey.has(key)) byKey.set(key, offer);
  }

  const seen = new Set<string>();
  const entries: ImportEntry[] = [];
  for (const offer of incoming) {
    const key = dedupeKey(offer);
    if (seen.has(key)) {
      entries.push({ offer, action: 'skip', reason: '本次导入内重复' });
      continue;
    }
    seen.add(key);

    // 墓碑只用于同步删除；导入/恢复不能拿它覆盖本地存活记录，也不该作为新记录落库。
    if (offer.deletedAt) {
      entries.push({ offer, action: 'skip', reason: '删除墓碑不参与导入' });
      continue;
    }

    const found = byKey.get(key);
    if (!found) {
      entries.push({ offer, action: 'new' });
    } else if (mode === 'skip') {
      entries.push({
        offer,
        action: 'skip',
        existingId: found.id,
        reason: '已存在相同平台/标题/截止日'
      });
    } else if (mode === 'overwrite') {
      entries.push({ offer, action: 'update', existingId: found.id });
    } else {
      entries.push({ offer, action: 'new', reason: '作为新副本导入' });
    }
  }

  const counts: Record<ImportAction, number> = { new: 0, update: 0, skip: 0 };
  for (const entry of entries) counts[entry.action]++;
  return { entries, counts };
}

/* ------------------------------------------------------------------ */
/* JSON 备份                                                            */
/* ------------------------------------------------------------------ */

export interface BackupPayload {
  app: string;
  schemaVersion: number;
  exportedAt: string;
  offers: Offer[];
  views: SavedView[];
}

/** 解析结果：被丢弃的条目数要和成功条目一起报出来，避免导入静默丢数据。 */
export interface ParseReport {
  offers: Offer[];
  /** 解析失败被丢弃的条目数（平台为空或不是英文 slug、缺标题等）。 */
  skipped: number;
}

export interface BackupReport extends ParseReport {
  views: SavedView[];
  /** 解析失败被丢弃的视图数（缺名字等）；restore 需要据此拒绝覆盖。 */
  skippedViews: number;
  /** 异源或更高 schema 的备份：调用方必须整体拒绝，不能降级入库。 */
  unsupported?: 'app' | 'version';
}

export interface ParseSummary {
  canImport: boolean;
  skipped: number;
  skippedViews: number;
}

/** 导入预览判定：记录或视图任一可导入就继续；跳过数按记录/视图分开统计。 */
export function summarizeParse(report: {
  offers: unknown[];
  views?: unknown[];
  skipped: number;
  skippedViews?: number;
}): ParseSummary {
  return {
    canImport: report.offers.length + (report.views?.length ?? 0) > 0,
    skipped: report.skipped,
    skippedViews: report.skippedViews ?? 0
  };
}

export interface ViewImportPreview {
  added: number;
  updated: number;
  skipped: number;
  /** 本次会实际写入的视图数（跳过模式下同名的不会写入）。 */
  actionable: number;
}

/**
 * 视图导入预览，与 importOffers 的顺序语义一致：同名出现在已有集合或本次已出现时，
 * overwrite 计更新、skip/new 计跳过；首次出现计新增。
 */
export function computeViewPreview(
  pendingViews: Pick<SavedView, 'name'>[],
  existingNames: Iterable<string>,
  mode: ConflictMode
): ViewImportPreview {
  const existing = new Set(existingNames);
  const seen = new Set<string>();
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const view of pendingViews) {
    const duplicate = existing.has(view.name) || seen.has(view.name);
    if (!duplicate) {
      added++;
      seen.add(view.name);
    } else if (mode === 'overwrite') {
      updated++;
    } else {
      skipped++;
    }
  }
  return { added, updated, skipped, actionable: added + (mode === 'overwrite' ? updated : 0) };
}

export function buildBackup(
  offers: Offer[],
  views: SavedView[],
  exportedAt: string = new Date().toISOString()
): string {
  const payload: BackupPayload = {
    app: 'cyber-egg-memo',
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    offers,
    views
  };
  return JSON.stringify(payload, null, 2);
}

/** 分享/按筛选导出时剔除券码；完整备份仍保留（CSV 同样不含 code）。 */
export function redactCodes(offers: Offer[]): Offer[] {
  return offers.map((offer) => ({
    ...offer,
    acquisition: { ...offer.acquisition, code: undefined }
  }));
}

export function parseBackup(
  text: string,
  now: string = new Date().toISOString()
): BackupReport {
  const data = JSON.parse(text) as unknown;
  const container =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;

  const rawOffers = Array.isArray(data)
    ? data
    : Array.isArray(container?.offers)
      ? (container.offers as unknown[])
      : [];
  const rawViews = Array.isArray(container?.views) ? (container.views as unknown[]) : [];

  // 与同步载荷同一口径：异源或更高版本的备份不能降级入库，否则会把未知字段静默丢掉。
  if (container) {
    if (container.app !== undefined && container.app !== 'cyber-egg-memo') {
      return { offers: [], views: [], skipped: 0, skippedViews: 0, unsupported: 'app' };
    }
    if (
      container.schemaVersion !== undefined &&
      (typeof container.schemaVersion !== 'number' || container.schemaVersion > SCHEMA_VERSION)
    ) {
      return { offers: [], views: [], skipped: 0, skippedViews: 0, unsupported: 'version' };
    }
  }

  const offers = rawOffers.map((item) => coerceOffer(item, now)).filter((o): o is Offer => o !== null);
  const views = rawViews.map((item) => coerceView(item, now)).filter((v): v is SavedView => v !== null);
  return {
    offers,
    views,
    skipped: rawOffers.length - offers.length,
    skippedViews: rawViews.length - views.length
  };
}

/* ------------------------------------------------------------------ */
/* CSV                                                                  */
/* ------------------------------------------------------------------ */

export const CSV_COLUMNS = [
  'id',
  'provider',
  'providerLabel',
  'title',
  'assetType',
  'eligibility',
  'grants',
  'acquisitionMode',
  'cadence',
  'claimStart',
  'claimEnd',
  'availabilityStart',
  'availabilityEnd',
  'usageDeadline',
  'status',
  'claimedAt',
  'tags',
  'priority',
  'claimUrl',
  'sourceUrl',
  'verifiedAt',
  'notes',
  'createdAt',
  'updatedAt',
  'quantityTotal',
  'quantityUsed',
  'costAmount',
  'costUnit'
] as const;

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function grantsCell(grants: Grant[]): string {
  return grants
    .map((g) =>
      [
        g.unit,
        g.amount ?? '',
        g.unlimited ? 'inf' : '',
        g.validUntil ?? '',
        g.validDays ?? '',
        g.reset?.cycle ?? '',
        g.reset?.anchor ?? ''
      ].join(':')
    )
    .join(';');
}

/** 导出 CSV，带 UTF-8 BOM 以便 Windows Excel 直接打开；不含券码等敏感字段。 */
export function offersToCSV(offers: Offer[]): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const offer of offers) {
    const row = [
      offer.id,
      offer.provider,
      offer.providerLabel ?? '',
      offer.title,
      offer.assetType,
      offer.eligibility.join(';'),
      grantsCell(offer.grants),
      offer.acquisition.mode,
      offer.acquisition.cadence ?? '',
      offer.claimWindow?.start ?? '',
      offer.claimWindow?.end ?? '',
      offer.availability?.start ?? '',
      offer.availability?.end ?? '',
      offer.usageDeadline ?? '',
      offer.status,
      offer.claimedAt ?? '',
      offer.tags.join(';'),
      String(offer.priority),
      offer.claimUrl ?? '',
      offer.sourceUrl ?? '',
      offer.verifiedAt ?? '',
      offer.notes ?? '',
      offer.createdAt,
      offer.updatedAt,
      offer.quantity ? String(offer.quantity.total) : '',
      offer.quantity ? String(offer.quantity.used) : '',
      offer.acquisition.cost ? String(offer.acquisition.cost.amount) : '',
      offer.acquisition.cost?.unit ?? ''
    ];
    lines.push(row.map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Markdown 表格导出，便于贴进笔记。 */
export function offersToMarkdown(offers: Offer[]): string {
  // 表格里的原始 HTML 会在允许内联 HTML 的 Markdown 渲染器里执行，导出前按实体转义。
  const cell = (value: string): string =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\|/g, '\\|')
      .replace(/\r?\n/g, ' ');
  const lines = [
    '| 平台 | 标题 | 类型 | 资格 | 额度 | 状态 | 截止 | 标签 | 链接 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  ];
  for (const offer of offers) {
    const quota = offer.grants
      .map((grant) => `${formatGrantText(grant)}`)
      .join(' / ');
    const deadline = offer.claimWindow?.end ?? offer.usageDeadline ?? '';
    lines.push(
      `| ${cell(offer.provider)} | ${cell(offer.title)} | ${cell(offer.assetType)} | ${cell(
        offer.eligibility.join('、')
      )} | ${cell(quota)} | ${cell(offer.status)} | ${cell(deadline)} | ${cell(
        offer.tags.join('、')
      )} | ${cell(offer.claimUrl ?? '')} |`
    );
  }
  return `${lines.join('\n')}\n`;
}

function formatGrantText(grant: Grant): string {
  if (grant.unlimited) return `${grant.unit} ∞`;
  if (typeof grant.amount === 'number') return `${grant.unit} ${grant.amount}`;
  return grant.unit;
}

export function parseCSVGrid(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((line) => line.some((value) => value.trim() !== ''));
}

function parseGrantsCell(cell: string): Grant[] {
  if (!cell.trim()) return [];
  const grants: Grant[] = [];
  for (const segment of cell.split(';')) {
    const parts = segment.split(':').map((p) => p.trim());
    if (!parts[0]) continue;
    const grant: Grant = {
      unit: oneOf<Unit>(parts[0], UNITS, 'usd'),
      scope: 'total'
    };
    if (parts[1] && !Number.isNaN(Number(parts[1]))) grant.amount = Number(parts[1]);
    if (parts[2] === 'inf' || parts[2] === '∞') grant.unlimited = true;
    if (parts[3]) {
      const validUntil = asDate(parts[3]);
      if (validUntil) grant.validUntil = validUntil;
    }
    if (parts[4] && !Number.isNaN(Number(parts[4]))) grant.validDays = Number(parts[4]);
    if (parts[5] && parts[5] !== 'none') {
      grant.reset = {
        cycle: oneOf<ResetCycle>(parts[5], RESET_CYCLES, 'none'),
        anchor: parts[6] || undefined
      };
    }
    grants.push(grant);
  }
  return grants;
}

/** 解析本项目导出的 CSV（列顺序或表头顺序均可）。 */
export function csvToOffers(
  text: string,
  now: string = new Date().toISOString()
): ParseReport {
  const grid = parseCSVGrid(text);
  if (grid.length === 0) return { offers: [], skipped: 0 };

  const header = grid[0].map((value) => value.trim().toLowerCase());
  const hasHeader = header.includes('provider') && header.includes('title');
  const columns = hasHeader ? header : CSV_COLUMNS.map((value) => value.toLowerCase());
  const dataRows = hasHeader ? grid.slice(1) : grid;

  const at = (row: string[], name: string): string => {
    const index = columns.indexOf(name.toLowerCase());
    return index >= 0 ? (row[index] ?? '').trim() : '';
  };

  const offers: Offer[] = [];
  let skipped = 0;
  for (const row of dataRows) {
    if (!row.some((value) => value.trim() !== '')) continue;
    const raw: Record<string, unknown> = {
      id: at(row, 'id'),
      provider: at(row, 'provider'),
      providerLabel: at(row, 'providerLabel'),
      title: at(row, 'title'),
      assetType: at(row, 'assetType'),
      eligibility: at(row, 'eligibility').split(/[;；,，]/).filter(Boolean),
      grants: parseGrantsCell(at(row, 'grants')),
      acquisition: {
        mode: at(row, 'acquisitionMode'),
        cadence: at(row, 'cadence'),
        cost: { amount: at(row, 'costAmount'), unit: at(row, 'costUnit') }
      },
      quantity: {
        total: at(row, 'quantityTotal'),
        used: at(row, 'quantityUsed')
      },
      claimWindow: { start: at(row, 'claimStart'), end: at(row, 'claimEnd') },
      availability: { start: at(row, 'availabilityStart'), end: at(row, 'availabilityEnd') },
      usageDeadline: at(row, 'usageDeadline'),
      status: at(row, 'status'),
      claimedAt: at(row, 'claimedAt'),
      tags: at(row, 'tags').split(/[;；]/).filter(Boolean),
      priority: at(row, 'priority'),
      claimUrl: at(row, 'claimUrl'),
      sourceUrl: at(row, 'sourceUrl'),
      verifiedAt: at(row, 'verifiedAt'),
      notes: at(row, 'notes'),
      createdAt: at(row, 'createdAt'),
      updatedAt: at(row, 'updatedAt')
    };
    const offer = coerceOffer(raw, now);
    if (offer) offers.push(offer);
    else skipped++;
  }
  return { offers, skipped };
}

/* ------------------------------------------------------------------ */
/* 记录复制                                                            */
/* ------------------------------------------------------------------ */

/**
 * 从已有记录生成一条待保存的新记录（复制/副本共用）：
 * 清空身份字段、领取状态与核实信息，保留平台、额度、标签等可复用内容。
 */
export function freshOfferFrom(source: Offer, titleSuffix = ''): Offer {
  const copy = structuredClone(source);
  return {
    ...copy,
    id: '',
    title: titleSuffix ? `${copy.title}${titleSuffix}` : copy.title,
    status: 'unclaimed',
    claimedAt: undefined,
    verifiedAt: undefined,
    createdAt: '',
    updatedAt: '',
    deletedAt: undefined,
    rev: 0,
    clientId: '',
    acquisition: {
      ...copy.acquisition,
      lastClaimedPeriod: undefined,
      code: undefined
    },
    quantity: copy.quantity ? { total: copy.quantity.total, used: 0 } : undefined,
    grants: copy.grants.map((grant) => ({ ...grant, remaining: undefined }))
  };
}
