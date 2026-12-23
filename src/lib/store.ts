import { writable } from 'svelte/store';
import { db } from './db';
import { periodKey, todayISO } from './dates';
import { newId } from './id';
import { canonicalProvider, providerAliasTarget } from './providers';
import { broadcastChange } from './crosstab';
import { planImport, asTimestamp, type ConflictMode, type ImportPlan } from './transfer';
import { normalizeFilter, type FilterState, type SavedView } from './filter';
import type { Access, Eligibility, Grant, Offer, OpLog, OfferStatus, OpType } from './types';

export const offers = writable<Offer[]>([]);
export const savedViews = writable<SavedView[]>([]);

let cachedClientId = '';

async function ensureClientId(): Promise<string> {
  if (cachedClientId) return cachedClientId;
  // 事务内读取+条件写入：首次并发调用串行化，避免生成两个 clientId 影响 LWW tie-break。
  cachedClientId = await db.transaction('rw', db.meta, async () => {
    const row = await db.meta.get('clientId');
    if (row?.value) return String(row.value);
    const generated = newId();
    await db.meta.put({ key: 'clientId', value: generated });
    return generated;
  });
  return cachedClientId;
}

/** 本机设备标识，同时用作 oplog 文件名。 */
export function getClientId(): Promise<string> {
  return ensureClientId();
}

function makeOp(
  clientId: string,
  now: string,
  type: OpType,
  entity: 'offer' | 'view',
  recordId: string,
  patch: unknown
): OpLog {
  return { opId: newId(), clientId, ts: now, type, entity, recordId, patch };
}

/** 与 saveOffer 一致的乐观锁口径：非 ISO 历史时间戳先归一，再比对 updatedAt 与 rev。 */
function sameVersion(a: Offer, b: Offer): boolean {
  return (
    (asTimestamp(a.updatedAt) ?? a.updatedAt) === (asTimestamp(b.updatedAt) ?? b.updatedAt) &&
    (a.rev ?? 0) === (b.rev ?? 0)
  );
}

export async function load(): Promise<void> {
  const rows = await db.offers.toArray();
  offers.set(rows.filter((o) => !o.deletedAt).map(repairLoadedOffer));
}

const EXPORT_KEY = 'lastExportAt';
/** 日志被压缩但尚未导出时独立记录，避免「从未导出」的待备份提醒归零。 */
export const BACKUP_UNSAVED_KEY = 'backupUnsaved';

export async function getBackupStatus(): Promise<{ lastExportAt: string; pending: number }> {
  const [row, flag] = await Promise.all([
    db.meta.get(EXPORT_KEY),
    db.meta.get(BACKUP_UNSAVED_KEY)
  ]);
  const lastExportAt = typeof row?.value === 'string' ? row.value : '';
  const opsPending = await db.ops
    .filter((op) => !lastExportAt || op.ts > lastExportAt)
    .count();
  // 独立于 ops 计数的未导出标记：compactOps 删除旧日志后仍至少保留一条待备份提醒。
  const pending = Math.max(opsPending, flag?.value === true ? 1 : 0);
  return { lastExportAt, pending };
}

export async function markExported(): Promise<void> {
  await db.meta.put({ key: EXPORT_KEY, value: new Date().toISOString() });
  await db.meta.delete(BACKUP_UNSAVED_KEY);
}

export async function loadViews(): Promise<void> {
  const rows = await db.views.orderBy('updatedAt').reverse().toArray();
  // 存量视图按当前筛选结构补齐：旧版本保存的视图缺 review/priority/tagsMode 等键时，
  // 套用后渲染与筛选会直接读 undefined.length 崩掉（导入/同步路径已由 coerceView 归一）。
  savedViews.set(rows.map((view) => ({ ...view, filter: normalizeFilter(view.filter) })));
}

/** 与 coerceOffer 同一口径：去空、去重、最多 20 个标签；批量追加已单独按同样规则处理。 */
function normalizeTags(tags: string[]): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const clean = tag.trim();
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

/**
 * 数字输入框被清空时 Svelte 的 `bind:value` 给的是 `null`（不是 `undefined`）。
 * null 一旦落库就会被当成合法数字：`validDays: null` 让 addDays 加 0 天、
 * 记录立刻判为过期；`amount: null` 在列表里显示成「$null」。这里按「未填」处理。
 */
