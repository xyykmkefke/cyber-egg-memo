<script lang="ts">
  import { defaultFilter, type FilterState, type SavedView } from '../lib/filter';

  export let filter: FilterState;
  export let views: SavedView[];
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
    { id: 'review', name: '待复核', make: () => ({ ...defaultFilter(), review: 'due' }) },
    { id: 'none', name: '无期限', make: () => ({ ...defaultFilter(), deadline: 'none' }) }
  ];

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
  {#each presets as preset (preset.id)}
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

  <button class="chip add" on:click={onSave}>+ 保存当前视图</button>
  <button class="chip" on:click={onManage}>管理</button>
</div>
