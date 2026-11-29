import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { saveOffer } from '../src/lib/store';
import {
  deleteTemplate,
  freshOfferFrom,
  listTemplates,
  saveTemplate
} from '../src/lib/templates';
import { makeOffer } from './factory';

beforeEach(async () => {
  await db.offers.clear();
  await db.ops.clear();
  await db.meta.clear();
});

describe('记录复制', () => {
  it('清空身份、领取与核实信息，保留可复用字段', () => {
    const source = makeOffer({
      id: 'o1',
      status: 'claimed',
      claimedAt: '2026-11-20',
      verifiedAt: '2026-11-21',
      tags: ['学生', '限时'],
      notes: '记得用',
      acquisition: {
        mode: 'manual',
        cadence: 'monthly',
        lastClaimedPeriod: '2026-11',
        code: 'SECRET'
      },
      quantity: { total: 5, used: 2 },
      grants: [{ unit: 'usd', amount: 200, scope: 'total', remaining: 120 }]
    });

    const copy = freshOfferFrom(source, '（副本）');

    expect(copy.id).toBe('');
    expect(copy.title).toBe('学生 $200 额度（副本）');
    expect(copy.status).toBe('unclaimed');
    expect(copy.claimedAt).toBeUndefined();
    expect(copy.verifiedAt).toBeUndefined();
    expect(copy.createdAt).toBe('');
    expect(copy.rev).toBe(0);
    expect(copy.acquisition.lastClaimedPeriod).toBeUndefined();
    expect(copy.acquisition.code).toBeUndefined();
    expect(copy.quantity).toEqual({ total: 5, used: 0 });
    expect(copy.grants[0].remaining).toBeUndefined();
    expect(copy.tags).toEqual(['学生', '限时']);
    expect(copy.notes).toBe('记得用');
  });

  it('保存副本时生成新 id、新创建时间，rev 从 1 开始', async () => {
    const source = makeOffer({
      id: 'o1',
      status: 'claimed',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
      rev: 3
    });

    const created = await saveOffer(freshOfferFrom(source, '（副本）'));

    expect(created.id).not.toBe('o1');
    expect(created.rev).toBe(1);
    expect(created.createdAt).not.toBe(source.createdAt);
    expect(created.status).toBe('unclaimed');
    expect((await db.offers.toArray()).map((offer) => offer.id)).toContain(created.id);
  });
});

describe('记录模板', () => {
  it('保存后按最近使用排序，重名模板替换旧版本', async () => {
    await saveTemplate('月度额度', makeOffer({ title: '一月' }));
    const second = await saveTemplate('学生包', makeOffer({ title: '学生' }));
    expect((await listTemplates()).map((item) => item.name)).toEqual(['学生包', '月度额度']);

    const replaced = await saveTemplate('月度额度', makeOffer({ title: '二月' }));
    const rows = await listTemplates();
    expect(rows).toHaveLength(2);
    expect(rows[0].name).toBe('月度额度');
    expect(rows[0].offer.title).toBe('二月');
    expect(rows[0].id).toBe(replaced.id);
    expect(rows[1].id).toBe(second.id);
  });

  it('删除模板，损坏的存储值按空列表处理', async () => {
    const kept = await saveTemplate('保留', makeOffer());
    const removed = await saveTemplate('删除', makeOffer());
    await deleteTemplate(removed.id);

    expect((await listTemplates()).map((item) => item.id)).toEqual([kept.id]);

    await db.meta.put({ key: 'offerTemplates', value: 'broken' });
    expect(await listTemplates()).toEqual([]);
  });

  it('最多保留 20 个模板', async () => {
    for (let index = 0; index < 21; index++) {
      await saveTemplate(`模板 ${index}`, makeOffer({ title: `标题 ${index}` }));
    }
    const rows = await listTemplates();
    expect(rows).toHaveLength(20);
    expect(rows[0].name).toBe('模板 20');
    expect(rows.some((item) => item.name === '模板 0')).toBe(false);
  });
});