function normalizeGrant(grant: Grant): Grant {
  const clean: Grant = { ...grant };
  for (const key of ['amount', 'validDays', 'remaining'] as const) {
    const value = clean[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) delete clean[key];
  }
  return clean;
}

/**
 * 载入时补齐缺失的结构字段。历史版本或外部写入可能留下缺 grants/tags/access 的行，
 * 直接渲染会让 EggRow（grants[0] / tags.slice）和 EggEditor（grants.length）抛
 * TypeError，整个列表或编辑器不可用。这里只补结构，不改业务字段。
 */
function repairLoadedOffer(offer: Offer): Offer {
  const access = offer.access ?? ({} as Access);
  return {
    ...offer,
    grants: Array.isArray(offer.grants) ? offer.grants.map(normalizeGrant) : [],
    tags: Array.isArray(offer.tags) ? offer.tags : [],
    eligibility:
      Array.isArray(offer.eligibility) && offer.eligibility.length > 0
        ? offer.eligibility
        : ['general'],
    acquisition: offer.acquisition ?? { mode: 'manual', cadence: 'once' },
    access: {
      ...access,
      channels: Array.isArray(access.channels) ? access.channels : [],
      apiCompat: access.apiCompat ?? 'none',
      credential: access.credential ?? 'none'
    },
    rev: typeof offer.rev === 'number' && Number.isFinite(offer.rev) ? offer.rev : 0,
    // 存量行的别名平台（ChatGPT/GLM 等）要与筛选值同一口径，否则视图/URL 归一后筛不到。
    provider: canonicalProvider(offer.provider ?? '') || (offer.provider ?? '').trim(),
    // 旧版本导入落库的时间戳可能是 2026/01/05 这类写法；排序与同步 LWW 都按字符串比较，
    // 不归一会让旧记录压过新记录。
    createdAt: asTimestamp(offer.createdAt) ?? offer.createdAt,
    updatedAt: asTimestamp(offer.updatedAt) ?? offer.updatedAt
  };
}

/** 与 coerceOffer 同一口径：张数/次数只保留总数大于 0 的记录，已用夹在 [0, total]。 */
function normalizeQuantity(quantity: Offer['quantity']): Offer['quantity'] {
  if (!quantity || !(quantity.total > 0)) return undefined;
  const used = Number.isFinite(quantity.used) ? quantity.used : 0;
  return { total: quantity.total, used: Math.max(0, Math.min(quantity.total, used)) };
}

export async function saveOffer(input: Offer): Promise<Offer> {
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const base = repairLoadedOffer(input);
  const isNew = !base.createdAt;
  // 只有「已领」或「自动到账」才保留领取痕迹；改回未领/失效时清掉，避免统计与有效期按已领算。
  // 自动到账按设计登录即持有，领取日（到账日）是「领取后 N 天」到期推算的唯一依据，不能丢。
  const keepClaimTraces = base.status === 'claimed' || base.acquisition?.mode === 'auto';
  // 已领但没填领取日（编辑器里直接改状态）时补今天：markClaimed 也这么做，
  // 否则 validDays 推算的到期日永远不生效。自动到账的到账日不能凭空补。
  const claimedAt =
    base.status === 'claimed'
      ? base.claimedAt ?? todayISO()
      : keepClaimTraces
        ? base.claimedAt
        : undefined;
  const record: Offer = {
    ...base,
    id: base.id || newId(),
    // 非 slug 原文（中文平台名）是历史数据，归一为空串会直接丢字段，回退保留原值。
    provider: canonicalProvider(base.provider) || base.provider.trim(),
    claimedAt,
    acquisition: keepClaimTraces
      ? base.acquisition
      : { ...base.acquisition, lastClaimedPeriod: undefined },
    tags: normalizeTags(base.tags),
    grants: base.grants.map(normalizeGrant),
    quantity: normalizeQuantity(base.quantity),
    createdAt: base.createdAt || now,
    updatedAt: now,
    rev: base.rev + 1,
    clientId: base.clientId || clientId
  };

  const op = makeOp(clientId, now, isNew ? 'create' : 'update', 'offer', record.id, record);
  await db.transaction('rw', db.offers, db.ops, async () => {
    const existing = await db.offers.get(record.id);
    // 跨标签页/设备并发：草稿基于旧版本时拒绝写入，避免静默覆盖别人刚保存的改动。
    if (existing && base.updatedAt) {
      const current = asTimestamp(existing.updatedAt) ?? existing.updatedAt;
      if (current !== base.updatedAt) {
        throw new Error('这条记录已被其他标签页或设备修改，请重新加载后再保存');
      }
    }
    await db.offers.put(record);
    await db.ops.put(op);
  });

  await load();
  broadcastChange();
  return record;
}

