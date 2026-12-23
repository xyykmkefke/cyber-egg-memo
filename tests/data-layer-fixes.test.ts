import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { db } from '../src/lib/db';
import { defaultFilter, type SavedView } from '../src/lib/filter';
import { compactOps, getStorageStats } from '../src/lib/maintenance';
import { MIGRATIONS, runMigrations } from '../src/lib/migrations';
import { getBackupStatus, markExported } from '../src/lib/store';
import {
  applyMerged,
  diagnoseSyncError,
  getLastConflicts,
  getLastSyncAt,
  parseSyncPayloadResult,
  pendingBreakdown,
  resolveConflict,
  syncNow,
  syncStatus,
  SyncPayloadError,
  type SyncConfig,
  type SyncPayload
} from '../src/lib/sync';
import { asTimestamp } from '../src/lib/transfer';
import { makeOffer } from './factory';

const FILE = 'cyber-egg.json';
const OLD = '2026-11-01T00:00:00.000Z';
const NEWER = '2026-11-20T00:00:00.000Z';

/** 独立连接代表「另一标签页」，与主连接共享同一个 fake-indexeddb 数据库。 */
function otherTab(): Dexie {
  const other = new Dexie('cyber-egg-memo');
  other.version(1).stores({
    offers: 'id, provider, updatedAt, deletedAt',
    ops: 'opId, ts, recordId',
    snapshots: 'id, createdAt',
    meta: 'key'
  });
  other.version(2).stores({
    offers: 'id, provider, updatedAt, deletedAt',
    ops: 'opId, ts, recordId',
    snapshots: 'id, createdAt',
    meta: 'key',
    views: 'id, name, updatedAt'
  });
  return other;
}

function payload(offers: ReturnType<typeof makeOffer>[], views: SavedView[] = []): SyncPayload {
  return {
    app: 'cyber-egg-memo',
    schemaVersion: 2,
    exportedAt: '2026-11-29T00:00:00.000Z',
    offers,
    views,
    viewDeletes: {}
  };
}

function config(gistId = 'g1'): SyncConfig {
  return { token: 'token', gistId, deviceId: 'dev-a' };
}

function nativeDb(other: Dexie): IDBDatabase {
  return (other as unknown as { idbdb: IDBDatabase }).idbdb;
}

interface RemoteState {
  id: string;
  content: string;
  gets: number;
  patches: number;
  dateHeader?: string;
  onGet?: (state: RemoteState, getIndex: number) => void;
}

function makeFetch(state: RemoteState): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname !== `/gists/${state.id}`) return new Response('{}', { status: 404 });

    if (method === 'GET') {
      const body = state.content;
      state.gets++;
      state.onGet?.(state, state.gets);
      return new Response(
        JSON.stringify({ id: state.id, files: { [FILE]: { content: body } } }),
        { status: 200, headers: state.dateHeader ? { Date: state.dateHeader } : undefined }
      );
    }
    if (method === 'PATCH') {
      state.patches++;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        files?: Record<string, { content?: string }>;
      };
      state.content = body.files?.[FILE]?.content ?? state.content;
      return new Response(
        JSON.stringify({ id: state.id, files: { [FILE]: { content: state.content } } }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 405 });
  }) as typeof fetch;
}

beforeEach(async () => {
  await db.offers.clear();
  await db.views.clear();
  await db.ops.clear();
  await db.snapshots.clear();
  await db.meta.clear();
});

describe('ensureClientId 并发安全', () => {
  it('首次并发调用只生成一个 clientId', async () => {
    vi.resetModules();
    const { getClientId } = await import('../src/lib/store');
    const ids = await Promise.all([getClientId(), getClientId(), getClientId()]);
    expect(new Set(ids).size).toBe(1);
    expect((await db.meta.get('clientId'))?.value).toBe(ids[0]);
  });
});

