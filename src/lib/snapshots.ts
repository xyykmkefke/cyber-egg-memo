import { db } from './db';
import { buildBackup, parseBackup, asTimestamp } from './transfer';
import { newId } from './id';
import { SCHEMA_VERSION } from './types';
import type { Offer, OpLog, Snapshot } from './types';
import type { SavedView } from './filter';
import { getClientId, load, loadViews } from './store';
import { broadcastChange } from './crosstab';

export const MAX_SNAPSHOTS = 7;

function makeOp(
  clientId: string,
  now: string,
  type: OpLog['type'],
  entity: OpLog['entity'],
  recordId: string,
  patch?: unknown
): OpLog {
  return { opId: newId(), clientId, ts: now, type, entity, recordId, patch };
}

/** SHA-256（十六进制），浏览器与 Node 均通过 WebCrypto 提供。 */
export async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function listSnapshots(): Promise<Snapshot[]> {
  return db.snapshots.orderBy('createdAt').reverse().toArray();
}

export async function deleteSnapshot(id: string): Promise<void> {
  await db.snapshots.delete(id);
}

export async function createSnapshot(
  kind: 'manual' | 'auto' = 'manual',
  createdAt: string = new Date().toISOString()
): Promise<Snapshot> {
  const [offerRows, viewRows] = await Promise.all([
    db.offers.toArray(),
    db.views.toArray()
  ]);
  const payload = buildBackup(offerRows, viewRows, createdAt);
  const snapshot: Snapshot = {
    id: newId(),
    createdAt,
    schemaVersion: SCHEMA_VERSION,
    payload,
    hash: await sha256(payload),
    kind
  };

  await db.snapshots.put(snapshot);
  await db.meta.put({ key: 'lastSnapshotAt', value: createdAt });
  await pruneSnapshots();
  return snapshot;
}

async function pruneSnapshots(): Promise<void> {
  const rows = await db.snapshots.orderBy('createdAt').reverse().toArray();
  const extra = rows.slice(MAX_SNAPSHOTS);
  if (extra.length > 0) {
    await db.snapshots.bulkDelete(extra.map((row) => row.id));
  }
}

export async function verifySnapshot(snapshot: Snapshot): Promise<boolean> {
  if (!snapshot.hash) return false;
  try {
    return (await sha256(snapshot.payload)) === snapshot.hash;
  } catch {
    return false;
  }
}

export interface RestoreResult {
  offers: number;
  views: number;
}

