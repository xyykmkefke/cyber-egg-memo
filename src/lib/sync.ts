import { writable } from 'svelte/store';
import { db } from './db';
import { asTimestamp, coerceOffer, coerceView } from './transfer';
import { getClientId, load, loadViews } from './store';
import { newId } from './id';
import { broadcastChange } from './crosstab';
import { SCHEMA_VERSION } from './types';
import type { Offer } from './types';
import type { SavedView } from './filter';

export interface SyncConfig {
  token: string;
  gistId: string;
  deviceId: string;
}

export interface SyncDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
}

export interface SyncReport {
  pulled: number;
  applied: number;
  pushed: number;
  gistId: string;
  lastSyncAt: string;
  conflicts: SyncConflict[];
}

/** 两端自上次同步后都改过同一条记录，已按更新时间保留其中一版。 */
export interface SyncConflict {
  id: string;
  title: string;
  winner: 'local' | 'remote';
  localUpdatedAt: string;
  remoteUpdatedAt: string;
  local: Offer;
  remote: Offer;
}

/** 同步失败的分类，供面板给出可执行的提示。 */
export type SyncErrorKind =
  | 'auth'
  | 'permission'
  | 'rate_limit'
  | 'network'
  | 'conflict'
  | 'missing_gist'
  | 'remote_corrupt'
  | 'remote_newer'
  | 'readback'
  | 'unknown';

export interface SyncDiagnosis {
  kind: SyncErrorKind;
  title: string;
  hint: string;
  retryable: boolean;
}

export interface SyncState {
  phase: 'idle' | 'syncing' | 'ok' | 'error';
  pending: number;
  pendingOffers: number;
  pendingViews: number;
  lastSyncAt: string;
  message: string;
  hint: string;
  kind: SyncErrorKind | '';
}

export interface SyncPayload {
  app: string;
  schemaVersion: number;
  exportedAt: string;
  offers: Offer[];
  views: SavedView[];
  viewDeletes: Record<string, string>;
}

export const syncStatus = writable<SyncState>({
  phase: 'idle',
  pending: 0,
  pendingOffers: 0,
  pendingViews: 0,
  lastSyncAt: '',
  message: '',
  hint: '',
  kind: ''
});

const API = 'https://api.github.com';
const FILE_NAME = 'cyber-egg.json';
const DESCRIPTION = 'cyber-egg-memo-sync';
const CONFIG_KEY = 'gistSyncConfig';
const LAST_KEY = 'lastSyncAt';
/** 非法时间戳归一成最旧值：payload 稳定、不会赢得 LWW，也不会被当成「本地缺失」删掉。 */
const OLDEST_STAMP = '1970-01-01T00:00:00.000Z';
/** 写前新鲜读发现远端已变化时，最多重合并几次；仍变化则放弃写入，避免覆盖并发修改。 */
const MAX_WRITE_REMERGE = 2;

let serverNow = '';

/* ------------------------------------------------------------------ */
/* 配置（Token 只存本机 IndexedDB）                                     */
/* ------------------------------------------------------------------ */

export async function loadSyncConfig(): Promise<SyncConfig | null> {
  const row = await db.meta.get(CONFIG_KEY);
  const value = row?.value as Partial<SyncConfig> | undefined;
  if (!value?.token) return null;
  return {
    token: String(value.token),
    gistId: typeof value.gistId === 'string' ? value.gistId : '',
    deviceId: String(value.deviceId || (await getClientId()))
  };
}

export async function saveSyncConfig(input: {
  token: string;
  gistId?: string;
  deviceId?: string;
}): Promise<SyncConfig> {
  const config: SyncConfig = {
    token: input.token.trim(),
    gistId: (input.gistId ?? '').trim(),
    deviceId: input.deviceId || (await getClientId())
  };
  await db.meta.put({ key: CONFIG_KEY, value: config });
  return config;
}

export async function clearSyncConfig(): Promise<void> {
  await db.meta.delete(CONFIG_KEY);
}

export async function getLastSyncAt(): Promise<string> {
  const row = await db.meta.get(LAST_KEY);
  return typeof row?.value === 'string' ? row.value : '';
}

export async function getLastConflicts(): Promise<SyncConflict[]> {
  const row = await db.meta.get('lastConflicts');
  return Array.isArray(row?.value) ? (row.value as SyncConflict[]) : [];
}

