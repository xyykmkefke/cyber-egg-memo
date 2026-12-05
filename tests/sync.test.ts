import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { defaultFilter, type SavedView } from '../src/lib/filter';
import {
  canonicalPayload,
  diagnoseSyncError,
  getLastSyncAt,
  getLastConflicts,
  GistError,
  loadSyncConfig,
  mergePayload,
  isNewerOffer,
  parseSyncPayload,
  pendingBreakdown,
  resolveConflict,
  serializePayload,
  syncNow,
  type SyncConfig,
  type SyncPayload
} from '../src/lib/sync';
import { makeOffer } from './factory';
import type { OpLog } from '../src/lib/types';
import { createSnapshot, restoreSnapshot } from '../src/lib/snapshots';
import { importOffers, removeOffer } from '../src/lib/store';

const FILE = 'cyber-egg.json';
const DESC = 'cyber-egg-memo-sync';

interface FakeGist {
  id: string;
  content: string;
  version: number;
  description: string;
}

interface FakeState {
  gists: Map<string, FakeGist>;
  nextId: number;
  failNext?: number;
  conflictOnce?: boolean;
  dropWrite?: boolean;
}

function makeFetch(state: FakeState): typeof fetch {
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (state.failNext && state.failNext > 0) {
      state.failNext--;
      return new Response(JSON.stringify({ message: 'boom' }), { status: 500 });
    }

    if (method === 'GET' && url.pathname === '/gists') {
      const list = [...state.gists.values()].map((gist) => ({
        id: gist.id,
        description: gist.description,
        files: { [FILE]: { content: gist.content } }
      }));
      return new Response(JSON.stringify(list), { status: 200 });
    }

    if (method === 'POST' && url.pathname === '/gists') {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        description?: string;
        files?: Record<string, { content?: string }>;
      };
      const id = `g${++state.nextId}`;
      const gist: FakeGist = {
        id,
        description: body.description ?? '',
        content: body.files?.[FILE]?.content ?? '',
        version: 1
      };
      state.gists.set(id, gist);
      return new Response(JSON.stringify({ id, files: { [FILE]: { content: gist.content } } }), {
        status: 201,
        headers: { ETag: `W/"v${gist.version}"` }
      });
    }

    const match = /^\/gists\/([^/]+)$/.exec(url.pathname);
    if (!match) return new Response('{}', { status: 404 });
    const gist = state.gists.get(match[1]);
    if (!gist) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });

    if (method === 'GET') {
      return new Response(
        JSON.stringify({
          id: gist.id,
          description: gist.description,
          files: { [FILE]: { content: gist.content } }
        }),
        { status: 200, headers: { ETag: `W/"v${gist.version}"` } }
      );
    }

    if (method === 'PATCH') {
      // 真实 GitHub 行为：Gist API 返回弱 ETag（W/"..."），而 If-Match 只接受强验证器，
      // PATCH 带上任何 If-Match 都会被 400 Bad Request 拒绝（v1.7.9 及之前的实际故障）。
      const ifMatch = new Headers(init?.headers).get('If-Match');
      if (ifMatch) {
        return new Response(JSON.stringify({ message: 'Bad Request' }), { status: 400 });
      }
      if (state.conflictOnce) {
        state.conflictOnce = false;
        return new Response(JSON.stringify({ message: 'Conflict' }), { status: 412 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        files?: Record<string, { content?: string }>;
      };
      if (!state.dropWrite) {
        gist.content = body.files?.[FILE]?.content ?? gist.content;
      }
      gist.version++;
      return new Response(
        JSON.stringify({ id: gist.id, files: { [FILE]: { content: gist.content } } }),
        { status: 200, headers: { ETag: `W/"v${gist.version}"` } }
      );
    }

    return new Response('{}', { status: 405 });
  };
  return impl as typeof fetch;
}

function payload(
  offers: ReturnType<typeof makeOffer>[],
  views: SavedView[] = [],
  viewDeletes: Record<string, string> = {}
): SyncPayload {
  return {
    app: 'cyber-egg-memo',
    schemaVersion: 2,
    exportedAt: '2026-11-29T00:00:00.000Z',
    offers,
    views,
    viewDeletes
  };
}

function config(gistId = ''): SyncConfig {
  return { token: 'token', gistId, deviceId: 'dev-a' };
}

describe('载荷保留非 slug 平台', () => {
  it('序列化与解析都不再丢弃中文平台记录', () => {
    const text = serializePayload(payload([makeOffer({ id: 'cn', provider: '阿里云' })]));
    const offers = (JSON.parse(text) as { offers: Array<{ provider: string }> }).offers;
    expect(offers).toHaveLength(1);
    expect(offers[0].provider).toBe('阿里云');
    expect(parseSyncPayload(text)?.offers[0]?.provider).toBe('阿里云');
  });
});

function seedGist(state: FakeState, content: SyncPayload): FakeGist {
  const gist: FakeGist = {
    id: 'g1',
    description: DESC,
    content: JSON.stringify(content, null, 2),
    version: 1
  };
  state.gists.set(gist.id, gist);
  return gist;
}

function makeView(id: string, updatedAt: string): SavedView {
  return {
    id,
    name: '学生',
    filter: { ...defaultFilter(), claim: ['open'] },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt
  };
}

