<script lang="ts">
  import SettingsPanel from './SettingsPanel.svelte';
  import { focusTrap } from '../lib/modal';
  import type { SavedView } from '../lib/filter';
  import type { Offer } from '../lib/types';

  export let syncEnabled = false;
  export let initialTab: Tab = 'settings';
  export let items: Offer[] = [];
  export let filteredItems: Offer[] = [];
  export let views: SavedView[] = [];
  export let today: string;
  export let defaultViewId = '';
  export let onClose: () => void;
  export let onNotify: (
    message: string,
    undo?: { label: string; run: () => Promise<void> }
  ) => void = () => {};
  export let onCleared: () => void = () => {};
  export let onRenameView: (id: string, name: string) => Promise<void> = async () => {};
  export let onSetDefaultView: (id: string | null) => Promise<void> = async () => {};
  export let onDeleteView: (id: string) => Promise<void> = async () => {};

  type Tab = 'settings' | 'sync' | 'data' | 'views';

  const tabs: { id: Tab; label: string }[] = [
    { id: 'settings', label: '设置' },
    { id: 'sync', label: '同步' },
    { id: 'data', label: '导入 / 导出' },
    { id: 'views', label: '分册管理' }
  ];

  let tab: Tab = initialTab;

  /** 三个大面板按需异步载入：抽屉默认只显示「设置」（很小），同步 / 导入导出 / 分册管理
   *  拆成独立 chunk，不进首屏主包。Service Worker 的 SHELL 由构建脚本按 dist/assets
   *  目录自动生成，chunk 会被一并预缓存，离线仍然可用。 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let loaded: Partial<Record<'sync' | 'data' | 'views', any>> = {};
  let loadError = '';

  async function ensurePanels(id: Tab): Promise<void> {
    if (id === 'settings' || loaded[id]) return;
    try {
      if (id === 'sync') loaded = { ...loaded, sync: (await import('./SyncPanel.svelte')).default };
      else if (id === 'data') {
        loaded = { ...loaded, data: (await import('./DataPanel.svelte')).default };
      } else loaded = { ...loaded, views: (await import('./ViewManager.svelte')).default };
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
    }
  }

  $: void ensurePanels(tab);
</script>

<div class="modal-backdrop" role="presentation" on:click|self={onClose}>
  <div
    class="modal tools"
    role="dialog"
    aria-modal="true"
    aria-label="工具抽屉"
    tabindex="-1"
    use:focusTrap={{ onEscape: onClose }}
  >
    <div class="modal-header">
      <h2>工具</h2>
      <button class="btn ghost" on:click={onClose}>关闭</button>
    </div>

    <!-- 四个分节是「切内容」的按钮组，不是一个 tablist（没有对应的 tabpanel/方向键导航）：
         按 WAI-ARIA「宁可不声明，也不要声明了不兑现」，去掉 role=tablist / role=tab，
         回归普通按钮 + aria-current（与 ViewBar 的当前分册同一套语义）。 -->
    <div class="drawer-tabs">
      {#each tabs as item (item.id)}
        <button
          aria-current={tab === item.id ? 'true' : undefined}
          data-autofocus={tab === item.id ? '' : undefined}
          class:on={tab === item.id}
          on:click={() => (tab = item.id)}
        >{item.label}</button>
      {/each}
    </div>

    {#if loadError}
      <p class="error" role="alert">{loadError}</p>
    {/if}

    {#if tab === 'settings'}
      <SettingsPanel />
    {:else if tab === 'sync' && syncEnabled}
      {#if loaded.sync}
        <svelte:component this={loaded.sync} />
      {:else}
        <p class="hint">正在载入…</p>
      {/if}
    {:else if tab === 'sync'}
      <p class="hint">本构建（Pages 本地版）已关闭跨设备同步。</p>
    {:else if tab === 'data'}
      {#if loaded.data}
        <svelte:component
          this={loaded.data}
          {items}
          {filteredItems}
          {views}
          {today}
          {onClose}
          onDone={onNotify}
          {onCleared}
        />
      {:else}
        <p class="hint">正在载入…</p>
      {/if}
    {:else if tab === 'views'}
      {#if loaded.views}
        <svelte:component
          this={loaded.views}
          {views}
          {defaultViewId}
          onRename={onRenameView}
          onSetDefault={onSetDefaultView}
          onDelete={onDeleteView}
        />
      {:else}
        <p class="hint">正在载入…</p>
      {/if}
    {/if}
  </div>
</div>