export async function removeOffer(id: string): Promise<void> {
  const clientId = await ensureClientId();
  const current = await db.offers.get(id);
  if (!current) return;
  const now = new Date().toISOString();
  const record: Offer = { ...current, deletedAt: now, updatedAt: now, rev: current.rev + 1 };

  await db.transaction('rw', db.offers, db.ops, async () => {
    await db.offers.put(record);
    await db.ops.put(makeOp(clientId, now, 'delete', 'offer', id, record));
  });

  await load();
  broadcastChange();
}

/** 周期领取每次领取都重置有效期起点；一次性领取保留首次领取日。 */
function claimStamp(offer: Offer, today: string): string {
  const cadence = offer.acquisition?.cadence ?? 'once';
  return cadence === 'once' ? offer.claimedAt ?? today : today;
}

export async function markClaimed(offer: Offer): Promise<void> {
  const today = todayISO();
  await saveOffer({
    ...offer,
    status: 'claimed',
    claimedAt: claimStamp(offer, today),
    acquisition: {
      ...offer.acquisition,
      lastClaimedPeriod: periodKey(today, offer.acquisition.cadence)
    }
  });
}

/* ------------------------------------------------------------------ */
/* 批量操作                                                             */
/* ------------------------------------------------------------------ */

async function updateMany(
  ids: string[],
  mutate: (offer: Offer) => Partial<Offer>
): Promise<void> {
  if (ids.length === 0) return;
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  // 与 saveOffer 一致：先取快照作基准，事务内重读并逐条比对 updatedAt/rev，
  // 任一记录已被其他标签页或 applyMerged 改动则整批拒绝，避免旧快照覆盖新数据。
  const baseline = await db.offers.bulkGet(ids);

  await db.transaction('rw', db.offers, db.ops, async () => {
    const current = await db.offers.bulkGet(ids);
    for (let index = 0; index < current.length; index++) {
      const raw = current[index];
      const before = baseline[index];
      if (raw && before && !sameVersion(raw, before)) {
        throw new Error('这条记录已被其他标签页或设备修改，请重新加载后再操作');
      }
    }
    for (const raw of current) {
      if (!raw) continue;
      const offer = repairLoadedOffer(raw);
      const record: Offer = {
        ...offer,
        ...mutate(offer),
        updatedAt: now,
        rev: offer.rev + 1,
        clientId: offer.clientId || clientId
      };
      await db.offers.put(record);
      await db.ops.put(makeOp(clientId, now, 'update', 'offer', record.id, record));
    }
  });
  await load();
  broadcastChange();
}

export async function batchClaim(ids: string[]): Promise<void> {
  const today = todayISO();
  await updateMany(ids, (offer) => ({
    status: 'claimed',
    claimedAt: claimStamp(offer, today),
    acquisition: {
      ...offer.acquisition,
      lastClaimedPeriod: periodKey(today, offer.acquisition.cadence)
    }
  }));
}

export async function batchSetStatus(ids: string[], status: OfferStatus): Promise<void> {
  const today = todayISO();
  // 与 saveOffer 口径一致：只有「已领」或「自动到账」保留领取痕迹。
  // 批量设为已领时必须补领取日与周期，否则按 validDays 推算的到期/截止日不会生效。
  await updateMany(ids, (offer) => {
    if (status === 'claimed') {
      return {
        status,
        claimedAt: claimStamp(offer, today),
        acquisition: {
          ...offer.acquisition,
          lastClaimedPeriod: periodKey(today, offer.acquisition.cadence)
        }
      };
    }
    if (offer.acquisition?.mode === 'auto') return { status };
    return {
      status,
      claimedAt: undefined,
      acquisition: { ...offer.acquisition, lastClaimedPeriod: undefined }
    };
  });
}