/** 恢复前必须通过 SHA-256 校验；损坏的快照直接拒绝，避免覆盖现有数据。 */
export async function restoreSnapshot(
  id: string,
  options: { allowEmpty?: boolean } = {}
): Promise<RestoreResult> {
  const snapshot = await db.snapshots.get(id);
  if (!snapshot) throw new Error('快照不存在');
  if (!(await verifySnapshot(snapshot))) throw new Error('快照校验失败：内容已被修改，已拒绝恢复');

  const parsed = parseBackup(snapshot.payload);
  // parseBackup 会丢弃结构非法的记录/视图；此时继续恢复等于用残缺数据覆盖当前库，必须整体拒绝。
  const skippedTotal = parsed.skipped + parsed.skippedViews;
  if (skippedTotal > 0) {
    throw new Error(`快照含 ${skippedTotal} 条无法解析的记录，已拒绝恢复`);
  }
  // 只按存活记录判空：清空数据后留下的墓碑不算内容，否则「全墓碑快照」会绕过保护清空当前库。
  const liveOffers = parsed.offers.filter((offer) => !offer.deletedAt);
  if (!options.allowEmpty && liveOffers.length === 0 && parsed.views.length === 0) {
    throw new Error('快照内容为空，已拒绝恢复');
  }

  const clientId = await getClientId();
  let now = new Date().toISOString();
  const restoredViewIds = new Set(parsed.views.map((view) => view.id));
  const restoredOfferIds = new Set(parsed.offers.map((offer) => offer.id));

  await db.transaction('rw', db.offers, db.views, db.ops, async () => {
    const [localOffers, localViews, ops] = await Promise.all([
      db.offers.toArray(),
      db.views.toArray(),
      db.ops.toArray()
    ]);
    // 恢复写入的时间必须越过库内/快照里已有的所有时间戳；否则未来时钟或导入的未来
    // 时间戳会让远端较新的墓碑在下次同步时把刚恢复的行再删掉。
    const stamps = [Date.now()];
    const collect = (value: string | undefined): void => {
      if (!value) return;
      const ms = Date.parse(value);
      if (Number.isFinite(ms)) stamps.push(ms);
    };
    for (const offer of [...localOffers, ...parsed.offers]) {
      collect(offer.updatedAt);
      collect(offer.createdAt);
      collect(offer.deletedAt);
    }
    for (const view of [...localViews, ...parsed.views]) {
      collect(view.updatedAt);
      collect(view.createdAt);
    }
    for (const op of ops) collect(op.ts);
    const nowMs = stamps.reduce((max, ms) => (ms > max ? ms : max), Date.now()) + 1;
    now = new Date(nowMs).toISOString();

    const localOffersById = new Map(localOffers.map((offer) => [offer.id, offer]));
    const localViewsById = new Map(localViews.map((view) => [view.id, view]));
    const latestViewDelete = new Map<string, string>();
    for (const op of ops) {
      if (op.entity !== 'view' || op.type !== 'delete') continue;
      // op.ts 可能是非 ISO 旧值；先归一再比较，避免 '2026/02/01' 被误判为最新。
      const ts = asTimestamp(op.ts) ?? op.ts;
      if (!latestViewDelete.has(op.recordId) || ts > latestViewDelete.get(op.recordId)!) {
        latestViewDelete.set(op.recordId, ts);
      }
    }

    // 快照外的存活记录改写成墓碑：否则同步会把它们当成「本地缺失」从远端重新拉回，
    // 撤销导入/回滚快照会被静默抵消。
    for (const offer of localOffers) {
      if (offer.deletedAt || restoredOfferIds.has(offer.id)) continue;
      const record: Offer = {
        ...offer,
        deletedAt: now,
        updatedAt: now,
        rev: (offer.rev ?? 0) + 1
      };
      await db.offers.put(record);
      await db.ops.put(makeOp(clientId, now, 'delete', 'offer', offer.id, record));
    }
    for (const view of localViews) {
      if (restoredViewIds.has(view.id)) continue;
      await db.views.delete(view.id);
      // 已有不早于该视图修改时间的删除墓碑时不重复写，避免每次恢复都堆一条。
      const priorDelete = latestViewDelete.get(view.id);
      // 视图 updatedAt 也可能来自旧导入的非 ISO 值，比较前同样归一。
      const viewUpdatedAt = asTimestamp(view.updatedAt) ?? view.updatedAt;
      if (!priorDelete || priorDelete < viewUpdatedAt) {
        await db.ops.put(makeOp(clientId, now, 'delete', 'view', view.id, { name: view.name }));
      }
    }

    // 快照内的记录按「刚发生一次本地修改」写回：bump updatedAt/rev 并留 op，
    // 否则远端较新的墓碑会在下一次同步时把刚恢复的记录又删掉。
    for (const offer of parsed.offers) {
      const local = localOffersById.get(offer.id);
      const record: Offer = {
        ...offer,
        updatedAt: now,
        rev: Math.max(offer.rev ?? 0, local?.rev ?? 0) + 1,
        clientId: offer.clientId || local?.clientId || clientId
      };
      await db.offers.put(record);
      await db.ops.put(
        makeOp(clientId, now, record.deletedAt ? 'delete' : 'restore', 'offer', record.id, record)
      );
    }
    for (const view of parsed.views) {
      const record: SavedView = { ...view, updatedAt: now };
      await db.views.put(record);
      await db.ops.put(makeOp(clientId, now, 'create', 'view', record.id, record));
    }
    // 视图已按快照恢复，清掉它们的删除墓碑；否则下次同步合并会按墓碑把刚恢复的视图再删一遍。
    await db.ops
      .filter(
        (op) => op.entity === 'view' && op.type === 'delete' && restoredViewIds.has(op.recordId)
      )
      .delete();
  });

  await load();
  await loadViews();
  broadcastChange();
  return { offers: parsed.offers.length, views: parsed.views.length };
}

/** 启动时如果距上一份快照超过 maxAgeHours，且本地有数据，则自动快照一次。 */
export async function maybeAutoSnapshot(maxAgeHours = 12): Promise<Snapshot | null> {
  const row = await db.meta.get('lastSnapshotAt');
  const lastAt = typeof row?.value === 'string' ? Date.parse(row.value) : 0;
  if (lastAt && Date.now() - lastAt < maxAgeHours * 3_600_000) return null;
  // 只算存活记录：清空数据后剩下的墓碑不构成「有数据」，不该生成自动快照。
  const count = await db.offers.filter((offer) => !offer.deletedAt).count();
  if (count === 0) return null;
  return createSnapshot('auto');
}

/* ------------------------------------------------------------------ */
/* 持久化存储申请                                                       */
/* ------------------------------------------------------------------ */

export type PersistStatus = 'granted' | 'denied' | 'unsupported';

export async function ensurePersistentStorage(): Promise<PersistStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return 'unsupported';
  try {
    if (await navigator.storage.persisted?.()) {
      await db.meta.put({ key: 'storagePersisted', value: true });
      return 'granted';
    }
    const granted = await navigator.storage.persist();
    await db.meta.put({ key: 'storagePersisted', value: granted });
    return granted ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export async function getPersistStatus(): Promise<PersistStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return 'unsupported';
  try {
    if (await navigator.storage.persisted?.()) return 'granted';
  } catch {
    return 'denied';
  }
  const row = await db.meta.get('storagePersisted');
  return row?.value === true ? 'granted' : 'denied';
}