describe('P1-1 远端版本更高时不误导清空云端', () => {
  it('diagnoseSyncError 对版本更高给出升级提示，禁止清空 Gist', () => {
    const error = new SyncPayloadError(
      'remote_newer',
      '远端数据版本 99 高于当前应用支持的 2，请升级应用后再同步，已保留本地和云端数据'
    );
    const diagnosis = diagnoseSyncError(error);
    expect(diagnosis).toMatchObject({ kind: 'remote_newer', retryable: false });
    expect(diagnosis.hint).toContain('升级应用');
    expect(diagnosis.hint).not.toContain('清空');
  });

  it('parseSyncPayloadResult 区分版本更高与异源，parseSyncPayload 仍返回 null', () => {
    expect(
      parseSyncPayloadResult(JSON.stringify({ app: 'cyber-egg-memo', schemaVersion: 99, offers: [] }))
    ).toMatchObject({ payload: null, unsupported: 'version', remoteVersion: 99 });
    expect(parseSyncPayloadResult(JSON.stringify({ app: 'other', offers: [] }))).toMatchObject({
      payload: null,
      unsupported: 'app'
    });
    expect(
      parseSyncPayloadResult(JSON.stringify({ app: 'cyber-egg-memo', schemaVersion: 99, offers: [] }))
        .payload
    ).toBeNull();
  });

  it('syncNow 遇到更高版本远端时保留两端数据并归类为 remote_newer', async () => {
    await db.offers.put(makeOffer({ id: 'local1', title: '本地记录' }));
    const original = JSON.stringify(payload([makeOffer({ id: 'remote1', title: '云端记录' })]));
    const state: RemoteState = {
      id: 'g1',
      content: JSON.stringify({ ...JSON.parse(original), schemaVersion: 99 }),
      gets: 0,
      patches: 0
    };

    let caught: unknown;
    try {
      await syncNow(config(), { fetch: makeFetch(state), retries: 0 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SyncPayloadError);
    expect(diagnoseSyncError(caught).kind).toBe('remote_newer');
    expect(diagnoseSyncError(caught).hint).not.toContain('清空');
    expect(state.content).toContain('云端记录');
    expect(state.patches).toBe(0);
    expect((await db.offers.get('local1'))?.title).toBe('本地记录');
    expect(await getLastSyncAt()).toBe('');
  });
});

describe('P1-3 resolveConflict 非 ISO 比较与事务内并发', () => {
  it('DB 内非 ISO 历史时间戳与冲突快照的 ISO 时间戳视为同一版本', async () => {
    const iso = asTimestamp('2026/01/05')!;
    const local = makeOffer({ id: 'o1', title: '本地版本', updatedAt: iso });
    const remote = makeOffer({ id: 'o1', title: '远端版本', updatedAt: '2026-01-06T00:00:00.000Z' });
    await db.offers.put({ ...local, updatedAt: '2026/01/05' });
    await db.meta.put({
      key: 'lastConflicts',
      value: [
        {
          id: 'o1',
          title: remote.title,
          winner: 'remote',
          localUpdatedAt: local.updatedAt,
          remoteUpdatedAt: remote.updatedAt,
          local,
          remote
        }
      ]
    });

    await resolveConflict('o1', 'remote');

    expect((await db.offers.get('o1'))?.title).toBe('远端版本');
    expect(await getLastConflicts()).toEqual([]);
  });

  it('另一标签页在快照之后写入新版本时拒绝覆盖', async () => {
    const local = makeOffer({ id: 'o1', title: '本地版本', updatedAt: OLD });
    const remote = makeOffer({ id: 'o1', title: '远端版本', updatedAt: NEWER });
    await db.offers.put(local);
    await db.meta.put({
      key: 'lastConflicts',
      value: [
        {
          id: 'o1',
          title: remote.title,
          winner: 'remote',
          localUpdatedAt: local.updatedAt,
          remoteUpdatedAt: remote.updatedAt,
          local,
          remote
        }
      ]
    });

    const other = otherTab();
    await other.open();
    const originalGet = IDBObjectStore.prototype.get;
    let injected = false;
    // 在 resolveConflict 读取 lastConflicts 之后、开启 offers 写事务之前，由另一标签页写入新版本。
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      if (this.name === 'meta' && key === 'lastConflicts' && !injected) {
        injected = true;
        const tx = nativeDb(other).transaction('offers', 'readwrite');
        tx.objectStore('offers').put(
          makeOffer({ id: 'o1', title: '另一标签页新编辑', updatedAt: '2026-12-01T00:00:00.000Z' })
        );
      }
      return originalGet.call(this, key);
    } as typeof originalGet;

    try {
      await expect(resolveConflict('o1', 'local')).rejects.toThrow('重新同步');
    } finally {
      IDBObjectStore.prototype.get = originalGet;
      await other.close();
    }

    expect((await db.offers.get('o1'))?.title).toBe('另一标签页新编辑');
    expect((await getLastConflicts()).map((item) => item.id)).toEqual(['o1']);
  });
});

describe('P1-4 重合并保留首轮冲突', () => {
  it('远端在写前新鲜读变化时保留首轮检测到的冲突', async () => {
    await db.meta.put({ key: 'lastSyncAt', value: '2026-11-10T00:00:00.000Z' });
    const localA = makeOffer({
      id: 'a',
      title: '本地改法',
      clientId: 'dev-a',
      updatedAt: '2026-11-29T00:00:00.000Z'
    });
    const remoteA = makeOffer({
      id: 'a',
      title: '远端改法',
      clientId: 'dev-b',
      updatedAt: '2026-11-30T00:00:00.000Z'
    });
    const localOnly = makeOffer({
      id: 'local-only',
      title: '仅本地',
      clientId: 'dev-a',
      updatedAt: '2026-11-28T00:00:00.000Z'
    });
    const extraRemote = makeOffer({
      id: 'b2',
      title: '另一设备并发新增',
      clientId: 'dev-b',
      updatedAt: '2026-11-28T00:00:00.000Z'
    });
    await db.offers.put(localA);
    await db.offers.put(localOnly);

    const first = payload([remoteA]);
    const state: RemoteState = {
      id: 'g1',
      content: JSON.stringify(first),
      gets: 0,
      patches: 0,
      onGet: (remote, getIndex) => {
        // 首次读后另一设备写入新记录，触发写前重合并
        if (getIndex !== 1) return;
        remote.content = JSON.stringify(payload([remoteA, extraRemote]));
      }
    };

    const report = await syncNow(config(), { fetch: makeFetch(state), retries: 0 });
    expect(report.conflicts.map((item) => item.id)).toContain('a');
    expect((await getLastConflicts()).map((item) => item.id)).toContain('a');
    const written = JSON.parse(state.content) as SyncPayload;
    expect(written.offers.map((offer) => offer.id)).toEqual(
      expect.arrayContaining(['a', 'b2', 'local-only'])
    );
  });
});

/**
 * 在首次 offers 读请求发出时，用另一连接同步创建写事务。
 * IndexedDB 按创建顺序串行化同 store 事务：基线读 → 另一标签页写 → 批量写事务，
 * 从而稳定复现「基线快照之后、事务校验之前被并发改动」。
 */
function injectConcurrentWriteOnFirstOfferRead(other: Dexie, record: ReturnType<typeof makeOffer>): () => void {
  const originalGet = IDBObjectStore.prototype.get;
  const originalGetAll = IDBObjectStore.prototype.getAll;
  let injected = false;
  const inject = () => {
    if (injected) return;
    injected = true;
    const tx = nativeDb(other).transaction('offers', 'readwrite');
    tx.objectStore('offers').put(record);
  };
  IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args) {
    if (this.name === 'offers') inject();
    return originalGet.apply(this, args);
  } as typeof originalGet;
  IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args) {
    if (this.name === 'offers') inject();
    return originalGetAll.apply(this, args);
  } as typeof originalGetAll;
  return () => {
    IDBObjectStore.prototype.get = originalGet;
    IDBObjectStore.prototype.getAll = originalGetAll;
  };
}

