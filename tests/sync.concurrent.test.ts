import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { makeOffer } from './factory';
import { getLastSyncAt, syncNow, type SyncConfig, type SyncPayload } from '../src/lib/sync';

const FILE = 'cyber-egg.json';

interface RemoteState {
  id: string;
  content: string;
  getCount: number;
  patchCount: number;
  lastIfMatch: string | null;
}

function payload(offers: SyncPayload['offers']): SyncPayload {
  return {
    app: 'cyber-egg-memo',
    schemaVersion: 2,
    exportedAt: '2026-11-29T00:00:00.000Z',
    offers,
    views: [],
    viewDeletes: {}
  };
}

/** 每次 GET 返回旧内容之后再调用 mutateAfterRead，模拟「读与写之间另一设备写入」。 */
function makeFetch(state: RemoteState, mutateAfterRead: (state: RemoteState) => void): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (method === 'GET' && url.pathname === `/gists/${state.id}`) {
      const body = state.content;
      state.getCount++;
      mutateAfterRead(state);
      return new Response(
        JSON.stringify({ id: state.id, files: { [FILE]: { content: body } } }),
        { status: 200 }
      );
    }

    if (method === 'PATCH' && url.pathname === `/gists/${state.id}`) {
      // 真实 GitHub 对带 If-Match 的 PATCH 返回 400（Gist 只提供弱 ETag）。
      state.lastIfMatch = new Headers(init?.headers).get('If-Match');
      if (state.lastIfMatch) {
        return new Response(JSON.stringify({ message: 'Bad Request' }), { status: 400 });
      }
      state.patchCount++;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        files?: Record<string, { content?: string }>;
      };
      state.content = body.files?.[FILE]?.content ?? state.content;
      return new Response(
        JSON.stringify({ id: state.id, files: { [FILE]: { content: state.content } } }),
        { status: 200 }
      );
    }

    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

function config(): SyncConfig {
  return { token: 'token', gistId: 'g1', deviceId: 'dev-a' };
}

const baseOffer = makeOffer({
  id: 'base',
  title: '远端已有',
  clientId: 'dev-b',
  updatedAt: '2026-11-20T00:00:00.000Z'
});

const localOffer = makeOffer({
  id: 'a1',
  title: '本地新增',
  clientId: 'dev-a',
  updatedAt: '2026-12-01T00:00:00.000Z'
});

const concurrentOffer = makeOffer({
  id: 'b1',
  title: '另一设备新增',
  clientId: 'dev-b',
  updatedAt: '2026-11-25T00:00:00.000Z'
});

beforeEach(async () => {
  await db.offers.clear();
  await db.views.clear();
  await db.ops.clear();
  await db.snapshots.clear();
  await db.meta.clear();
});

describe('同步写前新鲜读与冲突重合并', () => {
  it('首次读与 PATCH 之间另一设备写入时重合并，远端同时保留两端记录', async () => {
    await db.offers.put(localOffer);
    const state: RemoteState = {
      id: 'g1',
      content: JSON.stringify(payload([baseOffer])),
      getCount: 0,
      patchCount: 0,
      lastIfMatch: null
    };
    const fetchImpl = makeFetch(state, (remote) => {
      // 只在首次 read 之后插入并发写入；后续读取保持稳定，模拟一次可重合并的冲突。
      if (remote.getCount !== 1) return;
      remote.content = JSON.stringify(payload([baseOffer, concurrentOffer]));
    });

    await syncNow(config(), { fetch: fetchImpl, retries: 0 });

    const written = JSON.parse(state.content) as SyncPayload;
    expect(written.offers.map((offer) => offer.id).sort()).toEqual(['a1', 'b1', 'base']);
    expect((await db.offers.get('a1'))?.title).toBe('本地新增');
    expect((await db.offers.get('b1'))?.title).toBe('另一设备新增');
    expect(await getLastSyncAt()).not.toBe('');
    expect(state.lastIfMatch).toBeNull();
  });

  it('远端持续变化时最多重合并 2 次后放弃写入，本地数据保留', async () => {
    await db.offers.put(localOffer);
    const state: RemoteState = {
      id: 'g1',
      content: JSON.stringify(payload([baseOffer])),
      getCount: 0,
      patchCount: 0,
      lastIfMatch: null
    };
    let extra = 0;
    const fetchImpl = makeFetch(state, (remote) => {
      extra++;
      const parsed = JSON.parse(remote.content) as SyncPayload;
      parsed.offers.push(
        makeOffer({
          id: `b${extra}`,
          title: `另一设备第 ${extra} 次写入`,
          clientId: 'dev-b',
          updatedAt: `2026-11-26T00:00:0${extra}.000Z`
        })
      );
      remote.content = JSON.stringify(parsed);
    });

    await expect(syncNow(config(), { fetch: fetchImpl, retries: 0 })).rejects.toThrow(
      /持续变化|放弃本次写入/
    );

    expect(state.patchCount).toBe(0);
    expect(state.lastIfMatch).toBeNull();
    expect(state.content).not.toContain('本地新增');
    expect((await db.offers.get('a1'))?.title).toBe('本地新增');
    expect(await getLastSyncAt()).toBe('');
  });
});