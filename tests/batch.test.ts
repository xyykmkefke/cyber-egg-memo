import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { db } from '../src/lib/db';
import { batchClaim, load, offers, restoreOffers, saveOffer } from '../src/lib/store';
import {
  allOfSelected,
  batchBarVisible,
  batchCountLabel,
  selectAllLabel,
  selectAllOf,
  selectedCount
} from '../src/lib/batch';
import { applyFilter, defaultFilter, type FilterState } from '../src/lib/filter';
import { makeOffer } from './factory';

const TODAY = '2026-11-29';

beforeEach(async () => {
  await db.offers.clear();
  await db.views.clear();
  await db.ops.clear();
  await db.meta.clear();
});

describe('批量操作条（选中态）', () => {
  it('① 选中 2 条后批量条出现，计数显示 2', () => {
    let selected = new Set<string>();
    // 空选：不出现
    expect(batchBarVisible(selected)).toBe(false);
    expect(selectedCount(selected)).toBe(0);

    selected.add('o1');
    selected.add('o2');
    // 选中 ≥1 条：浮出，且计数与文案正确
    expect(batchBarVisible(selected)).toBe(true);
    expect(selectedCount(selected)).toBe(2);
    expect(batchCountLabel(selectedCount(selected))).toBe('已选 2 笔');
    // 尚未全选（当前筛选若含 3 条）
    expect(allOfSelected(['o1', 'o2', 'o3'], selected)).toBe(false);
    expect(selectAllLabel(3, false)).toBe('全选当前 3 笔');
  });

  it('② 批量标记已领后两条状态都变，撤销把整批回滚', async () => {
    await saveOffer(makeOffer({ id: 'a', title: 'A 额度' }));
    await saveOffer(makeOffer({ id: 'b', title: 'B 额度' }));
    await load();
    const before = new Map(get(offers).map((o) => [o.id, structuredClone(o)] as const));
    expect(before.get('a')!.status).toBe('unclaimed');
    expect(before.get('b')!.status).toBe('unclaimed');

    await batchClaim(['a', 'b']);
    await load();
    const after = get(offers);
    expect(after.find((o) => o.id === 'a')!.status).toBe('claimed');
    expect(after.find((o) => o.id === 'b')!.status).toBe('claimed');

    // 撤销：复用单条删除同一套 restoreOffers 快照回滚，整批还原
    await restoreOffers([before.get('a')!, before.get('b')!]);
    await load();
    const undone = get(offers);
    expect(undone.find((o) => o.id === 'a')!.status).toBe('unclaimed');
    expect(undone.find((o) => o.id === 'b')!.status).toBe('unclaimed');
  });

  it('③ 全选只覆盖当前筛选：被筛掉的记录不进入选择', async () => {
    await saveOffer(makeOffer({ id: 'open1', title: '可领 1' }));
    await saveOffer(makeOffer({ id: 'open2', title: '可领 2' }));
    await saveOffer(makeOffer({ id: 'claimed1', title: '已领 1', status: 'claimed' }));
    await load();

    const filter: FilterState = { ...defaultFilter(), claim: ['open'] };
    const filtered = applyFilter(get(offers), filter, TODAY);
    const filteredIds = filtered.map((o) => o.id);
    // 筛选本身只留下两条「可领」，已领那条被筛掉
    expect(filteredIds.sort()).toEqual(['open1', 'open2']);

    // 全选当前筛选结果
    const selected = selectAllOf(filteredIds);
    expect(selectedCount(selected)).toBe(2);
    expect(allOfSelected(filteredIds, selected)).toBe(true);
    expect(selected.has('open1')).toBe(true);
    expect(selected.has('open2')).toBe(true);
    // 被筛掉的记录绝不能混进选择
    expect(selected.has('claimed1')).toBe(false);
  });
});