describe('P1-2 批量写路径乐观锁', () => {
  it('updateMany：基线快照后被其他标签页改动时整批拒绝', async () => {
    const { batchClaim } = await import('../src/lib/store');
    await db.offers.put(makeOffer({ id: 'o1', updatedAt: OLD, rev: 0 }));
    await db.offers.put(makeOffer({ id: 'o2', updatedAt: OLD, rev: 0 }));
    const other = otherTab();
    await other.open();
    const restore = injectConcurrentWriteOnFirstOfferRead(
      other,
      makeOffer({ id: 'o1', title: '另一标签页新编辑', updatedAt: NEWER, rev: 5 })
    );

    try {
      await expect(batchClaim(['o1', 'o2'])).rejects.toThrow('已被其他标签页或设备修改');
      expect((await db.offers.get('o1'))?.title).toBe('另一标签页新编辑');
      expect((await db.offers.get('o2'))?.status).toBe('unclaimed');
    } finally {
      restore();
      await other.close();
    }
  });

  it('batchRemove：基线快照后被其他标签页改动时整批拒绝', async () => {
    const { batchRemove } = await import('../src/lib/store');
    await db.offers.put(makeOffer({ id: 'o1', updatedAt: OLD, rev: 0 }));
    await db.offers.put(makeOffer({ id: 'o2', updatedAt: OLD, rev: 0 }));
    const other = otherTab();
    await other.open();
    const restore = injectConcurrentWriteOnFirstOfferRead(
      other,
      makeOffer({ id: 'o2', title: '另一标签页新编辑', updatedAt: NEWER, rev: 3 })
    );

    try {
      await expect(batchRemove(['o1', 'o2'])).rejects.toThrow('已被其他标签页或设备修改');
      expect((await db.offers.get('o1'))?.deletedAt).toBeUndefined();
      expect((await db.offers.get('o2'))?.title).toBe('另一标签页新编辑');
    } finally {
      restore();
      await other.close();
    }
  });

  it('importOffers：计划快照后被其他标签页改动时整批拒绝', async () => {
    const { importOffers } = await import('../src/lib/store');
    await db.offers.put(makeOffer({ id: 'o1', title: '旧版本', updatedAt: OLD, rev: 0 }));
    // 与已有记录同 dedupeKey，触发 overwrite 更新计划
    const incoming = makeOffer({ id: 'o1', title: '旧版本', updatedAt: OLD, rev: 0, priority: 2 });
    const other = otherTab();
    await other.open();
    const restore = injectConcurrentWriteOnFirstOfferRead(
      other,
      makeOffer({ id: 'o1', title: '另一标签页新编辑', updatedAt: NEWER, rev: 4 })
    );

    try {
      await expect(importOffers([incoming], 'overwrite')).rejects.toThrow(
        '已被其他标签页或设备修改'
      );
      expect((await db.offers.get('o1'))?.title).toBe('另一标签页新编辑');
    } finally {
      restore();
      await other.close();
    }
  });
});