/** 对单条冲突选择保留本机或远端；写入后需要再同步一次才会推到云端。 */
export async function resolveConflict(id: string, choice: 'local' | 'remote'): Promise<void> {
  const conflicts = await getLastConflicts();
  const conflict = conflicts.find((item) => item.id === id);
  if (!conflict) return;

  const source = choice === 'local' ? conflict.local : conflict.remote;
  const clientId = await getClientId();
  const now = new Date().toISOString();
  const record: Offer = {
    ...source,
    updatedAt: now,
    rev: Math.max(conflict.local.rev ?? 0, conflict.remote.rev ?? 0, source.rev ?? 0) + 1,
    clientId
  };

  await db.transaction('rw', db.offers, db.ops, db.meta, async () => {
    // 冲突条目是检测那一刻的快照：用户之后可能又编辑或删除了这条记录。
    // 直接写回旧快照会覆盖新编辑，甚至复活已删除的记录；读取、校验、写入同事务避免 TOCTOU。
    // DB 内可能存 2026/01/05 这类历史时间戳，先归一再与 ISO 快照比对。
    const current = await db.offers.get(id);
    if (
      current &&
      (asTimestamp(current.updatedAt) ?? current.updatedAt) !==
        (asTimestamp(conflict.local.updatedAt) ?? conflict.local.updatedAt)
    ) {
      throw new Error('这条记录在冲突检测后又发生了变化，请重新同步后再处理');
    }

    await db.offers.put(record);
    await db.ops.put({
      opId: newId(),
      clientId,
      ts: now,
      type: 'restore',
      entity: 'offer',
      recordId: record.id,
      patch: record
    });
    await db.meta.put({
      key: 'lastConflicts',
      value: conflicts.filter((item) => item.id !== id)
    });
  });
  await load();
  broadcastChange();
}

export async function pendingBreakdown(): Promise<{ offers: number; views: number }> {
  const last = await getLastSyncAt();
  if (!last) {
    // 首次同步不能把删除墓碑算成待同步记录，否则待同步计数虚高。
    const [offers, views] = await Promise.all([
      db.offers.filter((offer) => !offer.deletedAt).count(),
      db.views.count()
    ]);
    return { offers, views };
  }
  // 与 LWW 同口径按时间值比较：旧库里 2026/01/05 这类写法按字符串会恒大于 ISO。
  const lastMs = Date.parse(last);
  const oldestMs = Date.parse(OLDEST_STAMP);
  const isAfter = (value: string): boolean => {
    const ms = Date.parse(value);
    // 非法时间戳归为最旧值，否则字符串比较会让它一直显示为「待同步」。
    const stamp = Number.isNaN(ms) ? oldestMs : ms;
    return Number.isNaN(lastMs) ? value > last : stamp > lastMs;
  };
  const [offers, changedViews, viewDeletes] = await Promise.all([
    db.offers.filter((offer) => isAfter(offer.updatedAt)).count(),
    db.views.filter((view) => isAfter(view.updatedAt)).count(),
    db.ops
      .filter((op) => op.entity === 'view' && op.type === 'delete' && isAfter(op.ts))
      .toArray()
  ]);
  // 视图删除后表里已没有对应记录，只能从操作日志的删除墓碑统计，否则会误显示「已同步」。
  const deletedViews = new Set(viewDeletes.map((op) => op.recordId));
  return { offers, views: changedViews + deletedViews.size };
}

export async function refreshPending(): Promise<number> {
  const breakdown = await pendingBreakdown();
  const pending = breakdown.offers + breakdown.views;
  syncStatus.update((state) => ({
    ...state,
    pending,
    pendingOffers: breakdown.offers,
    pendingViews: breakdown.views
  }));
  return pending;
}

/* ------------------------------------------------------------------ */
/* GitHub Gist API                                                     */
/* ------------------------------------------------------------------ */

export class GistError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GistError';
    this.status = status;
  }
}

/** 远端载荷由更高版本/异源应用写入时的专用错误，避免被误诊为「内容损坏」而引导清空云端。 */
export class SyncPayloadError extends Error {
  code: 'remote_newer';

  constructor(code: 'remote_newer', message: string) {
    super(message);
    this.name = 'SyncPayloadError';
    this.code = code;
  }
}

