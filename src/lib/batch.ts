/**
 * 账页批量操作的纯函数：只处理「选中集合」与「文案」两类无副作用逻辑。
 *
 * 目的：把批量条的出现条件、计数、全选作用域从 App.svelte 的渲染里抽出来，
 * 这样这些口径能被单测直接覆盖（见 tests/batch.test.ts），而不是只能靠人眼读组件。
 * 写状态、撤销、回滚仍走 store 的既有导出（batchClaim / batchSetStatus /
 * batchSetVerified / batchRemove / restoreOffers），本文件不碰数据库。
 */

/** 批量条是否出现：选中 ≥1 条才浮出。 */
export function batchBarVisible(selected: ReadonlySet<string>): boolean {
  return selected.size > 0;
}

/** 已选计数（批量条「已选 N 条」的数字）。 */
export function selectedCount(selected: ReadonlySet<string>): number {
  return selected.size;
}

/**
 * 「全选筛选结果(N 笔)」的作用域：**只取当前筛选结果的 id**。
 * 传入的必须已经是 applyFilter / 页面筛选后的集合，被筛掉的记录不会进来，
 * 也不含其它分册（分册由 filter 决定，applyFilter 已按分册过滤）。
 */
export function selectAllOf(filteredIds: readonly string[]): Set<string> {
  return new Set(filteredIds);
}

/** 当前筛选结果是否已全部选中（决定「全选 / 取消全选」文案）。 */
export function allOfSelected(
  filteredIds: readonly string[],
  selected: ReadonlySet<string>
): boolean {
  return filteredIds.length > 0 && filteredIds.every((id) => selected.has(id));
}

/** 「已选 N 笔」文案（本仓记账全站以「笔」计量）。 */
export function batchCountLabel(count: number): string {
  return `已选 ${count} 笔`;
}

/** 「全选筛选结果(N 笔) / 取消全选」文案。作用域比「当前」更准确：只覆盖当前筛选结果。 */
export function selectAllLabel(total: number, allSelected: boolean): string {
  return allSelected ? '取消全选' : `全选筛选结果(${total} 笔)`;
}

export type BatchAction = 'claimed' | 'unverified' | 'verified' | 'invalid' | 'tagged' | 'deleted';

/** 批量执行后的 toast 文案：带笔数，读屏与视觉都能确认「动了多少笔」。 */
export function batchDoneLabel(action: BatchAction, count: number): string {
  switch (action) {
    case 'claimed':
      return `已把 ${count} 笔标记为已领`;
    case 'unverified':
      return `已把 ${count} 笔标记为未核实`;
    case 'verified':
      return `已把 ${count} 笔标记为已核实`;
    case 'invalid':
      return `已把 ${count} 笔标记为失效`;
    case 'tagged':
      return `已给 ${count} 笔追加标签`;
    case 'deleted':
      return `已删除 ${count} 笔`;
  }
}
