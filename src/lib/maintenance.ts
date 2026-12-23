import { db } from './db';
import { BACKUP_UNSAVED_KEY } from './store';

export interface StorageStats {
  offers: number;
  tombstones: number;
  views: number;
  ops: number;
  snapshots: number;
  /** 浏览器估算的本 origin 占用；不支持时为 null。 */
  usage: number | null;
  quota: number | null;
}

export async function getStorageStats(): Promise<StorageStats> {
  const [offers, tombstones, views, ops, snapshots] = await Promise.all([
    db.offers.filter((offer) => !offer.deletedAt).count(),
    db.offers.filter((offer) => !!offer.deletedAt).count(),
    db.views.count(),
    db.ops.count(),
    db.snapshots.count()
  ]);

  let usage: number | null = null;
  let quota: number | null = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      usage = typeof estimate.usage === 'number' ? estimate.usage : null;
      quota = typeof estimate.quota === 'number' ? estimate.quota : null;
    }
  } catch {
    // 隐私模式或浏览器拒绝时保持未知
  }

  return { offers, tombstones, views, ops, snapshots, usage, quota };
}

export interface CompactResult {
  removed: number;
  kept: number;
}

/**
 * 清理过期操作日志。视图删除记录（墓碑）即使很旧也保留，
 * 否则清理后再同步会丢失「删除视图」的意图。
 */
export async function compactOps(
  maxAgeDays = 30,
  now: Date = new Date()
): Promise<CompactResult> {
  const cutoff = new Date(now.getTime() - maxAgeDays * 86_400_000).toISOString();
  const stale = await db.ops
    .filter((op) => op.ts < cutoff && !(op.entity === 'view' && op.type === 'delete'))
    .toArray();

  if (stale.length > 0) {
    const row = await db.meta.get('lastExportAt');
    const lastExportAt = typeof row?.value === 'string' ? row.value : '';
    await db.transaction('rw', db.ops, db.meta, async () => {
      await db.ops.bulkDelete(stale.map((op) => op.opId));
      // 未导出（或导出后有改动）的日志被清理时独立留标记，
      // 避免 getBackupStatus 的「从未导出」待备份提醒因 ops 归零而消失。
      if (stale.some((op) => !lastExportAt || op.ts > lastExportAt)) {
        await db.meta.put({ key: BACKUP_UNSAVED_KEY, value: true });
      }
    });
  }
  return { removed: stale.length, kept: await db.ops.count() };
}