/** 把底层错误归类成用户能理解、能行动的提示。 */
export function diagnoseSyncError(error: unknown): SyncDiagnosis {
  const message = error instanceof Error ? error.message : String(error);

  if (error instanceof GistError) {
    if (error.status === 401) {
      return {
        kind: 'auth',
        title: 'Token 无效或已过期',
        hint: '请在 GitHub 重新生成带 gist 权限的 Token，再回到这里保存并同步。',
        retryable: false
      };
    }
    if (error.status === 403 && /rate limit|secondary rate/i.test(message)) {
      return {
        kind: 'rate_limit',
        title: 'GitHub 限流，稍后再试',
        hint: '请求过于频繁，等待几分钟后点「重试同步」；不要连续快速点击。',
        retryable: true
      };
    }
    if (error.status === 403) {
      return {
        kind: 'permission',
        title: 'Token 权限不足',
        hint: '确认 Token 勾选了 gist 权限，且账号没有限制第三方访问。',
        retryable: false
      };
    }
    if (error.status === 404) {
      return {
        kind: 'missing_gist',
        title: 'Gist 不存在或无权限',
        hint: '清空 Gist ID 让应用重新查找或创建；如果 Gist 被删除，先确认账号一致。',
        retryable: false
      };
    }
    if (error.status === 409 || error.status === 412) {
      return {
        kind: 'conflict',
        title: '远端同时被修改',
        hint: '已自动重试仍未成功，请稍后再点「重试同步」；本地数据不会丢失。',
        retryable: true
      };
    }
    if (error.status === 429) {
      return {
        kind: 'rate_limit',
        title: 'GitHub 限流，稍后再试',
        hint: '等待几分钟后重试，或减少短时间内反复同步的次数。',
        retryable: true
      };
    }
    if (error.status === 0 || error.status >= 500) {
      return {
        kind: 'network',
        title: '网络或 GitHub 暂时不可用',
        hint: '检查网络连接后点「重试同步」；本地改动已保存，联网后会自动补同步。',
        retryable: true
      };
    }
  }

  if (error instanceof SyncPayloadError && error.code === 'remote_newer') {
    return {
      kind: 'remote_newer',
      title: '远端数据由更高版本应用写入',
      hint: '请升级应用后再同步；云端数据由更高版本写入，请勿删除或覆盖 cyber-egg.json，本地与云端数据均已保留。',
      retryable: false
    };
  }
  if (/回读校验失败/.test(message)) {
    return {
      kind: 'readback',
      title: '同步后校验不一致',
      hint: '写入内容与回读不一致，本地数据未改动；可稍后重试，若持续出现请导出 JSON 备份。',
      retryable: true
    };
  }
  if (/无法解析|截断/.test(message)) {
    return {
      kind: 'remote_corrupt',
      title: '远端 Gist 内容异常',
      hint: '已停止同步并保留本地数据。确认远端文件后，可清空 Gist 中的 cyber-egg.json 再同步。',
      retryable: false
    };
  }

  return {
    kind: 'unknown',
    title: '同步失败',
    hint: message || '未知错误，可稍后重试。',
    retryable: true
  };
}

function isRetryable(error: unknown): boolean {
  if (!(error instanceof GistError)) return false;
  return error.status === 0 || error.status === 409 || error.status === 412 || error.status === 429 || error.status >= 500;
}

async function withRetry<T>(
  run: () => Promise<T>,
  retries: number,
  sleep: (ms: number) => Promise<void>
): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= retries || !isRetryable(error)) throw error;
      attempt++;
      await sleep(300 * attempt);
    }
  }
}

function headers(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
    ...extra
  };
}

async function gistRequest(
  fetchImpl: typeof fetch,
  token: string,
  url: string,
  init?: RequestInit
): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      ...init,
      headers: headers(token, init?.headers as Record<string, string> | undefined)
    });
  } catch (error) {
    throw new GistError(0, error instanceof Error ? error.message : '网络错误');
  }
  if (!response.ok) {
    let message = `GitHub ${response.status}`;
    try {
      const body = (await response.json()) as { message?: string };
      if (body?.message) message = body.message;
    } catch {
      // 非 JSON 错误响应保留状态码
    }
    throw new GistError(response.status, message);
  }
  const dateHeader = response.headers.get('date');
  if (dateHeader) {
    const parsed = new Date(dateHeader);
    if (!Number.isNaN(parsed.getTime())) serverNow = parsed.toISOString();
  }
  return response;
}

interface GistFileBody {
  content?: string;
  truncated?: boolean;
}

interface GistBody {
  id?: string;
  description?: string;
  files?: Record<string, GistFileBody>;
}

async function findGist(fetchImpl: typeof fetch, token: string): Promise<string | null> {
  // 逐页翻到短页为止；50 页（5000 个）只是防异常响应的安全上限。
  for (let page = 1; page <= 50; page++) {
    const response = await gistRequest(
      fetchImpl,
      token,
      `${API}/gists?per_page=100&page=${page}`
    );
    const list = (await response.json()) as GistBody[];
    if (!Array.isArray(list) || list.length === 0) return null;
    for (const gist of list) {
      if (gist.description === DESCRIPTION && gist.files?.[FILE_NAME]) {
        return gist.id ?? null;
      }
    }
    if (list.length < 100) return null;
  }
  return null;
}

async function createGist(
  fetchImpl: typeof fetch,
  token: string,
  content: string
): Promise<string> {
  const response = await gistRequest(fetchImpl, token, `${API}/gists`, {
    method: 'POST',
    body: JSON.stringify({
      description: DESCRIPTION,
      public: false,
      files: { [FILE_NAME]: { content } }
    })
  });
  const body = (await response.json()) as GistBody;
  if (!body.id) throw new Error('创建 Gist 失败：响应缺少 id');
  return body.id;
}