describe('P2 修复回归', () => {
  it('迁移步骤与 schemaVersion 写入在同一事务，失败时整体回滚', async () => {
    const originalRun = MIGRATIONS[0].run;
    let stepRan = false;
    MIGRATIONS[0].run = async () => {
      stepRan = true;
      await db.offers.put(makeOffer({ id: 'migrated' }));
      throw new Error('模拟迁移失败');
    };
    try {
      await expect(runMigrations()).rejects.toThrow('模拟迁移失败');
      expect(stepRan).toBe(true);
      expect((await db.meta.get('schemaVersion'))?.value).toBeUndefined();
      expect(await db.offers.count()).toBe(0);
    } finally {
      MIGRATIONS[0].run = originalRun;
    }
  });

  it('首次同步 pendingBreakdown 不计删除墓碑', async () => {
    await db.offers.put(makeOffer({ id: 'live', updatedAt: OLD }));
    await db.offers.put(makeOffer({ id: 'tomb', updatedAt: OLD, deletedAt: NEWER }));
    expect(await pendingBreakdown()).toEqual({ offers: 1, views: 0 });
  });

  it('本机时钟偏慢时 lastSyncAt 不超前于本机时间', async () => {
    const state: RemoteState = {
      id: 'g1',
      content: JSON.stringify(payload([])),
      gets: 0,
      patches: 0,
      dateHeader: new Date(Date.now() + 60_000).toUTCString()
    };
    await syncNow(config(), { fetch: makeFetch(state), retries: 0 });
    const last = await getLastSyncAt();
    expect(Date.parse(last)).toBeLessThanOrEqual(Date.now());
  });

  it('时钟偏差过大时在同步状态中提示', async () => {
    const state: RemoteState = {
      id: 'g1',
      content: JSON.stringify(payload([])),
      gets: 0,
      patches: 0,
      dateHeader: new Date(Date.now() + 10 * 60_000).toUTCString()
    };
    await syncNow(config(), { fetch: makeFetch(state), retries: 0 });
    expect(get(syncStatus).hint).toContain('时钟');
  });

  it('compactOps 清理未导出日志后仍保留待备份提醒', async () => {
    await db.ops.put({
      opId: 'old-op',
      clientId: 'dev-a',
      ts: '2026-01-01T00:00:00.000Z',
      type: 'update',
      entity: 'offer',
      recordId: 'o1'
    });
    expect((await getBackupStatus()).pending).toBe(1);
    await compactOps(30, new Date('2026-11-29T00:00:00.000Z'));
    expect((await getStorageStats()).ops).toBe(0);
    expect((await getBackupStatus()).pending).toBeGreaterThanOrEqual(1);
    await markExported();
    expect((await getBackupStatus()).pending).toBe(0);
  });

  it('2001 年前的毫秒时间戳不被误放大 1000 倍', () => {
    expect(asTimestamp(788_918_400_000)).toBe('1995-01-01T00:00:00.000Z');
    expect(asTimestamp(1_764_800_000)).toBe(new Date(1_764_800_000 * 1000).toISOString());
    expect(asTimestamp(1_764_800_000_000)).toBe(new Date(1_764_800_000_000).toISOString());
  });

  it('applyMerged 批量处理多个视图墓碑时不重复写 delete op', async () => {
    const view = (id: string): SavedView => ({
      id,
      name: id,
      filter: defaultFilter(),
      createdAt: OLD,
      updatedAt: OLD
    });
    await db.views.put(view('v1'));
    await db.views.put(view('v2'));
    await db.views.put(view('v3'));
    const merged: SyncPayload = {
      ...payload([]),
      viewDeletes: { v1: NEWER, v2: NEWER, v3: NEWER }
    };
    await applyMerged(merged);
    await applyMerged(merged);
    const ops = await db.ops
      .filter((op) => op.entity === 'view' && op.type === 'delete')
      .toArray();
    expect(ops.map((op) => op.recordId).sort()).toEqual(['v1', 'v2', 'v3']);
    expect(await db.views.count()).toBe(0);
  });
});
