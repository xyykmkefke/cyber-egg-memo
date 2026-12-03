import { db } from './db';
import { buildBackup, parseBackup } from './transfer';
import { newId } from './id';
import { SCHEMA_VERSION } from './types';
import type { Snapshot } from './types';
import { load, loadViews } from './store';
import { broadcastChange } from './crosstab';

export const MAX_SNAPSHOTS = 7;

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
  // parseBackup 会丢弃结构非法的行；此时继续恢复等于用残缺数据覆盖当前库，必须整体拒绝。
  if (parsed.skipped > 0) {
    throw new Error(`快照含 ${parsed.skipped} 条无法解析的记录，已拒绝恢复`);
  }
  // 只按存活记录判空：清空数据后留下的墓碑不算内容，否则「全墓碑快照」会绕过保护清空当前库。
  const liveOffers = parsed.offers.filter((offer) => !offer.deletedAt);
  if (!options.allowEmpty && liveOffers.length === 0 && parsed.views.length === 0) {
    throw new Error('快照内容为空，已拒绝恢复');
  }

  const restoredViewIds = new Set(parsed.views.map((view) => view.id));
  await db.transaction('rw', db.offers, db.views, db.ops, async () => {
    await db.offers.clear();
    await db.views.clear();
    for (const offer of parsed.offers) await db.offers.put(offer);
    for (const view of parsed.views) await db.views.put(view);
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