async function readGist(
  fetchImpl: typeof fetch,
  token: string,
  gistId: string,
  options: { noStore?: boolean } = {}
): Promise<{ payload: SyncPayload | null; id: string }> {
  const response = await gistRequest(
    fetchImpl,
    token,
    `${API}/gists/${encodeURIComponent(gistId)}`,
    options.noStore ? { cache: 'no-store' } : undefined
  );
  const body = (await response.json()) as GistBody;
  const file = body.files?.[FILE_NAME];

  if (!file || !(file.content ?? '').trim()) {
    return { payload: null, id: body.id ?? gistId };
  }
  if (file.truncated) {
    throw new Error('远端 Gist 文件过大被截断，已停止同步');
  }
  const parsed = parseSyncPayloadResult(file.content ?? '');
  if (parsed.unsupported === 'version') {
    const version = parsed.remoteVersion !== undefined ? ` ${parsed.remoteVersion}` : '';
    throw new SyncPayloadError(
      'remote_newer',
      `远端数据版本${version}高于当前应用支持的 ${SCHEMA_VERSION}，请升级应用后再同步，已保留本地和云端数据`
    );
  }
  if (!parsed.payload) throw new Error('远端数据无法解析，已保留本地数据');

  return { payload: parsed.payload, id: body.id ?? gistId };
}

