import { writable } from 'svelte/store';
import { db } from './db';
import { coerceOffer, coerceView } from './transfer';
import { getClientId, load, loadViews } from './store';
import type { OpLog } from './types';
import type { SavedView } from './filter';

export interface SyncConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
  deviceId: string;
}

export interface SyncDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
}

export interface SyncReport {
  pushed: number;
  pulled: number;
  applied: number;
  files: number;
  lastSyncAt: string;
}

export interface SyncState {
  phase: 'idle' | 'syncing' | 'ok' | 'error';
  pending: number;
  lastSyncAt: string;
  message: string;
}

export const syncStatus = writable<SyncState>({
  phase: 'idle',
  pending: 0,
  lastSyncAt: '',
  message: ''
});

const API = 'https://api.github.com';
const CONFIG_KEY = 'syncConfig';
const LAST_KEY = 'lastSyncAt';

/* ------------------------------------------------------------------ */
/* 配置（令牌只存本机 IndexedDB，不写入仓库）                            */
/* ------------------------------------------------------------------ */

export async function loadSyncConfig(): Promise<SyncConfig | null> {
  const row = await db.meta.get(CONFIG_KEY);
  const value = row?.value as Partial<SyncConfig> | undefined;
  if (!value?.owner || !value.repo || !value.token) return null;
  return {
    owner: String(value.owner).trim(),
    repo: String(value.repo).trim(),
    branch: String(value.branch || 'main').trim(),
    token: String(value.token),
    deviceId: String(value.deviceId || (await getClientId()))
  };
}

export async function saveSyncConfig(
  input: Omit<SyncConfig, 'deviceId'> & { deviceId?: string }
): Promise<SyncConfig> {
  const config: SyncConfig = {
    owner: input.owner.trim(),
    repo: input.repo.trim(),
    branch: (input.branch || 'main').trim(),
    token: input.token.trim(),
    deviceId: input.deviceId || (await getClientId())
  };
  await db.meta.put({ key: CONFIG_KEY, value: config });
  return config;
}

export async function clearSyncConfig(): Promise<void> {
  await db.meta.delete(CONFIG_KEY);
}

export async function pendingCount(): Promise<number> {
  return db.ops.filter((op) => !op.synced).count();
}

export async function refreshPending(): Promise<number> {
  const pending = await pendingCount();
  syncStatus.update((state) => ({ ...state, pending }));
  return pending;
}

export async function getLastSyncAt(): Promise<string> {
  const row = await db.meta.get(LAST_KEY);
  return typeof row?.value === 'string' ? row.value : '';
}

/* ------------------------------------------------------------------ */
/* GitHub Contents API                                                 */
/* ------------------------------------------------------------------ */

class SyncHttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'SyncHttpError';
    this.status = status;
  }
}

function isRetryable(error: unknown): boolean {
  if (!(error instanceof SyncHttpError)) return false;
  return error.status === 0 || error.status === 429 || error.status >= 500;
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
      await sleep(200 * attempt);
    }
  }
}