export async function batchAddTags(ids: string[], tags: string[]): Promise<void> {
  const clean = tags.map((tag) => tag.trim()).filter(Boolean);
  if (clean.length === 0) return;
  await updateMany(ids, (offer) => ({
    tags: [...offer.tags, ...clean]
      .filter((tag, index, arr) => arr.indexOf(tag) === index)
      .slice(0, 20)
  }));
}

export async function batchAddEligibility(ids: string[], values: Eligibility[]): Promise<void> {
  if (values.length === 0) return;
  await updateMany(ids, (offer) => ({
    eligibility: [...offer.eligibility, ...values].filter(
      (value, index, arr) => arr.indexOf(value) === index
    )
  }));
}

/** 把历史数据里的平台别名统一成规范 slug；返回改动的记录数。 */
export async function normalizeProviders(): Promise<number> {
  const rows = await db.offers.toArray();
  const targets = new Map<string, string>();
  for (const offer of rows) {
    if (offer.deletedAt) continue;
    const target = providerAliasTarget(offer.provider);
    // 中文等非 slug 原文没有归一目标（target 为 null），保留原值，不能归一成空串。
    if (target) targets.set(offer.id, target);
  }
  if (targets.size === 0) return 0;

  await updateMany([...targets.keys()], (offer) => ({
    provider: targets.get(offer.id) ?? offer.provider
  }));
  return targets.size;
}

export async function batchRemove(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  // 与 updateMany 同口径：事务内重读并校验乐观锁，冲突时整批拒绝。
  const baseline = await db.offers.bulkGet(ids);

  await db.transaction('rw', db.offers, db.ops, async () => {
    const current = await db.offers.bulkGet(ids);
    for (let index = 0; index < current.length; index++) {
      const raw = current[index];
      const before = baseline[index];
      if (raw && before && !sameVersion(raw, before)) {
        throw new Error('这条记录已被其他标签页或设备修改，请重新加载后再操作');
      }
    }
    for (const offer of current) {
      if (!offer) continue;
      const record: Offer = { ...offer, deletedAt: now, updatedAt: now, rev: (offer.rev ?? 0) + 1 };
      await db.offers.put(record);
      await db.ops.put(makeOp(clientId, now, 'delete', 'offer', record.id, record));
    }
  });
  await load();
  broadcastChange();
}

/** 撤销删除/批量操作：把快照整条写回，更新时间与 rev 前进，避免被旧墓碑盖掉。 */
/** 回收站：列出最近 7 天内被软删除的条目（按删除时间倒序）。 */
export async function listTrash(): Promise<Offer[]> {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const rows = await db.offers.filter((o) => !!o.deletedAt).toArray();
  return rows
    .filter((o) => Date.parse(o.deletedAt as string) >= cutoff)
    .sort((a, b) => Date.parse(b.deletedAt as string) - Date.parse(a.deletedAt as string));
}

export async function restoreOffers(records: Offer[]): Promise<void> {
  if (records.length === 0) return;
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const restored: Offer[] = records.map((record) => {
    const { deletedAt: _deletedAt, ...rest } = record;
    return {
      ...rest,
      updatedAt: now,
      rev: record.rev + 1,
      clientId: record.clientId || clientId
    };
  });

  await db.transaction('rw', db.offers, db.ops, async () => {
    for (const record of restored) {
      await db.offers.put(record);
      await db.ops.put(makeOp(clientId, now, 'restore', 'offer', record.id, record));
    }
  });
  await load();
  broadcastChange();
}

export async function batchSetVerified(ids: string[], date: string): Promise<void> {
  if (ids.length === 0) return;
  await updateMany(ids, () => ({ verifiedAt: date }));
}

/** 清空全部记录与视图。记录以墓碑写回，保证同步时能删除其他设备上的同一批数据。 */
export async function clearAllData(): Promise<{ offers: number; views: number }> {
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const [offerRows, viewRows] = await Promise.all([db.offers.toArray(), db.views.toArray()]);
  const live = offerRows.filter((offer) => !offer.deletedAt);

  await db.transaction('rw', db.offers, db.views, db.ops, async () => {
    for (const offer of live) {
      const record: Offer = {
        ...offer,
        deletedAt: now,
        updatedAt: now,
        rev: (offer.rev ?? 0) + 1
      };
      await db.offers.put(record);
      await db.ops.put(makeOp(clientId, now, 'delete', 'offer', record.id, record));
    }
    for (const view of viewRows) {
      await db.views.delete(view.id);
      await db.ops.put(makeOp(clientId, now, 'delete', 'view', view.id, view));
    }
  });

  await load();
  await loadViews();
  broadcastChange();
  return { offers: live.length, views: viewRows.length };
}

