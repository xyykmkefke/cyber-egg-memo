<script lang="ts">
  import { defaultFilter, type FilterState, type SavedView } from '../lib/filter';

  export let filter: FilterState;
  export let views: SavedView[];
  /** 空账本（首跑 0 条）时收敛成三个主胶囊，并隐藏「保存当前视图 / 管理」两个管理项，
   *  减少首跑噪点。非空时（compact=false）行为与原来完全一致。 */
  export let compact = false;
  export let onApply: (filter: FilterState) => void;
  export let onSave: () => void;
  export let onDelete: (id: string) => void;
  export let onManage: () => void;

  const presets: { id: string; name: string; make: () => FilterState }[] = [
    { id: 'all', name: '全部', make: () => defaultFilter() },
    { id: 'open', name: '可领', make: () => ({ ...defaultFilter(), claim: ['open'] }) },
    { id: 'claimed', name: '已领', make: () => ({ ...defaultFilter(), claim: ['claimed'] }) },
    {
      id: 'next7',
      name: '7 天内截止',
      make: () => ({ ...defaultFilter(), deadline: 'next7' })
    },
    { id: 'overdue', name: '已过期', make: () => ({ ...defaultFilter(), deadline: 'overdue' }) },
    { id: 'review', name: '未核实', make: () => ({ ...defaultFilter(), review: 'due' }) },
    { id: 'none', name: '无期限', make: () => ({ ...defaultFilter(), deadline: 'none' }) }
  ];

  /** 空账本时只露「全部 / 可领 / 已领」三个主胶囊；其余时限/待复核预设仍保留定义，
   *  有记录后再全部出现。保存视图与管理入口分别可经「⋯」工具抽屉的分册管理到达。 */
  const compactIds = new Set(['all', 'open', 'claimed']);
  $: shownPresets = compact ? presets.filter((p) => compactIds.has(p.id)) : presets;

  function isActive(preset: { make: () => FilterState }): boolean {
    return JSON.stringify(preset.make()) === JSON.stringify(filter);
  }

  /** 保存的视图：条件与当前筛选完全一致时同样算「当前分册」。 */
  function isActiveView(view: SavedView): boolean {
    return JSON.stringify(view.filter) === JSON.stringify(filter);
  }

  /** ≤768 的轨道是横向滚动容器：Tab 进来的 chip 要自动滚入视野（block:'nearest' 不纵向跳页）。
   *  不写 roving tabindex——保存 / 管理是动作项不是选项，全部留在 Tab 序里。 */
  function onRailFocusIn(event: FocusEvent): void {
    const target = event.target;
    if (target instanceof HTMLElement && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
  }
</script>

<div class="viewbar" on:focusin={onRailFocusIn}>
  {#each shownPresets as preset (preset.id)}
    <button
      class="chip"
      class:on={isActive(preset)}
      aria-current={isActive(preset) ? 'true' : undefined}
      on:click={() => onApply(preset.make())}
    >
      {preset.name}
    </button>
  {/each}

  {#if views.length > 0}
    <span class="view-divider" aria-hidden="true"></span>
    {#each views as view (view.id)}
      <span class="chip saved">
        <button
          class="chip-text"
          aria-current={isActiveView(view) ? 'true' : undefined}
          on:click={() => onApply(view.filter)}
        >{view.name}</button>
        <button
          class="chip-x"
          title="删除视图"
          aria-label="删除视图：{view.name}"
          on:click={() => onDelete(view.id)}
        >×</button>
      </span>
    {/each}
  {/if}

  {#if !compact}
    <button class="chip add" on:click={onSave}>+ 保存当前视图</button>
    <button class="chip" on:click={onManage}>管理</button>
  {/if}
</div>
