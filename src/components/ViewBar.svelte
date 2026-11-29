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
</script>

<div class="viewbar">
  {#each presets as preset (preset.id)}
    <button class="chip" class:on={isActive(preset)} on:click={() => onApply(preset.make())}>
      {preset.name}
    </button>
  {/each}

  {#if views.length > 0}
    <span class="view-divider" aria-hidden="true"></span>
    {#each views as view (view.id)}
      <span class="chip saved">
        <button class="chip-text" on:click={() => onApply(view.filter)}>{view.name}</button>
        <button class="chip-x" title="删除视图" on:click={() => onDelete(view.id)}>×</button>
      </span>
    {/each}
  {/if}

  <button class="chip add" on:click={onSave}>+ 保存当前视图</button>
  <button class="chip" on:click={onManage}>管理</button>
</div>
