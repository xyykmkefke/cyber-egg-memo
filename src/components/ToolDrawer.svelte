<script lang="ts">
  import SettingsPanel from './SettingsPanel.svelte';
  import SyncPanel from './SyncPanel.svelte';
  import DataPanel from './DataPanel.svelte';
  import ViewManager from './ViewManager.svelte';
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

    <div class="drawer-tabs" role="tablist">
      {#each tabs as item (item.id)}
        <button
          role="tab"
          aria-selected={tab === item.id}
          class:on={tab === item.id}
          on:click={() => (tab = item.id)}
        >{item.label}</button>
      {/each}
    </div>

    {#if tab === 'settings'}
      <SettingsPanel />
    {:else if tab === 'sync' && syncEnabled}
      <SyncPanel />
    {:else if tab === 'sync'}
      <p class="hint">本构建（Pages 本地版）已关闭跨设备同步。</p>
    {:else if tab === 'data'}
      <DataPanel {items} {filteredItems} {views} {today} onClose={onClose} onDone={onNotify} onCleared={onCleared} />
    {:else if tab === 'views'}
      <ViewManager
        {views}
        {defaultViewId}
        onRename={onRenameView}
        onSetDefault={onSetDefaultView}
        onDelete={onDeleteView}
      />
    {/if}
  </div>
</div>