beforeEach(async () => {
  await db.offers.clear();
  await db.views.clear();
  await db.ops.clear();
  await db.snapshots.clear();
  await db.meta.clear();
});

describe('Gist 同步', () => {
  it('首次同步创建 secret Gist 并上传本地记录', async () => {
    await db.offers.put(makeOffer({ id: 'o1', title: '本地额度' }));
    const state: FakeState = { gists: new Map(), nextId: 0 };

    const report = await syncNow(config(''), { fetch: makeFetch(state), retries: 0 });

    expect(state.gists.size).toBe(1);
    const gist = [...state.gists.values()][0];
    expect(gist.content).toContain('本地额度');
    expect(report.pushed).toBe(1);
    expect((await loadSyncConfig())?.gistId).toBe(gist.id);
  });

  it('第二台设备只填 Token 就能自动找到 Gist 并拉取', async () => {
    const state: FakeState = { gists: new Map(), nextId: 0 };
    seedGist(state, payload([makeOffer({ id: 'o1', title: '云端额度' })]));

    const report = await syncNow(config(''), { fetch: makeFetch(state), retries: 0 });

    expect(report.pulled).toBe(1);
    expect(report.applied).toBe(1);
    expect((await db.offers.get('o1'))?.title).toBe('云端额度');
    expect((await loadSyncConfig())?.gistId).toBe('g1');
  });

  it('本地较新保留本地并上传，远端较新拉取覆盖', async () => {
    await db.offers.put(
      makeOffer({
        id: 'o1',
        title: '本地新',
        clientId: 'dev-a',
        updatedAt: '2026-11-29T00:00:00.000Z'
      })
    );
    await db.offers.put(
      makeOffer({
        id: 'o2',
        title: '本地旧',
        clientId: 'dev-a',
        updatedAt: '2026-11-01T00:00:00.000Z'
      })
    );

    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(
      state,
      payload([
        makeOffer({
          id: 'o1',
          title: '远端旧',
          clientId: 'dev-b',
          updatedAt: '2026-11-28T00:00:00.000Z'
        }),
        makeOffer({
          id: 'o2',
          title: '远端新',
          clientId: 'dev-b',
          updatedAt: '2026-11-30T00:00:00.000Z'
        })
      ])
    );

    const report = await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect((await db.offers.get('o1'))?.title).toBe('本地新');
    expect((await db.offers.get('o2'))?.title).toBe('远端新');
    expect(report.pulled).toBe(1);
    expect(report.pushed).toBeGreaterThan(0);
    expect(gist.content).toContain('本地新');
  });

  it('删除墓碑随 Gist 同步，不会复活', async () => {
    await db.offers.put(
      makeOffer({
        id: 'o1',
        title: '已删除',
        updatedAt: '2026-11-29T01:00:00.000Z',
        deletedAt: '2026-11-29T01:00:00.000Z'
      })
    );

    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(
      state,
      payload([
        makeOffer({
          id: 'o1',
          title: '远端还活着',
          updatedAt: '2026-11-28T00:00:00.000Z'
        })
      ])
    );

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect(gist.content).toContain('deletedAt');
    expect((await db.offers.get('o1'))?.deletedAt).toBe('2026-11-29T01:00:00.000Z');
  });

  it('视图删除墓碑同步后不复活', async () => {
    const deletedAt = '2026-11-29T02:00:00.000Z';
    const op: OpLog = {
      opId: 'op-del-view',
      clientId: 'dev-a',
      ts: deletedAt,
      type: 'delete',
      entity: 'view',
      recordId: 'v1'
    };
    await db.ops.put(op);

    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(state, payload([], [makeView('v1', '2026-11-01T00:00:00.000Z')]));

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect(await db.views.get('v1')).toBeUndefined();
    const pushed = JSON.parse(gist.content) as { viewDeletes: Record<string, string> };
    expect(pushed.viewDeletes.v1).toBe(deletedAt);
  });

  it('远端内容损坏时拒绝覆盖本地', async () => {
    await db.offers.put(makeOffer({ id: 'o1', title: '本地' }));
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist: FakeGist = {
      id: 'g1',
      description: DESC,
      content: 'not-json',
      version: 1
    };
    state.gists.set('g1', gist);

    await expect(syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 })).rejects.toThrow(
      '无法解析'
    );
    expect((await db.offers.get('o1'))?.title).toBe('本地');
    expect(gist.content).toBe('not-json');
    expect(await getLastSyncAt()).toBe('');
  });

  it('回读校验失败时不记录同步时间', async () => {
    await db.offers.put(
      makeOffer({
        id: 'o1',
        title: '本地新',
        updatedAt: '2026-11-29T03:00:00.000Z'
      })
    );
    const state: FakeState = { gists: new Map(), nextId: 0, dropWrite: true };
    seedGist(
      state,
      payload([makeOffer({ id: 'o1', title: '远端旧', updatedAt: '2026-11-01T00:00:00.000Z' })])
    );

    await expect(syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 })).rejects.toThrow(
      '回读校验失败'
    );
    expect(await getLastSyncAt()).toBe('');
  });

  it('412 冲突会重新拉取合并并重试', async () => {
    await db.offers.put(
      makeOffer({
        id: 'o1',
        title: '本地新',
        updatedAt: '2026-11-29T04:00:00.000Z'
      })
    );
    const state: FakeState = { gists: new Map(), nextId: 0, conflictOnce: true };
    const gist = seedGist(
      state,
      payload([makeOffer({ id: 'o1', title: '远端旧', updatedAt: '2026-11-01T00:00:00.000Z' })])
    );

    const report = await syncNow(config('g1'), {
      fetch: makeFetch(state),
      retries: 2,
      sleep: async () => undefined
    });

    expect(report.pushed).toBeGreaterThan(0);
    expect(gist.content).toContain('本地新');
  });

  it('PATCH 不携带 If-Match（GitHub 弱 ETag 会被 400 拒绝）', async () => {
    await db.offers.put(
      makeOffer({
        id: 'o1',
        title: '本地新',
        updatedAt: '2026-11-29T05:00:00.000Z'
      })
    );
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(
      state,
      payload([makeOffer({ id: 'o1', title: '远端旧', updatedAt: '2026-11-01T00:00:00.000Z' })])
    );

    const report = await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect(report.pushed).toBeGreaterThan(0);
    expect(gist.content).toContain('本地新');
  });

  it('mergePayload 保持本地较新、吸收远端较新', () => {
    const local = payload([
      makeOffer({ id: 'a', title: '本地', updatedAt: '2026-11-29T00:00:00.000Z' })
    ]);
    const remote = payload([
      makeOffer({ id: 'a', title: '远端旧', updatedAt: '2026-11-28T00:00:00.000Z' }),
      makeOffer({ id: 'b', title: '远端新', updatedAt: '2026-11-30T00:00:00.000Z' })
    ]);

    const { merged, pulled } = mergePayload(local, remote);
    expect(merged.offers.find((offer) => offer.id === 'a')?.title).toBe('本地');
    expect(merged.offers.find((offer) => offer.id === 'b')?.title).toBe('远端新');
    expect(pulled).toBe(1);
    expect(canonicalPayload(merged)).toContain('远端新');
  });

  it('两端自上次同步后都改过同一条时报告冲突', () => {
    const local = payload([
      makeOffer({
        id: 'a',
        title: '本地改法',
        clientId: 'dev-a',
        updatedAt: '2026-11-29T00:00:00.000Z'
      })
    ]);
    const remote = payload([
      makeOffer({
        id: 'a',
        title: '远端改法',
        clientId: 'dev-b',
        updatedAt: '2026-11-30T00:00:00.000Z'
      })
    ]);

    const { conflicts } = mergePayload(local, remote, '2026-11-20T00:00:00.000Z');
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ id: 'a', winner: 'remote', title: '远端改法' });
  });

  it('只有一端在同步后改过时不报冲突', () => {
    const local = payload([
      makeOffer({ id: 'a', title: '本地', updatedAt: '2026-11-10T00:00:00.000Z' })
    ]);
    const remote = payload([
      makeOffer({ id: 'a', title: '远端', updatedAt: '2026-11-30T00:00:00.000Z' })
    ]);

    const { conflicts } = mergePayload(local, remote, '2026-11-20T00:00:00.000Z');
    expect(conflicts).toEqual([]);
  });

  it('resolveConflict 采用所选版本并清除冲突', async () => {
    const local = makeOffer({
      id: 'o1',
      title: '本地版本',
      updatedAt: '2026-11-29T00:00:00.000Z'
    });
    const remote = makeOffer({
      id: 'o1',
      title: '远端版本',
      updatedAt: '2026-11-30T00:00:00.000Z'
    });
    await db.meta.put({
      key: 'lastConflicts',
      value: [
        {
          id: 'o1',
          title: '远端版本',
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

  it('冲突检测后记录又被编辑时拒绝写回旧快照', async () => {
    const snapshot = makeOffer({
      id: 'o2',
      title: '冲突时的本地版本',
      updatedAt: '2026-11-29T00:00:00.000Z'
    });
    const remote = makeOffer({
      id: 'o2',
      title: '远端版本',
      updatedAt: '2026-11-30T00:00:00.000Z'
    });
    await db.offers.put({ ...snapshot, title: '冲突后的新编辑', updatedAt: '2026-12-01T00:00:00.000Z' });
    await db.meta.put({
      key: 'lastConflicts',
      value: [
        {
          id: 'o2',
          title: snapshot.title,
          winner: 'remote',
          localUpdatedAt: snapshot.updatedAt,
          remoteUpdatedAt: remote.updatedAt,
          local: snapshot,
          remote
        }
      ]
    });

    await expect(resolveConflict('o2', 'local')).rejects.toThrow('重新同步');
    expect((await db.offers.get('o2'))?.title).toBe('冲突后的新编辑');
    expect((await getLastConflicts()).map((item) => item.id)).toEqual(['o2']);
  });
});

describe('同步错误诊断', () => {
  it('401 归类为 Token 失效且不可重试', () => {
    const diagnosis = diagnoseSyncError(new GistError(401, 'Bad credentials'));
    expect(diagnosis).toMatchObject({ kind: 'auth', retryable: false });
    expect(diagnosis.hint).toContain('Token');
  });

  it('403 区分限流与权限不足', () => {
    expect(
      diagnoseSyncError(new GistError(403, 'API rate limit exceeded')).kind
    ).toBe('rate_limit');
    expect(diagnoseSyncError(new GistError(403, 'Forbidden')).kind).toBe('permission');
  });

  it('404 提示 Gist 不存在或无权限', () => {
    expect(diagnoseSyncError(new GistError(404, 'Not Found'))).toMatchObject({
      kind: 'missing_gist',
      retryable: false
    });
  });

  it('网络错误与 5xx 可重试', () => {
    expect(diagnoseSyncError(new GistError(0, 'Failed to fetch'))).toMatchObject({
      kind: 'network',
      retryable: true
    });
    expect(diagnoseSyncError(new GistError(502, 'Bad Gateway')).kind).toBe('network');
  });

  it('回读校验与远端损坏分别归类', () => {
    expect(diagnoseSyncError(new Error('回读校验失败：远端内容与写入不一致')).kind).toBe(
      'readback'
    );
    expect(diagnoseSyncError(new Error('远端数据无法解析，已保留本地数据')).kind).toBe(
      'remote_corrupt'
    );
  });
});

describe('待同步计数', () => {
  it('删除视图计入待同步，不会显示为已同步', async () => {
    await db.meta.put({ key: 'lastSyncAt', value: '2026-11-29T00:00:00.000Z' });
    await db.ops.put({
      opId: 'del-view',
      clientId: 'c1',
      ts: '2026-11-29T01:00:00.000Z',
      type: 'delete',
      entity: 'view',
      recordId: 'v9'
    });

    const breakdown = await pendingBreakdown();

    expect(breakdown.views).toBe(1);
  });

  it('已推送（早于上次同步）的视图删除不再计入', async () => {
    await db.meta.put({ key: 'lastSyncAt', value: '2026-11-29T02:00:00.000Z' });
    await db.ops.put({
      opId: 'old-del-view',
      clientId: 'c1',
      ts: '2026-11-29T01:00:00.000Z',
      type: 'delete',
      entity: 'view',
      recordId: 'v9'
    });

    expect((await pendingBreakdown()).views).toBe(0);
  });
});

describe('本地库存量时间戳', () => {
  it('非 ISO 的旧记录不再压过远端 ISO 新记录，待同步也归零', async () => {
    await db.offers.put(
      makeOffer({
        id: 'o1',
        title: '本地旧',
        createdAt: '2026/01/05',
        updatedAt: '2026/01/05',
        clientId: 'dev-a'
      })
    );
    await db.views.put({
      id: 'v1',
      name: '本地旧视图',
      filter: { ...defaultFilter(), claim: ['open'] },
      createdAt: '2026/01/05',
      updatedAt: '2026/01/05'
    });

    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(
      state,
      payload(
        [
          makeOffer({
            id: 'o1',
            title: '远端新',
            updatedAt: '2026-02-01T00:00:00.000Z',
            clientId: 'dev-b'
          })
        ],
        [
          {
            id: 'v1',
            name: '远端新视图',
            filter: { ...defaultFilter(), claim: ['open'] },
            createdAt: '2026-02-01T00:00:00.000Z',
            updatedAt: '2026-02-01T00:00:00.000Z'
          }
        ]
      )
    );

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    // 修复前 "2026/01/05" 按字符串大于 "2026-02-01T…"，本地旧记录胜出且待同步恒为 1。
    expect((await db.offers.get('o1'))?.title).toBe('远端新');
    expect((await db.views.get('v1'))?.name).toBe('远端新视图');
    expect((await pendingBreakdown()).offers).toBe(0);
    expect(gist.content).toContain('远端新');
  });

  it('本地确实更新时保留本地，待同步按时间值归零', async () => {
    await db.offers.put(
      makeOffer({
        id: 'o1',
        title: '本地新',
        createdAt: '2026/03/01',
        updatedAt: '2026/03/01',
        clientId: 'dev-a'
      })
    );
    const state: FakeState = { gists: new Map(), nextId: 0 };
    seedGist(
      state,
      payload([
        makeOffer({
          id: 'o1',
          title: '远端旧',
          updatedAt: '2026-02-01T00:00:00.000Z',
          clientId: 'dev-b'
        })
      ])
    );

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect((await db.offers.get('o1'))?.title).toBe('本地新');
    // 库内仍是 2026/03/01，但比较按时间值，已同步后不应再计入待同步。
    expect((await pendingBreakdown()).offers).toBe(0);
  });
});

describe('视图删除墓碑时间戳', () => {
  it('非 ISO 的远端墓碑不会删掉更新的视图，推送时归一', async () => {
    await db.views.put(makeView('v1', '2026-02-01T00:00:00.000Z'));
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(state, payload([], [], { v1: '2026/01/05' }));

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    // 修复前 '2026/01/05' 按字符串大于 '2026-02-01T…'，视图被误删。
    expect((await db.views.get('v1'))?.updatedAt).toBe('2026-02-01T00:00:00.000Z');
    expect(gist.content).not.toContain('2026/01/05');
  });

  it('本地非 ISO 的视图墓碑推送前归一，按时间值判断能否删除', async () => {
    await db.views.put(makeView('v1', '2026-01-01T00:00:00.000Z'));
    await db.ops.put({
      opId: 'del-v1',
      clientId: 'c1',
      ts: '2026/02/01',
      type: 'delete',
      entity: 'view',
      recordId: 'v1'
    });
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(state, payload([], []));

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    // 墓碑（02-01）确实晚于视图（01-01），应删除；推送内容里墓碑已归一。
    expect(await db.views.get('v1')).toBeUndefined();
    expect(gist.content).not.toContain('2026/02/01');
  });
});

describe('远端载荷校验', () => {
  it('isNewerOffer 不采信未来时间戳', () => {
    expect(
      isNewerOffer(
        { updatedAt: '9999-12-31T00:00:00.000Z' },
        { updatedAt: '2026-12-03T00:00:00.000Z' }
      )
    ).toBe(false);
  });

  it('未来时间戳的新记录不写入本地，但远端记录保留不被删除', async () => {
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(
      state,
      payload([
        makeOffer({ id: 'evil', title: '未来', updatedAt: '9999-12-31T00:00:00.000Z' })
      ])
    );

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect(await db.offers.get('evil')).toBeUndefined();
    // 修复前 merged 剔除该条后 PATCH 会把远端记录永久删掉（时钟超前的设备丢数据）。
    expect(gist.content).toContain('9999-12-31');
  });

  it('未来时间戳不能覆盖本地记录', async () => {
    await db.offers.put(
      makeOffer({ id: 'o1', title: '本地', updatedAt: '2026-12-03T00:00:00.000Z' })
    );
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(
      state,
      payload([
        makeOffer({ id: 'o1', title: '未来', updatedAt: '9999-12-31T00:00:00.000Z' })
      ])
    );

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect((await db.offers.get('o1'))?.title).toBe('本地');
    expect(gist.content).not.toContain('9999-12-31');
  });

  it('未来时间戳的远端视图不写入本地，但远端保留', async () => {
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(
      state,
      payload(
        [],
        [
          {
            id: 'v1',
            name: '未来视图',
            filter: { ...defaultFilter(), claim: ['open'] },
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '9999-12-31T00:00:00.000Z'
          }
        ]
      )
    );

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect(await db.views.get('v1')).toBeUndefined();
    expect(gist.content).toContain('9999-12-31');
  });

  it('未来时间戳的视图墓碑不删本地视图，并保留在远端', async () => {
    await db.views.put(makeView('v1', '2026-12-01T00:00:00.000Z'));
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(state, payload([], [], { v1: '9999-12-31T00:00:00.000Z' }));

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect(await db.views.get('v1')).toBeTruthy();
    expect(gist.content).toContain('9999-12-31');
  });

  it('24h 容差边界：容差内按 LWW 接受，超过保留本地且保留远端记录', () => {
    const now = Date.now();
    const within = new Date(now + 23 * 3_600_000).toISOString();
    const beyond = new Date(now + 25 * 3_600_000).toISOString();
    const local = payload([
      makeOffer({
        id: 'a',
        title: '本地A',
        updatedAt: new Date(now - 2 * 3_600_000).toISOString()
      }),
      makeOffer({
        id: 'b',
        title: '本地B',
        updatedAt: new Date(now - 2 * 3_600_000).toISOString()
      })
    ]);
    const remote = payload([
      makeOffer({ id: 'a', title: '远端A', updatedAt: within }),
      makeOffer({ id: 'b', title: '远端B', updatedAt: beyond }),
      makeOffer({ id: 'c', title: '仅远端C', updatedAt: beyond })
    ]);

    const { merged } = mergePayload(local, remote);
    const byId = new Map(merged.offers.map((offer) => [offer.id, offer]));
    expect(byId.get('a')?.title).toBe('远端A');
    expect(byId.get('b')?.title).toBe('本地B');
    // 无本地副本的未来记录原样保留，避免 PATCH 把远端删掉。
    expect(byId.get('c')?.title).toBe('仅远端C');
  });

  it('本地未来墓碑不会把视图从合并结果里删掉', () => {
    const view = {
      id: 'v1',
      name: '学生',
      filter: { ...defaultFilter(), claim: ['open' as const] },
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z'
    };
    const local = { ...payload([], [view]), viewDeletes: { v1: '9999-12-31T00:00:00.000Z' } };

    const { merged } = mergePayload(local, null);

    expect(merged.views.map((item) => item.id)).toEqual(['v1']);
  });

  it('app 或 schemaVersion 不符时拒绝载荷，缺字段仍兼容', async () => {
    expect(parseSyncPayload(JSON.stringify({ app: 'other', offers: [] }))).toBeNull();
    expect(
      parseSyncPayload(JSON.stringify({ app: 'cyber-egg-memo', schemaVersion: 99, offers: [] }))
    ).toBeNull();
    // 非数字 schemaVersion 不能被当作兼容载荷（此前只挡了数字 > 当前版本）。
    expect(parseSyncPayload(JSON.stringify({ schemaVersion: '99', offers: [] }))).toBeNull();
    expect(parseSyncPayload(JSON.stringify({ schemaVersion: null, offers: [] }))).toBeNull();
    expect(parseSyncPayload(JSON.stringify({ schemaVersion: true, offers: [] }))).toBeNull();
    expect(parseSyncPayload(JSON.stringify({ offers: [] }))).not.toBeNull();

    const state: FakeState = { gists: new Map(), nextId: 0 };
    seedGist(state, { ...payload([makeOffer({ id: 'o1' })]), app: 'other' });
    await expect(syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 })).rejects.toThrow(
      '无法解析'
    );
    expect(await db.offers.count()).toBe(0);
  });
});

describe('载荷形状校验', () => {
  it('viewDeletes 接受 epoch 数字并归一为 ISO', () => {
    const parsed = parseSyncPayload(JSON.stringify({ viewDeletes: { v1: 1764800000000 } }));
    expect(parsed?.viewDeletes.v1).toBe(new Date(1764800000000).toISOString());
  });

  it('毫秒与秒级 epoch 的 updatedAt 都被接受并归一', () => {
    const ms = parseSyncPayload(
      JSON.stringify({
        offers: [{ id: 'o1', provider: 'wiro', title: '毫秒', updatedAt: 1764800000000 }]
      })
    );
    expect(ms?.offers[0].updatedAt).toBe(new Date(1764800000000).toISOString());

    const sec = parseSyncPayload(
      JSON.stringify({
        offers: [{ id: 'o2', provider: 'wiro', title: '秒', updatedAt: 1764800000 }]
      })
    );
    expect(sec?.offers[0].updatedAt).toBe(new Date(1764800000 * 1000).toISOString());

    const tomb = parseSyncPayload(JSON.stringify({ viewDeletes: { v1: 1764800000 } }));
    expect(tomb?.viewDeletes.v1).toBe(new Date(1764800000 * 1000).toISOString());
  });

  it('越界数字墓碑归一为最旧值，不让整包解析失败', () => {
    const parsed = parseSyncPayload(
      JSON.stringify({
        viewDeletes: { bad: 8640000000000001, ok: '2026-12-01T00:00:00.000Z' }
      })
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.viewDeletes.bad).toBe('1970-01-01T00:00:00.000Z');
    expect(parsed?.viewDeletes.ok).toBe('2026-12-01T00:00:00.000Z');
  });

  it('非法的 viewDeletes 字符串保留为最旧墓碑而不是消失', () => {
    const parsed = parseSyncPayload(JSON.stringify({ viewDeletes: { v1: 'garbage' } }));
    expect(parsed?.viewDeletes.v1).toBe('1970-01-01T00:00:00.000Z');
  });

  it('同步后本地非法时间戳写回归一值', async () => {
    await db.offers.put({
      ...makeOffer({ id: 'o1' }),
      createdAt: 'garbage',
      updatedAt: 'garbage'
    });
    const state: FakeState = { gists: new Map(), nextId: 0 };
    seedGist(state, payload([]));

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    const row = await db.offers.get('o1');
    expect(row?.createdAt).toBe('1970-01-01T00:00:00.000Z');
    expect(row?.updatedAt).toBe('1970-01-01T00:00:00.000Z');
  });

  it('viewDeletes 为数组时忽略，不生成数字键墓碑', () => {
    const parsed = parseSyncPayload(
      JSON.stringify({ viewDeletes: ['2026-12-01T00:00:00.000Z'] })
    );
    expect(parsed?.viewDeletes).toEqual({});
  });

  it('非法 updatedAt 的远端记录保留为最旧戳，不覆盖本地', async () => {
    const parsed = parseSyncPayload(
      JSON.stringify({
        offers: [{ id: 'o1', provider: 'wiro', title: '远端', updatedAt: 'garbage' }]
      })
    );
    expect(parsed?.offers).toHaveLength(1);
    expect(parsed?.offers[0].updatedAt).toBe('1970-01-01T00:00:00.000Z');

    await db.offers.put(
      makeOffer({ id: 'o1', title: '本地', updatedAt: '2026-12-03T00:00:00.000Z' })
    );
    const state: FakeState = { gists: new Map(), nextId: 0 };
    state.gists.set('g1', {
      id: 'g1',
      description: DESC,
      content: JSON.stringify({
        offers: [{ id: 'o1', provider: 'wiro', title: '远端', updatedAt: 'garbage' }]
      }),
      version: 1
    });

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect((await db.offers.get('o1'))?.title).toBe('本地');
  });

  it('无本地副本时非法 updatedAt 的记录保留，不被 PATCH 删除', async () => {
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = {
      id: 'g1',
      description: DESC,
      content: JSON.stringify({
        offers: [{ id: 'bad1', provider: 'wiro', title: '远端坏戳', updatedAt: 'garbage' }]
      }),
      version: 1
    };
    state.gists.set('g1', gist);

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    const row = await db.offers.get('bad1');
    expect(row?.title).toBe('远端坏戳');
    expect(row?.updatedAt).toBe('1970-01-01T00:00:00.000Z');
    // 修复前该条被跳过，merged 不含它，PATCH 会把远端记录删掉。
    expect(gist.content).toContain('远端坏戳');
  });

  it('非法 updatedAt 的远端视图同样保留', async () => {
    const parsed = parseSyncPayload(
      JSON.stringify({ views: [{ id: 'v1', name: '坏戳视图', updatedAt: 'garbage' }] })
    );
    expect(parsed?.views).toHaveLength(1);
    expect(parsed?.views[0].updatedAt).toBe('1970-01-01T00:00:00.000Z');

    const state: FakeState = { gists: new Map(), nextId: 0 };
    state.gists.set('g1', {
      id: 'g1',
      description: DESC,
      content: JSON.stringify({ views: [{ id: 'v1', name: '坏戳视图', updatedAt: 'garbage' }] }),
      version: 1
    });

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect((await db.views.get('v1'))?.name).toBe('坏戳视图');
  });

  it('非 ISO 但可解析的 updatedAt 仍被接受并归一', () => {
    const parsed = parseSyncPayload(
      JSON.stringify({
        offers: [{ id: 'o1', provider: 'wiro', title: 'x', updatedAt: '2026/02/01' }]
      })
    );
    expect(parsed?.offers[0].updatedAt).toBe(new Date('2026/02/01').toISOString());
  });
});

it('本地非法 updatedAt 不计入待同步', async () => {
    await db.meta.put({ key: 'lastSyncAt', value: '2026-12-01T00:00:00.000Z' });
    await db.offers.put(makeOffer({ id: 'g1', updatedAt: 'garbage' }));

    expect((await pendingBreakdown()).offers).toBe(0);
  });

  it('createdAt 非法时 canonical 稳定，不会每次回填 now', () => {
    const bad = payload([
      makeOffer({ id: 'x', createdAt: 'garbage', updatedAt: '2026-12-01T00:00:00.000Z' })
    ]);

    const first = canonicalPayload(bad);
    const second = canonicalPayload(bad);

    expect(first).toBe(second);
    expect(first).toContain('1970-01-01T00:00:00.000Z');
  });

describe('视图墓碑归一判别', () => {
  it('collectViewDeletes 对混合 ISO/非 ISO 墓碑取真实最大值', async () => {
    // 视图更新于 01-15：真实最大墓碑是 02-01（删），若按字符串比较会误取 2026/01/05（留）。
    await db.views.put(makeView('v9', '2026-01-15T00:00:00.000Z'));
    await db.ops.put({
      opId: 'op-slash',
      clientId: 'c1',
      ts: '2026/01/05',
      type: 'delete',
      entity: 'view',
      recordId: 'v9'
    });
    await db.ops.put({
      opId: 'op-iso',
      clientId: 'c1',
      ts: '2026-02-01T00:00:00.000Z',
      type: 'delete',
      entity: 'view',
      recordId: 'v9'
    });
    const state: FakeState = { gists: new Map(), nextId: 0 };
    seedGist(state, payload([]));

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect(await db.views.get('v9')).toBeUndefined();
  });

  it('canonicalPayload 把 viewDeletes 的非 ISO 字符串归一为 ISO', () => {
    const text = canonicalPayload(payload([], [], { v1: '2026/01/05' }));
    expect(text).toContain(new Date('2026/01/05').toISOString());
    expect(text).not.toContain('2026/01/05');
  });

  it('parseSyncPayload 解析时归一非 ISO 的 viewDeletes 字符串', () => {
    const parsed = parseSyncPayload(JSON.stringify({ viewDeletes: { v1: '2026/01/05' } }));
    expect(parsed?.viewDeletes.v1).toBe(new Date('2026/01/05').toISOString());
  });
});

describe('同步边界', () => {
  it('Gist 在第 6 页也能找到，不会新建副本', async () => {
    const filler = (page: number, index: number) => ({
      id: `x${page}-${index}`,
      description: 'other',
      files: { [FILE]: { content: '{}' } }
    });
    const pages = Array.from({ length: 5 }, (_, page) =>
      Array.from({ length: 100 }, (_, index) => filler(page, index))
    );
    let targetContent = JSON.stringify(payload([]));
    pages.push([
      { id: 'g-target', description: DESC, files: { [FILE]: { content: targetContent } } }
    ]);

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(raw);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.pathname === '/gists') {
        const page = Number(url.searchParams.get('page') ?? '1');
        return new Response(JSON.stringify(pages[page - 1] ?? []), { status: 200 });
      }
      if (url.pathname === '/gists/g-target' && method === 'GET') {
        return new Response(
          JSON.stringify({ id: 'g-target', description: DESC, files: { [FILE]: { content: targetContent } } }),
          { status: 200 }
        );
      }
      if (url.pathname === '/gists/g-target' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          files?: Record<string, { content?: string }>;
        };
        targetContent = body.files?.[FILE]?.content ?? targetContent;
        return new Response(
          JSON.stringify({ id: 'g-target', description: DESC, files: { [FILE]: { content: targetContent } } }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await db.offers.put(makeOffer({ id: 'o1' }));
    await syncNow(config(''), { fetch: fetchImpl, retries: 0 });

    // 修复前只扫 5 页，找不到会再建一个 Gist（state 里查不到，这里看保存的 id）。
    expect((await loadSyncConfig())?.gistId).toBe('g-target');
  });

  it('空白 id 的同步记录被丢弃', () => {
    const parsed = parseSyncPayload(
      JSON.stringify({
        offers: [{ id: ' ', provider: 'wiro', title: 'x' }],
        views: [{ id: ' ', name: 'v' }]
      })
    );
    expect(parsed?.offers).toEqual([]);
    expect(parsed?.views).toEqual([]);
  });

  it('远端视图墓碑落本地 delete op，且重复同步不重复写', async () => {
    const state: FakeState = { gists: new Map(), nextId: 0 };
    seedGist(state, payload([], [], { v1: '2026-12-01T00:00:00.000Z' }));
    const fetchImpl = makeFetch(state);

    await syncNow(config('g1'), { fetch: fetchImpl, retries: 0 });
    let ops = (await db.ops.toArray()).filter(
      (op) => op.entity === 'view' && op.type === 'delete' && op.recordId === 'v1'
    );
    expect(ops).toHaveLength(1);
    expect(ops[0].ts).toBe('2026-12-01T00:00:00.000Z');

    await syncNow(config('g1'), { fetch: fetchImpl, retries: 0 });
    ops = (await db.ops.toArray()).filter(
      (op) => op.entity === 'view' && op.type === 'delete' && op.recordId === 'v1'
    );
    expect(ops).toHaveLength(1);
  });
});

describe('快照恢复与同步的一致性', () => {
  it('撤销导入后，同步不会把被清掉的记录从远端拉回', async () => {
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const fetchImpl = makeFetch(state);

    await db.offers.put(makeOffer({ id: 'o1', title: '原有' }));
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    await importOffers([makeOffer({ id: 'n1', title: '导入' })], 'skip');
    await syncNow(config(''), { fetch: fetchImpl, retries: 0 });

    await restoreSnapshot(snapshot.id, { allowEmpty: true });
    await syncNow(config(''), { fetch: fetchImpl, retries: 0 });

    // 修复前恢复直接删行，第二次同步把远端仍存活的 n1 又拉了回来。
    const n1 = await db.offers.get('n1');
    expect(n1?.deletedAt).toBeTruthy();
    expect(state.gists.size).toBe(1);
  });

  it('恢复已删除的记录后，同步不会按远端旧墓碑再删一次', async () => {
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const fetchImpl = makeFetch(state);

    await db.offers.put(
      makeOffer({ id: 'o1', title: '原有', updatedAt: '2026-11-01T00:00:00.000Z' })
    );
    const snapshot = await createSnapshot('manual', '2026-11-29T00:00:00.000Z');
    await removeOffer('o1');
    // 固定墓碑时间，避免与恢复写入落在同一毫秒导致比较依赖 clientId。
    const tombstone = await db.offers.get('o1');
    await db.offers.put({ ...tombstone!, updatedAt: '2026-11-02T00:00:00.000Z' });
    await syncNow(config(''), { fetch: fetchImpl, retries: 0 });

    await restoreSnapshot(snapshot.id);
    await syncNow(config(''), { fetch: fetchImpl, retries: 0 });

    // 修复前恢复保留旧 updatedAt（11-01），比远端墓碑（11-02）旧，同步后又被删。
    expect((await db.offers.get('o1'))?.deletedAt).toBeUndefined();
  });
});

describe('载荷形状端到端', () => {
  it('数字墓碑合并后推送 ISO，且不会误删更新的视图', async () => {
    await db.views.put(makeView('v1', '2026-12-01T00:00:00.000Z'));
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const gist = seedGist(state, payload([], [], { v1: 1764800000000 as never }));

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    expect(await db.views.get('v1')).toBeTruthy();
    const pushed = JSON.parse(gist.content) as {
      views: Array<{ id: string }>;
      viewDeletes: Record<string, string>;
    };
    expect(pushed.views.map((view) => view.id)).toEqual(['v1']);
    expect(pushed.viewDeletes.v1).toBeUndefined();
  });

  it('非法 updatedAt 的远端视图以最旧戳保留，远端内容不丢', async () => {
    const state: FakeState = { gists: new Map(), nextId: 0 };
    const content = JSON.stringify({
      offers: [],
      views: [{ id: 'v9', name: '坏戳视图', updatedAt: 'garbage' }]
    });
    state.gists.set('g1', { id: 'g1', description: DESC, content, version: 1 });

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    const view = await db.views.get('v9');
    expect(view?.name).toBe('坏戳视图');
    expect(view?.updatedAt).toBe('1970-01-01T00:00:00.000Z');
    expect(state.gists.get('g1')!.content).toContain('v9');
  });
});

describe('同名视图收敛', () => {
  const named = (id: string, updatedAt: string) => ({
    id,
    name: '学生',
    filter: { ...defaultFilter(), claim: ['open' as const] },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt
  });

  it('合并时保留较新一份并给被丢弃 id 写墓碑', () => {
    const older = named('b', '2026-12-01T00:00:00.000Z');
    const newer = named('a', '2026-12-02T00:00:00.000Z');

    const { merged } = mergePayload(payload([], [older]), payload([], [newer]));

    expect(merged.views.map((view) => view.id)).toEqual(['a']);
    expect(merged.viewDeletes.b).toBe('2026-12-01T00:00:00.000Z');
  });

  it('同步后本地同名副本只剩较新的一条', async () => {
    await db.views.put({
      ...makeView('v1', '学生'),
      updatedAt: '2026-12-01T00:00:00.000Z'
    });
    await db.views.put({
      ...makeView('v2', '学生'),
      updatedAt: '2026-12-02T00:00:00.000Z'
    });
    const state: FakeState = { gists: new Map(), nextId: 0 };
    seedGist(state, payload([]));

    await syncNow(config('g1'), { fetch: makeFetch(state), retries: 0 });

    const rows = await db.views.toArray();
    expect(rows.map((view) => view.id)).toEqual(['v2']);
  });
});
