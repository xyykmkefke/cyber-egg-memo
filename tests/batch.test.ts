import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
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

// 批量条 DOM 结构与样式为编译产物，node 环境无 DOM：沿用本仓既有做法（tests/editor-context.test.ts），
// readFileSync 读源码做结构断言；运行时「无横向滚动」由 headless 实测覆盖（见 STATUS）。
const appSrc = readFileSync(new URL('../src/App.svelte', import.meta.url), 'utf8');
const appCss = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');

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
    expect(selectAllLabel(3, false)).toBe('全选筛选结果(3 笔)');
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

  it('④ 批量条重排：删除与全选常驻，5 个标记动作收进「更多…」菜单', () => {
    const barStart = appSrc.indexOf('class="batchbar"');
    const moreStart = appSrc.indexOf('class="batch-more"', barStart);
    const menuStart = appSrc.indexOf('class="batch-more-menu"', moreStart);
    // 菜单块：从 role="menu" 起，取到其后第一个 </div>（菜单自身闭合）
    const menuOpen = appSrc.indexOf('role="menu"', menuStart);
    const menuEnd = appSrc.indexOf('</div>', menuOpen);
    expect(barStart).toBeGreaterThan(-1);
    expect(moreStart).toBeGreaterThan(barStart);
    expect(menuStart).toBeGreaterThan(moreStart);

    // 常驻区（批量条起点 → 「更多…」按钮之前）：只有全选 + 计数，不再平铺标记类动作
    const alwaysVisible = appSrc.slice(barStart, moreStart);
    expect(alwaysVisible).toContain('batch-selectall'); // 全选常驻
    expect(alwaysVisible).not.toContain('>标记已领<'); // 标记类不再常驻
    // 「更多…」按钮实体存在
    expect(appSrc.slice(moreStart, menuStart)).toContain('batch-more-btn');

    // 删除与取消选择常驻（在「更多…」之后，删除与其它按钮分离）
    const tail = appSrc.slice(menuStart);
    expect(tail).toContain('batch-delete'); // 删除常驻
    expect(tail).toContain('>删除<');
    expect(tail).toContain('batch-clear'); // 取消选择（× 图标）常驻

    // 菜单内恰好含 4 个「标记…」动作 + 加标签（功能一个不少）
    const menu = appSrc.slice(menuStart, menuEnd);
    const actions = [
      '>标记已领<',
      '>标记未核实<',
      '>标记为已核实<',
      '>标记失效<',
      '>加标签<'
    ];
    const markCount = actions.slice(0, 4).filter((a) => menu.includes(a)).length;
    expect(markCount).toBe(4);
    for (const a of actions) expect(menu).toContain(a);

    // 「更多…」按钮的无障碍属性
    expect(appSrc).toMatch(/class="btn batch-more-btn"[\s\S]*?aria-haspopup="true"/);
    expect(appSrc).toMatch(/class="btn batch-more-btn"[\s\S]*?aria-expanded=\{batchMoreOpen\}/);
  });

  it('⑤ 批量条零横向滚动：.batchbar 改 overflow:visible，不再 overflow-x:auto / 滚动条', () => {
    const m = appCss.match(/(^|\n)\.batchbar\s*\{([^}]*)\}/);
    expect(m, '未找到 .batchbar 基础规则').toBeTruthy();
    const block = m![2];
    expect(block).toContain('overflow: visible');
    expect(block).toContain('flex-wrap: nowrap');
    expect(block).not.toContain('overflow-x: auto');
    expect(block).not.toContain('scrollbar-width');
    // 层级必须落在 toast(30) 之下：批量条 ≤29
    const z = block.match(/z-index:\s*(\d+)/);
    expect(z).toBeTruthy();
    expect(Number(z![1])).toBeLessThanOrEqual(29);
  });
});
