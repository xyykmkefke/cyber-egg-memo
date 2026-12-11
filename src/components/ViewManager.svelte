<script lang="ts">
  import type { SavedView } from '../lib/filter';

  export let views: SavedView[];
  export let defaultViewId = '';
  export let onRename: (id: string, name: string) => Promise<void>;
  export let onSetDefault: (id: string | null) => Promise<void>;
  export let onDelete: (id: string) => Promise<void>;

  async function rename(view: SavedView): Promise<void> {
    const name = window.prompt('视图名称', view.name);
    if (!name?.trim() || name.trim() === view.name) return;
    await onRename(view.id, name.trim());
  }
</script>

    <p class="hint">默认视图会在没有 URL 筛选时自动套用；删除视图可以在提示里撤销。</p>

    {#if views.length === 0}
      <p class="hint">还没有保存的视图。</p>
    {:else}
      <ul class="group-list">
        {#each views as view (view.id)}
          <li>
            <span class="plan-title">{view.name}</span>
            {#if view.id === defaultViewId}
              <span class="badge ok">默认</span>
            {/if}
            <span class="button-row">
              <button
                class="btn"
                on:click={() => void onSetDefault(view.id === defaultViewId ? null : view.id)}
              >{view.id === defaultViewId ? '取消默认' : '设为默认'}</button>
              <button class="btn" on:click={() => void rename(view)}>重命名</button>
              <button class="btn danger" on:click={() => void onDelete(view.id)}>删除</button>
            </span>
          </li>
        {/each}
      </ul>
    {/if}