function authHeaders(config: SyncConfig): Record<string, string> {
  return {
    Authorization: `Bearer ${config.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json'
  };
}

function contentsUrl(config: SyncConfig, path: string, withRef: boolean): string {
  const owner = encodeURIComponent(config.owner);
  const repo = encodeURIComponent(config.repo);
  const suffix = withRef ? `?ref=${encodeURIComponent(config.branch)}` : '';
  return `${API}/repos/${owner}/${repo}/contents/${path}${suffix}`;
}

async function request(
  fetchImpl: typeof fetch,
  config: SyncConfig,
  url: string,
  init?: RequestInit
): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      ...init,
      headers: { ...authHeaders(config), ...(init?.headers as Record<string, string> | undefined) }
    });
  } catch (error) {
    throw new SyncHttpError(0, error instanceof Error ? error.message : '网络错误');
  }
  if (response.status === 404) return response;
  if (!response.ok) {
    let message = `GitHub ${response.status}`;
    try {
      const body = (await response.json()) as { message?: string };
      if (body?.message) message = body.message;
    } catch {
      // 响应体不是 JSON 时保留状态码信息
    }
    throw new SyncHttpError(response.status, message);
  }
  return response;
}

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function decodeBase64(text: string): string {
  const clean = text.replace(/\s+/g, '');
  if (!clean) return '';
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function getFile(
  fetchImpl: typeof fetch,
  config: SyncConfig,
  path: string
): Promise<{ text: string; sha: string } | null> {
  const response = await request(fetchImpl, config, contentsUrl(config, path, true));
  if (response.status === 404) return null;
  const body = (await response.json()) as { sha?: string; content?: string };
  return { text: decodeBase64(body.content ?? ''), sha: body.sha ?? '' };
}

async function putFile(
  fetchImpl: typeof fetch,
  config: SyncConfig,
  path: string,
  text: string,
  sha?: string
): Promise<void> {
  const body: Record<string, unknown> = {
    message: `sync: append ops from ${config.deviceId}`,
    content: encodeBase64(text),
    branch: config.branch
  };
  if (sha) body.sha = sha;
  await request(fetchImpl, config, contentsUrl(config, path, false), {
    method: 'PUT',
    body: JSON.stringify(body)
  });
}

async function listOplog(
  fetchImpl: typeof fetch,
  config: SyncConfig
): Promise<Array<{ name: string; path: string }>> {
  const response = await request(fetchImpl, config, contentsUrl(config, 'oplog', true));
  if (response.status === 404) return [];
  const body = (await response.json()) as unknown;
  if (!Array.isArray(body)) return [];
  const files: Array<{ name: string; path: string }> = [];
  for (const item of body) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (entry.type === 'file' && typeof entry.name === 'string' && entry.name.endsWith('.jsonl')) {
      files.push({
        name: entry.name,
        path: typeof entry.path === 'string' ? entry.path : `oplog/${entry.name}`
      });
    }
  }
  return files;
}

/* ------------------------------------------------------------------ */
/* oplog 序列化与合并                                                   */
/* ------------------------------------------------------------------ */

export function deviceFileName(deviceId: string): string {
  const clean = deviceId
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 40);
  return clean || 'device';
}

export function serializeOps(ops: OpLog[]): string {
  return ops.map((op) => JSON.stringify(op)).join('\n');
}

export function parseOps(text: string): OpLog[] {
  const ops: OpLog[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<OpLog>;
      if (
        parsed &&
        typeof parsed.opId === 'string' &&
        typeof parsed.recordId === 'string' &&
        typeof parsed.ts === 'string' &&
        (parsed.entity === 'offer' || parsed.entity === 'view')
      ) {
        ops.push(parsed as OpLog);
      }
    } catch {
      // 单行损坏不影响整个 append-only 文件
    }
  }
  return ops;
}

/** 记录级 last-write-wins；同一时刻比较 clientId，再比较 rev。 */
export function isNewerOffer(incoming: { updatedAt: string; clientId?: string; rev?: number }, current: { updatedAt: string; clientId?: string; rev?: number }): boolean {
  if (incoming.updatedAt !== current.updatedAt) return incoming.updatedAt > current.updatedAt;
  if ((incoming.clientId ?? '') !== (current.clientId ?? '')) {
    return (incoming.clientId ?? '') > (current.clientId ?? '');
  }
  return (incoming.rev ?? 0) >= (current.rev ?? 0);
}

/** 把远端操作合并进本地；返回实际改动的记录数。本机操作会被跳过。 */
export async function applyRemoteOps(ops: OpLog[], deviceId: string): Promise<number> {
  const sorted = ops
    .filter((op) => op.clientId !== deviceId)
    .sort((a, b) => (a.ts === b.ts ? a.opId.localeCompare(b.opId) : a.ts.localeCompare(b.ts)));

  let applied = 0;
  let viewsChanged = false;

  for (const op of sorted) {
    if (op.entity === 'offer') {
      const incoming = coerceOffer(op.patch);
      if (!incoming) continue;
      incoming.id = op.recordId;
      if (op.type === 'delete' && !incoming.deletedAt) incoming.deletedAt = op.ts;
      const local = await db.offers.get(op.recordId);
      if (!local || isNewerOffer(incoming, local)) {
        await db.offers.put(incoming);
        applied++;
      }
    } else if (op.type === 'delete') {
      const existing = await db.views.get(op.recordId);
      if (existing) {
        await db.views.delete(op.recordId);
        applied++;
        viewsChanged = true;
      }
    } else {
      const incoming: SavedView | null = coerceView(op.patch);
      if (!incoming) continue;
      incoming.id = op.recordId;
      const local = await db.views.get(op.recordId);
      if (!local || incoming.updatedAt >= local.updatedAt) {
        await db.views.put(incoming);
        applied++;
        viewsChanged = true;
      }
    }

    const known = await db.ops.get(op.opId);
    if (!known) await db.ops.put({ ...op, synced: true });
  }

  if (applied > 0) await load();
  if (viewsChanged) await loadViews();
  return applied;
}

/* ------------------------------------------------------------------ */
/* 同步主流程                                                           */
/* ------------------------------------------------------------------ */

async function pushPending(
  config: SyncConfig,
  fetchImpl: typeof fetch
): Promise<number> {
  const pending = (await db.ops.filter((op) => !op.synced).toArray()).sort(
    (a, b) => (a.ts === b.ts ? a.opId.localeCompare(b.opId) : a.ts.localeCompare(b.ts))
  );
  if (pending.length === 0) return 0;

  const path = `oplog/${deviceFileName(config.deviceId)}.jsonl`;
  const existing = await getFile(fetchImpl, config, path);
  const known = new Set(parseOps(existing?.text ?? '').map((op) => op.opId));
  const unsent = pending.filter((op) => !known.has(op.opId));

  if (unsent.length > 0) {
    const prefix = existing?.text
      ? existing.text.endsWith('\n')
        ? existing.text
        : `${existing.text}\n`
      : '';
    const next = `${prefix}${serializeOps(unsent)}\n`;
    await putFile(fetchImpl, config, path, next, existing?.sha);

    // 回读校验：远端必须能读到本次写入的每一条 op
    const check = await getFile(fetchImpl, config, path);
    if (!check) throw new Error('回读校验失败：远端文件不存在');
    const seen = new Set(parseOps(check.text).map((op) => op.opId));
    const missing = unsent.filter((op) => !seen.has(op.opId));
    if (missing.length > 0) throw new Error(`回读校验失败：缺少 ${missing.length} 条操作`);
  }

  await db.ops.bulkUpdate(
    pending.map((op) => ({ key: op.opId, changes: { synced: true } }))
  );
  return pending.length;
}

async function pullRemote(
  config: SyncConfig,
  fetchImpl: typeof fetch
): Promise<{ pulled: number; applied: number; files: number }> {
  const files = await listOplog(fetchImpl, config);
  let pulled = 0;
  let applied = 0;
  const own = `${deviceFileName(config.deviceId)}.jsonl`;

  for (const file of files) {
    if (file.name === own) continue;
    const content = await getFile(fetchImpl, config, file.path);
    if (!content) continue;
    const ops = parseOps(content.text);
    pulled += ops.length;
    applied += await applyRemoteOps(ops, config.deviceId);
  }

  return { pulled, applied, files: files.length };
}

export async function syncNow(config: SyncConfig, deps: SyncDeps = {}): Promise<SyncReport> {
  const fetchImpl = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const retries = deps.retries ?? 2;

  syncStatus.update((state) => ({ ...state, phase: 'syncing', message: '同步中…' }));

  try {
    const pushed = await withRetry(() => pushPending(config, fetchImpl), retries, sleep);
    const pull = await withRetry(() => pullRemote(config, fetchImpl), retries, sleep);

    const lastSyncAt = new Date().toISOString();
    await db.meta.put({ key: LAST_KEY, value: lastSyncAt });
    const pending = await pendingCount();
    syncStatus.set({
      phase: 'ok',
      pending,
      lastSyncAt,
      message: `推送 ${pushed} 条，拉取 ${pull.pulled} 条，应用 ${pull.applied} 条`
    });

    return { pushed, pulled: pull.pulled, applied: pull.applied, files: pull.files, lastSyncAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    syncStatus.update((state) => ({ ...state, phase: 'error', message }));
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