/* ------------------------------------------------------------------ */
/* 保存视图                                                             */
/* ------------------------------------------------------------------ */

export async function saveView(name: string, filter: FilterState): Promise<SavedView> {
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const trimmed = name.trim().slice(0, 40) || '未命名视图';
  const existing = await db.views.where('name').equals(trimmed).first();

  const view: SavedView = existing
    ? { ...existing, filter, updatedAt: now }
    : { id: newId(), name: trimmed, filter, createdAt: now, updatedAt: now };

  await db.transaction('rw', db.views, db.ops, async () => {
    await db.views.put(view);
    await db.ops.put(
      makeOp(clientId, now, existing ? 'update' : 'create', 'view', view.id, view)
    );
  });

  await loadViews();
  broadcastChange();
  return view;
}

export async function renameView(id: string, name: string): Promise<void> {
  const current = await db.views.get(id);
  if (!current) return;
  const trimmed = name.trim().slice(0, 40);
  if (!trimmed) return;
  // 视图名是「保存当前视图」的覆盖键，重名会让之后的保存落到别人的视图上。
  const sameName = await db.views.where('name').equals(trimmed).first();
  if (sameName && sameName.id !== id) throw new Error('已有同名视图');
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const view: SavedView = { ...current, name: trimmed, updatedAt: now };

  await db.transaction('rw', db.views, db.ops, async () => {
    await db.views.put(view);
    await db.ops.put(makeOp(clientId, now, 'update', 'view', id, view));
  });
  await loadViews();
  broadcastChange();
}

export async function restoreView(view: SavedView): Promise<void> {
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const record: SavedView = { ...view, updatedAt: now };
  await db.transaction('rw', db.views, db.ops, async () => {
    await db.views.put(record);
    await db.ops.put(makeOp(clientId, now, 'create', 'view', record.id, record));
  });
  await loadViews();
  broadcastChange();
}

export async function getDefaultViewId(): Promise<string> {
  const row = await db.meta.get('defaultViewId');
  return typeof row?.value === 'string' ? row.value : '';
}

export async function setDefaultView(id: string | null): Promise<void> {
  if (id) await db.meta.put({ key: 'defaultViewId', value: id });
  else await db.meta.delete('defaultViewId');
}

export async function deleteView(id: string): Promise<void> {
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const view = await db.views.get(id);
  if (!view) return;

  await db.transaction('rw', db.views, db.ops, async () => {
    await db.views.delete(id);
    await db.ops.put(makeOp(clientId, now, 'delete', 'view', id, { name: view.name }));
  });

  await loadViews();
  broadcastChange();
}

/* ------------------------------------------------------------------ */
/* 导入                                                                 */
/* ------------------------------------------------------------------ */

export interface ImportResult {
  plan: ImportPlan;
  added: number;
  updated: number;
  skipped: number;
  viewsAdded: number;
  viewsUpdated: number;
  viewsSkipped: number;
}