async function writeGist(
  fetchImpl: typeof fetch,
  token: string,
  gistId: string,
  content: string
): Promise<void> {
  // 注意：不要发送 If-Match。GitHub REST API 返回弱 ETag（W/"..."），
  // 而 RFC 7232 规定 If-Match 只接受强验证器，带上会被 GitHub 以 400 Bad Request 拒绝
  // （实测 v1.7.9 及之前每次 PATCH 都因此失败）。并发安全由「读取-合并-写回 +
  // 记录级 LWW + 写入后回读校验」保证，弱 ETag 乐观锁在 GitHub Gist 上不可用。
  await gistRequest(fetchImpl, token, `${API}/gists/${encodeURIComponent(gistId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ files: { [FILE_NAME]: { content } } })
  });
}

/* ------------------------------------------------------------------ */
/* 载荷、合并与本地应用                                                 */
/* ------------------------------------------------------------------ */

export function serializePayload(payload: SyncPayload): string {
  return JSON.stringify(normalizePayload(payload), null, 2);
}

/** 统一走 coerce，避免「本地原始对象」与「读回后经过清洗的对象」比较时产生假差异。 */
function normalizePayload(payload: SyncPayload): SyncPayload {
  const offers: Offer[] = [];
  for (const item of payload.offers) {
    const offer = coerceOffer(item);
    if (offer && offer.id) offers.push(offer);
  }
  const views: SavedView[] = [];
  for (const item of payload.views) {
    if (!item.id) continue;
    const view = coerceView(item);
    if (view) views.push(view);
  }
  const viewDeletes: Record<string, string> = {};
  for (const [id, ts] of Object.entries(payload.viewDeletes)) {
    viewDeletes[id] = asTimestamp(ts) ?? ts;
  }
  return {
    app: 'cyber-egg-memo',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: payload.exportedAt,
    offers,
    views,
    viewDeletes
  };
}

function rawId(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const id = (value as Record<string, unknown>).id;
  // 空白 id 会变成 id 为空的幽灵记录：既无法推送也无法按 id 删除。
  return typeof id === 'string' ? id.trim() : '';
}

/**
 * 远端记录的时间戳缺失或无法解析时，coerce 会用 now 回填（createdAt 缺失、updatedAt 缺失都如此），
 * 使同一份远端内容每次解析出的 canonical 都不同：写前的 no-store 新鲜读会不断判定「远端已变化」，
 * 最终误报「远端在写入前持续变化，已放弃本次写入」。这里统一归一成稳定值：
 * createdAt 缺失/非法用最旧戳；updatedAt 优先取可解析值，否则退回 createdAt，再退回最旧戳。
 */
function stableStamps(item: unknown): { createdAt: string; updatedAt: string } {
  const r = (item ?? {}) as Record<string, unknown>;
  const created = asTimestamp(r.createdAt);
  const updated = asTimestamp(r.updatedAt);
  return {
    createdAt: created ?? OLDEST_STAMP,
    updatedAt: updated ?? created ?? OLDEST_STAMP
  };
}

export function parseSyncPayload(text: string): SyncPayload | null {
  return parseSyncPayloadResult(text).payload;
}

/** 与 parseSyncPayload 同口径，但额外返回「异源/版本更高」原因，供上层区分损坏与新版本。 */
export function parseSyncPayloadResult(text: string): {
  payload: SyncPayload | null;
  unsupported?: 'app' | 'version';
  remoteVersion?: number;
} {
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    if (!data || typeof data !== 'object') return { payload: null };
    // 异源或更高版本的载荷静默合并会丢字段；缺字段的旧载荷继续兼容。
    if (data.app !== undefined && data.app !== 'cyber-egg-memo') {
      return { payload: null, unsupported: 'app' };
    }
    if (
      data.schemaVersion !== undefined &&
      (typeof data.schemaVersion !== 'number' || data.schemaVersion > SCHEMA_VERSION)
    ) {
      return {
        payload: null,
        unsupported: 'version',
        remoteVersion: typeof data.schemaVersion === 'number' ? data.schemaVersion : undefined
      };
    }
    const rawOffers = Array.isArray(data.offers) ? data.offers : [];
    const rawViews = Array.isArray(data.views) ? data.views : [];

    const offers: Offer[] = [];
    for (const item of rawOffers) {
      if (!rawId(item)) continue;
      const offer = coerceOffer(item);
      if (!offer) continue;
      // 时间戳缺失/无法解析时归一为稳定值：既保留数据按最旧值参与 LWW（不丢弃后让 PATCH 删掉远端），
      // 又避免 coerce 回填 now 导致每次新鲜读 canonical 漂移（写前误判「远端持续变化」）。
      const stamps = stableStamps(item);
      offer.createdAt = stamps.createdAt;
      offer.updatedAt = stamps.updatedAt;
      offers.push(offer);
    }

    const views: SavedView[] = [];
    for (const item of rawViews) {
      if (!rawId(item)) continue;
      const view = coerceView(item);
      if (!view) continue;
      const stamps = stableStamps(item);
      view.createdAt = stamps.createdAt;
      view.updatedAt = stamps.updatedAt;
      views.push(view);
    }

    const rawDeletes =
      data.viewDeletes && typeof data.viewDeletes === 'object' && !Array.isArray(data.viewDeletes)
        ? (data.viewDeletes as Record<string, unknown>)
        : {};
    const viewDeletes: Record<string, string> = {};
    for (const [id, ts] of Object.entries(rawDeletes)) {
      // 墓碑时间戳要归一：字符串比较下 '2026/01/05' 会大于 '2026-02-01T…'，误删更新的视图。
      // 其它设备/工具可能写秒/毫秒 epoch；asTimestamp 负责换算与越界保护，数组形状已拒绝。
      // 归一失败时保留为最旧墓碑（不参与删除），而不是直接丢弃让远端墓碑被 PATCH 删掉。
      const stamp = asTimestamp(ts) ?? OLDEST_STAMP;
      viewDeletes[id] = stamp;
    }

    return {
      payload: {
        app: typeof data.app === 'string' ? data.app : 'cyber-egg-memo',
        schemaVersion: typeof data.schemaVersion === 'number' ? data.schemaVersion : SCHEMA_VERSION,
        exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : new Date().toISOString(),
        offers,
        views,
        viewDeletes
      }
    };
  } catch {
    return { payload: null };
  }
}

/** 超过当前 24h 的时间戳视为不可信（时钟超前或被篡改），不参与 LWW 比较。 */
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

function isFutureStamp(value: string): boolean {
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > Date.now() + FUTURE_TOLERANCE_MS;
}

/** 记录级 last-write-wins；同时间比 clientId，再比 rev。 */
export function isNewerOffer(
  incoming: { updatedAt: string; clientId?: string; rev?: number },
  current: { updatedAt: string; clientId?: string; rev?: number }
): boolean {
  // 未来时间戳若参与比较会永久压过本地编辑（下一次同步即清掉冲突线索）。
  if (isFutureStamp(incoming.updatedAt)) return false;
  if (incoming.updatedAt !== current.updatedAt) return incoming.updatedAt > current.updatedAt;
  if ((incoming.clientId ?? '') !== (current.clientId ?? '')) {
    return (incoming.clientId ?? '') > (current.clientId ?? '');
  }
  return (incoming.rev ?? 0) > (current.rev ?? 0);
}

function sameOffer(a: Offer, b: Offer): boolean {
  // 固定参考时间：缺 createdAt 时两次 coerce 不再各自回填 now，避免误报冲突。
  return JSON.stringify(coerceOffer(a, OLDEST_STAMP)) === JSON.stringify(coerceOffer(b, OLDEST_STAMP));
}

export function canonicalPayload(payload: SyncPayload): string {
  const normalized = normalizePayload(payload);
  const offers = [...normalized.offers].sort((a, b) => a.id.localeCompare(b.id));
  const views = [...normalized.views].sort((a, b) => a.id.localeCompare(b.id));
  const viewDeletes = Object.fromEntries(
    Object.entries(normalized.viewDeletes).sort(([a], [b]) => a.localeCompare(b))
  );
  return JSON.stringify({ offers, views, viewDeletes });
}

/** 两个远端快照在稳定序列化下是否一致；都为空视为一致。 */
function sameRemotePayload(a: SyncPayload | null, b: SyncPayload | null): boolean {
  if (!a || !b) return a === b;
  return canonicalPayload(a) === canonicalPayload(b);
}

async function collectViewDeletes(): Promise<Record<string, string>> {
  const ops = await db.ops
    .filter((op) => op.entity === 'view' && op.type === 'delete')
    .toArray();
  const deletes: Record<string, string> = {};
  for (const op of ops) {
    const ts = asTimestamp(op.ts) ?? op.ts;
    if (!deletes[op.recordId] || ts > deletes[op.recordId]) {
      deletes[op.recordId] = ts;
    }
  }
  return deletes;
}

/** 本地库可能存有旧版本导入的非 ISO 时间戳；按字符串比较前统一归一到 ISO。 */
function withIsoStamps<T extends { createdAt: string; updatedAt: string }>(row: T): T {
  return {
    ...row,
    // 非法/缺失的创建时间也归一到固定最旧值，避免每次序列化 coerce 都回填 now。
    createdAt: asTimestamp(row.createdAt) ?? OLDEST_STAMP,
    // 非法 updatedAt 归一成固定最旧值：payload 稳定（不会每次序列化都回填 now），也不会赢得 LWW。
    updatedAt: asTimestamp(row.updatedAt) ?? OLDEST_STAMP
  };
}

async function buildLocalPayload(): Promise<SyncPayload> {
  const [offerRows, viewRows, viewDeletes] = await Promise.all([
    db.offers.toArray(),
    db.views.toArray(),
    collectViewDeletes()
  ]);
  const offers = offerRows.map(withIsoStamps);
  const views = viewRows.map(withIsoStamps);
  return {
    app: 'cyber-egg-memo',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    offers,
    views,
    viewDeletes
  };
}

export function mergePayload(
  local: SyncPayload,
  remote: SyncPayload | null,
  lastSyncAt = ''
): { merged: SyncPayload; pulled: number; conflicts: SyncConflict[] } {
  const offers = new Map<string, Offer>(local.offers.map((offer) => [offer.id, offer]));
  const conflicts: SyncConflict[] = [];
  let pulled = 0;

  for (const incoming of remote?.offers ?? []) {
    const current = offers.get(incoming.id);
    if (isFutureStamp(incoming.updatedAt)) {
      // 未来戳不可信、不采信，但也不能把远端那条删掉：本地没有就原样保留，
      // 否则时钟超前的设备数据会因下一次 PATCH 被永久删除。
      if (!current) offers.set(incoming.id, incoming);
      continue;
    }
    if (
      current &&
      lastSyncAt &&
      current.updatedAt > lastSyncAt &&
      incoming.updatedAt > lastSyncAt &&
      !sameOffer(current, incoming)
    ) {
      const remoteWins = isNewerOffer(incoming, current);
      conflicts.push({
        id: incoming.id,
        title: remoteWins ? incoming.title : current.title,
        winner: remoteWins ? 'remote' : 'local',
        localUpdatedAt: current.updatedAt,
        remoteUpdatedAt: incoming.updatedAt,
        local: current,
        remote: incoming
      });
    }
    if (!current || isNewerOffer(incoming, current)) {
      offers.set(incoming.id, incoming);
      pulled++;
    }
  }

  const viewDeletes: Record<string, string> = { ...local.viewDeletes };
  for (const [id, ts] of Object.entries(remote?.viewDeletes ?? {})) {
    if (isFutureStamp(ts)) {
      // 同理：未来墓碑不采信，但保留在 merged 里以免 PATCH 时删掉远端的删除意图。
      if (!viewDeletes[id]) viewDeletes[id] = ts;
      continue;
    }
    if (!viewDeletes[id] || ts > viewDeletes[id]) viewDeletes[id] = ts;
  }

  const views = new Map<string, SavedView>(local.views.map((view) => [view.id, view]));
  for (const incoming of remote?.views ?? []) {
    const current = views.get(incoming.id);
    if (isFutureStamp(incoming.updatedAt)) {
      if (!current) views.set(incoming.id, incoming);
      continue;
    }
    if (!current || incoming.updatedAt > current.updatedAt) {
      views.set(incoming.id, incoming);
      pulled++;
    }
  }

  // 同名视图收敛：跨设备各自保存同名视图会留下多个 id，saveView 的 where(name).first()
  // 与 renameView 都会随机命中。保留 updatedAt 较新的一份（相同时 id 较小者），
  // 其余 id 以墓碑同步删除，避免两边长期各留一份。
  const byName = new Map<string, SavedView>();
  const droppedViewIds: string[] = [];
  for (const view of views.values()) {
    const kept = byName.get(view.name);
    if (!kept) {
      byName.set(view.name, view);
      continue;
    }
    const keepIncoming =
      view.updatedAt > kept.updatedAt ||
      (view.updatedAt === kept.updatedAt && view.id.localeCompare(kept.id) < 0);
    const loser = keepIncoming ? kept : view;
    if (keepIncoming) byName.set(view.name, view);
    droppedViewIds.push(loser.id);
    if (!viewDeletes[loser.id] || loser.updatedAt > viewDeletes[loser.id]) {
      viewDeletes[loser.id] = loser.updatedAt;
    }
  }
  for (const id of droppedViewIds) views.delete(id);

  for (const [id, deletedAt] of Object.entries(viewDeletes)) {
    // 未来墓碑不参与删除，否则本地视图会被从 merged 剔除但 applyMerged 又不删，
    // 双方每轮互相覆盖、永不收敛。
    if (isFutureStamp(deletedAt)) continue;
    const view = views.get(id);
    if (!view) continue;
    if (view.updatedAt > deletedAt) {
      delete viewDeletes[id];
    } else if (deletedAt >= view.updatedAt) {
      views.delete(id);
    }
  }

  return {
    merged: {
      app: 'cyber-egg-memo',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      offers: [...offers.values()],
      views: [...views.values()],
      viewDeletes
    },
    pulled,
    conflicts
  };
}

export async function applyMerged(merged: SyncPayload): Promise<number> {
  let changed = 0;
  const mergedViewIds = new Set(merged.views.map((view) => view.id));
  const clientId = await getClientId();

  await db.transaction('rw', db.offers, db.views, db.ops, async () => {
    // 事务内读取当前值作为比较基准：事务外的快照会漏掉其他标签页在快照之后写入的记录。
    // 本地行的时间戳先归一，否则与远端 ISO 字符串比较时 '2026/01/05' 会压过 '2026-02-01'。
    const [rawOffers, rawViews] = await Promise.all([db.offers.toArray(), db.views.toArray()]);
    const localOffers = new Map(rawOffers.map((offer) => [offer.id, withIsoStamps(offer)]));
    const localViews = new Map(rawViews.map((view) => [view.id, withIsoStamps(view)]));
    // 先把本地非法时间戳写回归一值，避免每轮同步都重新归一（也让 DB 自愈）。
    for (const offer of rawOffers) {
      const fixed = withIsoStamps(offer);
      if (fixed.createdAt !== offer.createdAt || fixed.updatedAt !== offer.updatedAt) {
        await db.offers.put(fixed);
        changed++;
      }
    }
    for (const view of rawViews) {
      const fixed = withIsoStamps(view);
      if (fixed.createdAt !== view.createdAt || fixed.updatedAt !== view.updatedAt) {
        await db.views.put(fixed);
        changed++;
      }
    }
    for (const offer of merged.offers) {
      if (isFutureStamp(offer.updatedAt)) continue;
      const current = localOffers.get(offer.id);
      if (!current || isNewerOffer(offer, current)) {
        await db.offers.put(offer);
        changed++;
      }
    }
    for (const view of merged.views) {
      if (isFutureStamp(view.updatedAt)) continue;
      const current = localViews.get(view.id);
      if (!current || view.updatedAt > current.updatedAt) {
        await db.views.put(view);
        changed++;
      }
    }
    // 一次批量取出所有视图删除墓碑，避免每个墓碑各查一次 ops（大库 O(n·m)）。
    const latestDeleteByView = new Map<string, string>();
    for (const op of await db.ops
      .filter((op) => op.entity === 'view' && op.type === 'delete')
      .toArray()) {
      const ts = asTimestamp(op.ts) ?? op.ts;
      if (!latestDeleteByView.has(op.recordId) || ts > latestDeleteByView.get(op.recordId)!) {
        latestDeleteByView.set(op.recordId, ts);
      }
    }
    for (const [id, deletedAt] of Object.entries(merged.viewDeletes)) {
      if (isFutureStamp(deletedAt)) continue;
      const current = localViews.get(id);
      if (current && !mergedViewIds.has(id) && deletedAt >= current.updatedAt) {
        await db.views.delete(id);
        changed++;
      }
      // 远端墓碑落成本地 delete op：否则重建 Gist/恢复时看不到这条删除意图。
      const latest = latestDeleteByView.get(id);
      if (!latest || latest < deletedAt) {
        await db.ops.put({
          opId: newId(),
          clientId,
          ts: deletedAt,
          type: 'delete',
          entity: 'view',
          recordId: id,
          patch: { name: localViews.get(id)?.name ?? '' }
        });
        changed++;
      }
    }
  });

  if (changed > 0) {
    await load();
    await loadViews();
  }
  return changed;
}

/* ------------------------------------------------------------------ */
/* 同步主流程                                                           */
/* ------------------------------------------------------------------ */

interface RunResult {
  pulled: number;
  applied: number;
  pushed: number;
  gistId: string;
  created: boolean;
  conflicts: SyncConflict[];
}

async function runSync(
  config: SyncConfig,
  fetchImpl: typeof fetch
): Promise<RunResult> {
  const local = await buildLocalPayload();

  let gistId = config.gistId;
  if (!gistId) {
    gistId = (await findGist(fetchImpl, config.token)) ?? '';
  }

  if (!gistId) {
    const content = serializePayload(local);
    const createdId = await createGist(fetchImpl, config.token, content);
    const check = await readGist(fetchImpl, config.token, createdId);
    if (!check.payload || canonicalPayload(check.payload) !== canonicalPayload(local)) {
      throw new Error('回读校验失败：新建 Gist 内容不一致');
    }
    return {
      pulled: 0,
      applied: 0,
      pushed: local.offers.length + local.views.length,
      gistId: createdId,
      created: true,
      conflicts: []
    };
  }

  const remote = await readGist(fetchImpl, config.token, gistId);
  const lastSyncAt = await getLastSyncAt();
  let { merged, pulled, conflicts } = mergePayload(local, remote.payload, lastSyncAt);
  let applied = await applyMerged(merged);

  let pushed = 0;
  if (!remote.payload || canonicalPayload(merged) !== canonicalPayload(remote.payload)) {
    // GitHub Gist 的 ETag 是弱验证器，If-Match 会被 400 拒绝；写前只能重读远端兜住并发窗口。
    let basedOn = remote.payload;
    let skipWrite = false;
    for (let attempt = 0; ; attempt++) {
      const latest = await readGist(fetchImpl, config.token, gistId, { noStore: true });
      if (sameRemotePayload(latest.payload, basedOn)) break;
      if (attempt >= MAX_WRITE_REMERGE) {
        throw new Error('远端在写入前持续变化，已放弃本次写入（本地数据未改动），请稍后重试');
      }
      // 远端已被另一设备改动：基于最新远端重新合并，而不是用旧快照覆盖它。
      const next = mergePayload(await buildLocalPayload(), latest.payload, lastSyncAt);
      merged = next.merged;
      pulled += next.pulled;
      // 重合并已把首轮结果应用到本地，同一条不再产出冲突；按 id 去重追加，
      // 不能整体覆盖，否则用户会丢失首轮检测到的冲突记录。
      const byId = new Map(conflicts.map((item) => [item.id, item]));
      for (const item of next.conflicts) if (!byId.has(item.id)) byId.set(item.id, item);
      conflicts = [...byId.values()];
      applied += await applyMerged(merged);
      basedOn = latest.payload;
      if (sameRemotePayload(merged, latest.payload)) {
        skipWrite = true;
        break;
      }
    }

    if (!skipWrite) {
      const content = serializePayload(merged);
      await writeGist(fetchImpl, config.token, gistId, content);
      const check = await readGist(fetchImpl, config.token, gistId);
      if (!check.payload || canonicalPayload(check.payload) !== canonicalPayload(merged)) {
        throw new Error('回读校验失败：远端内容与写入不一致');
      }
      pushed = merged.offers.length + merged.views.length;
    }
  }

  return { pulled, applied, pushed, gistId, created: false, conflicts };
}

export async function syncNow(config: SyncConfig, deps: SyncDeps = {}): Promise<SyncReport> {
  const fetchImpl = deps.fetch ?? fetch;
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const retries = deps.retries ?? 3;

  syncStatus.update((state) => ({
    ...state,
    phase: 'syncing',
    message: '同步中…',
    hint: '',
    kind: ''
  }));
  serverNow = '';

  try {
    const result = await withRetry(() => runSync(config, fetchImpl), retries, sleep);

    if (result.gistId !== config.gistId) {
      await saveSyncConfig({
        token: config.token,
        gistId: result.gistId,
        deviceId: config.deviceId
      });
    }

    const clientNow = new Date().toISOString();
    const skew = serverNow
      ? Math.abs(Date.parse(serverNow) - Date.parse(clientNow))
      : Number.POSITIVE_INFINITY;
    // 服务端时间只用于小幅校正，且取两者较早值：本机时钟偏慢时若直接用 serverNow，
    // lastSyncAt 会落在本机新写入之后，导致待同步统计与冲突检测漏掉这些改动。
    const lastSyncAt =
      serverNow && skew < 120_000
        ? new Date(Math.min(Date.parse(serverNow), Date.parse(clientNow))).toISOString()
        : clientNow;
    const clockHint =
      serverNow && skew >= 120_000
        ? `本机时钟与 GitHub 服务端相差约 ${Math.round(skew / 60_000)} 分钟，已按本机时间记录同步点，如冲突检测异常请先校准时钟。`
        : '';
    await db.meta.put({ key: LAST_KEY, value: lastSyncAt });
    await db.meta.put({ key: 'lastConflicts', value: result.conflicts });
    const breakdown = await pendingBreakdown();
    const conflictNote =
      result.conflicts.length > 0 ? `，冲突 ${result.conflicts.length} 条` : '';
    syncStatus.set({
      phase: 'ok',
      pending: breakdown.offers + breakdown.views,
      pendingOffers: breakdown.offers,
      pendingViews: breakdown.views,
      lastSyncAt,
      message: result.created
        ? `已创建 secret Gist，上传 ${result.pushed} 条`
        : `拉取 ${result.pulled} 条，应用 ${result.applied} 条，上传 ${result.pushed} 条${conflictNote}`,
      hint: clockHint,
      kind: ''
    });

    return { ...result, lastSyncAt };
  } catch (error) {
    const diagnosis = diagnoseSyncError(error);
    syncStatus.update((state) => ({
      ...state,
      phase: 'error',
      message: diagnosis.title,
      hint: diagnosis.hint,
      kind: diagnosis.kind
    }));
    throw error;
  }
}

export async function initSync(deps: SyncDeps = {}): Promise<SyncReport | null> {
  await refreshPending();
  const lastSyncAt = await getLastSyncAt();
  if (lastSyncAt) syncStatus.update((state) => ({ ...state, lastSyncAt }));

  const config = await loadSyncConfig();
  if (!config) return null;
  try {
    return await syncNow(config, deps);
  } catch {
    return null;
  }
}
