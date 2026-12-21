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

  type Tab = 'settings' | 'sync' | 'data' | 'views' | 'help';

  const tabs: { id: Tab; label: string }[] = [
    { id: 'settings', label: '设置' },
    { id: 'sync', label: '同步' },
    { id: 'data', label: '导入 / 导出' },
    { id: 'views', label: '分册管理' },
    { id: 'help', label: '帮助' }
  ];

  let tab: Tab = initialTab;

  /** 三个大面板按需异步载入：抽屉默认只显示「设置」（很小），同步 / 导入导出 / 分册管理
   *  拆成独立 chunk，不进首屏主包。Service Worker 的 SHELL 由构建脚本按 dist/assets
   *  目录自动生成，chunk 会被一并预缓存，离线仍然可用。 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let loaded: Partial<Record<'sync' | 'data' | 'views', any>> = {};
  let loadError = '';

  async function ensurePanels(id: Tab): Promise<void> {
    if (id === 'settings' || id === 'help' || loaded[id]) return;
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
    {:else if tab === 'help'}
      <section class="help">
        <h3 class="help-h">快捷键</h3>
        <dl class="help-list">
          <dt><kbd>n</kbd></dt>
          <dd>记一笔（新建记录）</dd>
          <dt><kbd>/</kbd></dt>
          <dd>聚焦顶部搜索框</dd>
          <dt><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd></dt>
          <dd>打开本工具抽屉</dd>
          <dt><kbd>Esc</kbd></dt>
          <dd>搜索框有词先清空（保持焦点便于续输），无词则失焦；有浮层时只关最上层</dd>
          <dt><kbd>?</kbd></dt>
          <dd>打开本帮助（在输入框内输入问号不会触发）</dd>
        </dl>
        <h3 class="help-h">关键术语</h3>
        <dl class="help-list">
          <dt>领取状态</dt>
          <dd>未开始 / 可领 / 已截止 / 已领 / 自动到账 / 无需领取 / 已失效，来自领取窗口与领取方式。</dd>
          <dt>持有状态</dt>
          <dd>无 / 持有 / 部分用完 / 已用完 / 已过期，按额度、数量与有效期综合判断。</dd>
          <dt>待复核</dt>
          <dd>超过 30 天未核实（或从未核实）的记录会标「待复核」，失效记录不再提示。</dd>
          <dt>优先级</dt>
          <dd>普通 / 关注 / 重要，用于排序与筛选。</dd>
          <dt>分册</dt>
          <dd>保存下来的筛选视图，可在控件行一键切换、设为默认或删除。</dd>
        </dl>
      </section>
    {/if}
  </div>
</div>