export async function importOffers(
  incoming: Offer[],
  mode: ConflictMode,
  viewImports: SavedView[] = []
): Promise<ImportResult> {
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const current = await db.offers.toArray();
  const live = current.filter((offer) => !offer.deletedAt);
  const plan = planImport(live, incoming, mode);
  const existingById = new Map(current.map((offer) => [offer.id, offer]));
  // 同批导入里可能出现 id 相同、去重键不同的两条；只查导入前的表会让第二条沿用同一 id，
  // 事务内 put 按主键覆盖前一条，而预览仍报新增两条。
  const usedIds = new Set(existingById.keys());

  const records: Offer[] = [];
  const types: OpType[] = [];
  const baselines = new Map<string, Offer>();
  for (const entry of plan.entries) {
    if (entry.action === 'skip') continue;

    if (entry.action === 'new') {
      const id =
        entry.offer.id && !usedIds.has(entry.offer.id) ? entry.offer.id : newId();
      usedIds.add(id);
      records.push({
        ...entry.offer,
        id,
        createdAt: entry.offer.createdAt || now,
        updatedAt: now,
        rev: entry.offer.rev + 1,
        clientId: entry.offer.clientId || clientId
      });
      types.push('create');
    } else {
      const old = entry.existingId ? existingById.get(entry.existingId) : undefined;
      if (!old) continue;
      baselines.set(old.id, old);
      records.push({
        ...entry.offer,
        id: old.id,
        createdAt: old.createdAt,
        updatedAt: now,
        rev: old.rev + 1,
        clientId: old.clientId || clientId
      });
      types.push('update');
    }
  }

  if (records.length > 0) {
    await db.transaction('rw', db.offers, db.ops, async () => {
      // 导入计划基于事务外快照生成；事务内重读并逐条校验 updatedAt/rev，
      // 任一记录被其他标签页或 applyMerged 改动则整批拒绝，不覆盖新数据。
      const freshById = new Map((await db.offers.toArray()).map((offer) => [offer.id, offer]));
      for (let index = 0; index < records.length; index++) {
        const record = records[index];
        const fresh = freshById.get(record.id);
        const baseline = baselines.get(record.id);
        if (types[index] === 'create') {
          if (fresh) throw new Error('这条记录已被其他标签页或设备新增，请重新导入');
        } else if (!baseline || !fresh || !sameVersion(fresh, baseline)) {
          throw new Error('这条记录已被其他标签页或设备修改，请重新导入');
        }
      }
      for (let index = 0; index < records.length; index++) {
        const record = records[index];
        await db.offers.put(record);
        await db.ops.put(makeOp(clientId, now, types[index], 'offer', record.id, record));
      }
    });
  }

  let viewsAdded = 0;
  let viewsUpdated = 0;
  let viewsSkipped = 0;
  if (viewImports.length > 0) {
    await db.transaction('rw', db.views, db.ops, async () => {
      for (const view of viewImports) {
        const exists = await db.views.where('name').equals(view.name).first();
        if (exists) {
          // 视图以名称为覆盖键：覆盖模式更新 filter；跳过/新建模式不制造重名（计为跳过）。
          if (mode === 'overwrite') {
            // 既有视图的 updatedAt 可能在未来（时钟偏差/同步而来，24h 内仍参与 LWW），
            // 覆盖写入必须晚于它，否则下次同步会把 filter 改回旧值。
            const prevMs = Date.parse(asTimestamp(exists.updatedAt) ?? exists.updatedAt);
            const stamp = new Date(
              Number.isNaN(prevMs) ? Date.now() : Math.max(Date.now(), prevMs + 1)
            ).toISOString();
            const record: SavedView = {
              ...view,
              id: exists.id,
              createdAt: exists.createdAt,
              updatedAt: stamp
            };
            await db.views.put(record);
            await db.ops.put(makeOp(clientId, stamp, 'update', 'view', record.id, record));
            viewsUpdated++;
          } else {
            viewsSkipped++;
          }
          continue;
        }
        const record: SavedView = { ...view, id: newId(), createdAt: now, updatedAt: now };
        await db.views.put(record);
        await db.ops.put(makeOp(clientId, now, 'create', 'view', record.id, record));
        viewsAdded++;
      }
    });
  }

  await load();
  if (viewsAdded > 0 || viewsUpdated > 0) await loadViews();
  broadcastChange();

  return {
    plan,
    added: plan.counts.new,
    updated: plan.counts.update,
    skipped: plan.counts.skip,
    viewsAdded,
    viewsUpdated,
    viewsSkipped
  };
}

export function makeEmpty(): Offer {
  return {
    id: '',
    provider: '',
    title: '',
    assetType: 'token_quota',
    eligibility: ['general'],
    grants: [{ unit: 'usd', amount: 0, scope: 'total' }],
    acquisition: { mode: 'manual', cadence: 'once' },
    claimWindow: {},
    availability: {},
    access: { channels: [], apiCompat: 'none', credential: 'none' },
    status: 'unclaimed',
    tags: [],
    priority: 0,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    clientId: ''
  };
}
