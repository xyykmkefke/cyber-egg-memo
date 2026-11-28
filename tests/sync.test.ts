import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import {
  deviceFileName,
  parseOps,
  serializeOps,
  syncNow,
  type SyncConfig
} from '../src/lib/sync';
import { makeOffer } from './factory';
import type { OpLog } from '../src/lib/types';

interface FakeRepo {
  files: Map<string, string>;
  failNext?: number;
  dropAppend?: boolean;
}

function encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function decode(text: string): string {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** 模拟 GitHub Contents API：目录列表、读文件、写文件。 */
function makeFetch(repo: FakeRepo): typeof fetch {
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    const path = decodeURIComponent(
      url.pathname.replace(/^\/repos\/[^/]+\/[^/]+\/contents\//, '')
    );
    const method = (init?.method ?? 'GET').toUpperCase();

    if (repo.failNext && repo.failNext > 0) {
      repo.failNext--;
      return new Response(JSON.stringify({ message: 'boom' }), { status: 500 });
    }

    if (method === 'GET') {
      if (path === 'oplog') {
        const items = [...repo.files.keys()]
          .filter((file) => file.startsWith('oplog/'))
          .map((file) => ({ type: 'file', name: file.slice('oplog/'.length), path: file }));
        if (items.length === 0) {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        return new Response(JSON.stringify(items), { status: 200 });
      }
      const content = repo.files.get(path);
      if (content === undefined) {
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      }
      return new Response(JSON.stringify({ sha: `sha-${path}`, content: encode(content) }), {
        status: 200
      });
    }

    if (method === 'PUT') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { content?: string };
      const text = body.content ? decode(body.content) : '';
      if (repo.dropAppend && repo.files.has(path)) {
        // 模拟远端没有真正追加：保留旧内容
      } else {
        repo.files.set(path, text);
      }
      return new Response(JSON.stringify({ content: { sha: `sha-${path}` } }), { status: 200 });
    }

    return new Response('{}', { status: 405 });
  };
  return impl as typeof fetch;
}

function op(patch: unknown, overrides: Partial<OpLog> = {}): OpLog {
  return {
    opId: 'op-1',
    clientId: 'dev-a',
    ts: '2026-11-29T00:00:00.000Z',
    type: 'create',
    entity: 'offer',
    recordId: 'o1',
    patch,
    ...overrides
  };
}

const CONFIG: SyncConfig = {
  owner: 'owner',
  repo: 'repo',
  branch: 'main',
  token: 'token',
  deviceId: 'dev-a'
};

beforeEach(async () => {
  await db.offers.clear();
  await db.ops.clear();
  await db.views.clear();
  await db.meta.clear();
});

describe('oplog 序列化', () => {
  it('跳过损坏行，保留合法操作', () => {
    const text = `${serializeOps([op(makeOffer())])}\nnot-json\n{"opId":"x"}`;
    const ops = parseOps(text);
    expect(ops).toHaveLength(1);
    expect(ops[0].opId).toBe('op-1');
  });

  it('设备名过滤非法字符', () => {
    expect(deviceFileName('Abc/123 xyz')).toBe('abc123xyz');
    expect(deviceFileName('***')).toBe('device');
  });
});

describe('push', () => {
  it('追加本机 oplog 并标记已同步', async () => {
    const repo: FakeRepo = { files: new Map() };
    const fake = makeFetch(repo);
    await db.ops.put(
      op(makeOffer({ id: 'o1', clientId: 'dev-a', updatedAt: '2026-11-29T00:00:00.000Z' }))
    );

    const report = await syncNow(CONFIG, { fetch: fake, retries: 0 });
    expect(report.pushed).toBe(1);
    expect(repo.files.get('oplog/dev-a.jsonl')).toContain('op-1');
    expect((await db.ops.get('op-1'))?.synced).toBe(true);

    const second = await syncNow(CONFIG, { fetch: fake, retries: 0 });
    expect(second.pushed).toBe(0);
  });

  it('回读校验失败时保留待推送状态', async () => {
    const repo: FakeRepo = {
      files: new Map([['oplog/dev-a.jsonl', `${JSON.stringify(op(makeOffer({ id: 'old' }), { opId: 'old-1', recordId: 'old' }))}\n`]]),
      dropAppend: true
    };
    const fake = makeFetch(repo);
    await db.ops.put(
      op(makeOffer({ id: 'o1', clientId: 'dev-a', updatedAt: '2026-11-29T01:00:00.000Z' }), {
        opId: 'new-1'
      })
    );

    await expect(syncNow(CONFIG, { fetch: fake, retries: 0 })).rejects.toThrow('回读校验失败');
    expect((await db.ops.get('new-1'))?.synced).toBeFalsy();
  });

  it('5xx 会重试', async () => {
    const repo: FakeRepo = { files: new Map(), failNext: 1 };
    const fake = makeFetch(repo);
    await db.ops.put(op(makeOffer({ id: 'o1', clientId: 'dev-a' })));

    const report = await syncNow(CONFIG, {
      fetch: fake,
      retries: 2,
      sleep: async () => undefined
    });
    expect(report.pushed).toBe(1);
  });
});

describe('pull 与冲突合并', () => {
  it('远端较新覆盖本地，远端较旧不覆盖', async () => {
    const repo: FakeRepo = { files: new Map() };
    await db.offers.put(
      makeOffer({ id: 'o1', title: '本地', clientId: 'dev-a', updatedAt: '2026-11-29T00:00:00.000Z' })
    );
    await db.offers.put(
      makeOffer({ id: 'o2', title: '本地新', clientId: 'dev-a', updatedAt: '2026-11-29T05:00:00.000Z' })
    );

    const remoteNewer = op(
      makeOffer({ id: 'o1', title: '远端新', clientId: 'dev-b', updatedAt: '2026-11-30T00:00:00.000Z' }),
      { opId: 'r1', clientId: 'dev-b' }
    );
    const remoteOlder = op(
      makeOffer({ id: 'o2', title: '远端旧', clientId: 'dev-b', updatedAt: '2026-11-28T00:00:00.000Z' }),
      { opId: 'r2', clientId: 'dev-b', recordId: 'o2' }
    );
    repo.files.set('oplog/dev-b.jsonl', `${serializeOps([remoteNewer, remoteOlder])}\n`);

    const report = await syncNow(CONFIG, { fetch: makeFetch(repo), retries: 0 });
    expect(report.pulled).toBe(2);
    expect(report.applied).toBe(1);
    expect((await db.offers.get('o1'))?.title).toBe('远端新');
    expect((await db.offers.get('o2'))?.title).toBe('本地新');
  });

  it('同一更新时间按 clientId 决胜', async () => {
    const repo: FakeRepo = { files: new Map() };
    const updatedAt = '2026-11-29T00:00:00.000Z';
    await db.offers.put(makeOffer({ id: 'o1', title: '本地', clientId: 'aaa', updatedAt }));
    repo.files.set(
      'oplog/dev-b.jsonl',
      `${serializeOps([
        op(makeOffer({ id: 'o1', title: '远端', clientId: 'bbb', updatedAt }), {
          opId: 'r1',
          clientId: 'bbb'
        })
      ])}\n`
    );

    const report = await syncNow(CONFIG, { fetch: makeFetch(repo), retries: 0 });
    expect(report.applied).toBe(1);
    expect((await db.offers.get('o1'))?.title).toBe('远端');
  });

  it('忽略自己设备的历史文件，避免重复应用', async () => {
    const repo: FakeRepo = { files: new Map() };
    await db.offers.put(
      makeOffer({ id: 'o1', title: '当前', clientId: 'dev-a', updatedAt: '2026-11-29T00:00:00.000Z' })
    );
    repo.files.set(
      'oplog/dev-a.jsonl',
      `${serializeOps([
        op(makeOffer({ id: 'o1', title: '旧的我', clientId: 'dev-a', updatedAt: '2026-11-01T00:00:00.000Z' }))
      ])}\n`
    );

    const report = await syncNow(CONFIG, { fetch: makeFetch(repo), retries: 0 });
    expect(report.pulled).toBe(0);
    expect((await db.offers.get('o1'))?.title).toBe('当前');
  });
});
