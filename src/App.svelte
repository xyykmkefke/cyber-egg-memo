<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import EggRow from './components/EggRow.svelte';
  import EggEditor from './components/EggEditor.svelte';
  import ViewBar from './components/ViewBar.svelte';
  import DataPanel from './components/DataPanel.svelte';
  import PasteImport from './components/PasteImport.svelte';
  import SyncPanel from './components/SyncPanel.svelte';
  import InsightsPanel from './components/InsightsPanel.svelte';
  import SettingsPanel from './components/SettingsPanel.svelte';
  import CommandPalette from './components/CommandPalette.svelte';
  import ViewManager from './components/ViewManager.svelte';
  import {
    batchAddTags,
    batchClaim,
    batchRemove,
    batchSetStatus,
    batchSetVerified,
    deleteView,
    getBackupStatus,
    getDefaultViewId,
    load,
    loadViews,
    makeEmpty,
    markClaimed,
    offers,
    removeOffer,
    renameView,
    restoreOffers,
    restoreView,
    saveOffer,
    saveView,
    savedViews,
    setDefaultView
  } from './lib/store';
  import { initSync, refreshPending, syncStatus } from './lib/sync';
  import { ensurePersistentStorage, maybeAutoSnapshot } from './lib/snapshots';
  import { runMigrations } from './lib/migrations';
  import { appError, clearError, reportError } from './lib/errors';
  import { onExternalChange } from './lib/crosstab';
  import {
    applyFilter,
    defaultFilter,
    facetCount,
    type DeadlineFilter,
    type FilterState,
    type SortMode
  } from './lib/filter';
  import { msUntilNextDay, todayISO } from './lib/dates';
  import {
    ACCESS_CHANNELS,
    ASSET_TYPES,
    CLAIM_LABELS,
    HOLDING_LABELS,
    label
  } from './lib/labels';
  import { CLAIM_STATES, HOLDING_STATES } from './lib/status';
  import { decodeFilterHash, encodeFilterHash } from './lib/urlstate';
  import { freshOfferFrom } from './lib/templates';
  import type { Offer } from './lib/types';

  /** 首屏与筛选后分批渲染，避免上千条记录一次性重建 DOM。 */
  const PAGE_SIZE = 60;

  let filter: FilterState = defaultFilter();
  let editing: Offer | null = null;
  let showEditor = false;
  let showData = false;
  let showPaste = false;
  let showSync = false;
  let showInsights = false;
  let showSettings = false;
  let showCommand = false;
  let showViewManager = false;
  let defaultViewId = '';
  let modalOpen = false;
  let updateReady = false;
  let lastAutoSyncAt = 0;
  let searchInput: HTMLInputElement | null = null;
  let today = todayISO();
  let ready = false;
  let selected = new Set<string>();
  let toast = '';
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let undoAction: { label: string; run: () => Promise<void> } | null = null;
  let renderCount = PAGE_SIZE;

  /** Pages 本地版构建通过 VITE_SYNC=off 关闭跨设备同步入口。 */
  const SYNC_ENABLED = import.meta.env.VITE_SYNC !== 'off';
  const hadController =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    !!navigator.serviceWorker.controller;

  /** 除命令面板外的浮层开关；`inert` 隔离与快捷键拦截共用这一份清单。
   *  注意用响应式数组而不是函数调用，否则 Svelte 追不到 showEditor 等依赖。 */
  let panels: boolean[] = [];
  $: panels = [showEditor, showData, showPaste, showSync, showInsights, showSettings, showViewManager];
  const anyPanelOpen = (): boolean => panels.some(Boolean);

  $: modalOpen = showCommand || panels.some(Boolean);

  $: if (typeof document !== 'undefined') {
    document.body.classList.toggle('modal-open', modalOpen);
  }

  /** 回到前台、恢复联网、清空数据后触发的自动同步；默认 60 秒内不重复。 */
  function autoSync(force = false): void {
    if (!SYNC_ENABLED) return;
    const now = Date.now();
    if (!force && now - lastAutoSyncAt < 60_000) return;
    lastAutoSyncAt = now;
    void initSync();
  }

  function onControllerChange(): void {
    if (hadController) updateReady = true;
  }

  function applyUpdate(): void {
    updateReady = false;
    location.reload();
  }

  const deadlineOptions: { value: DeadlineFilter; text: string }[] = [
    { value: 'any', text: '任何时限' },
    { value: 'overdue', text: '已过期' },
    { value: 'today', text: '今天截止' },
    { value: 'next7', text: '7 天内' },
    { value: 'next30', text: '30 天内' },
    { value: 'none', text: '无期限' }
  ];
  const sortOptions: { value: SortMode; text: string }[] = [
    { value: 'smart', text: '智能排序' },
    { value: 'urgency', text: '按紧急度' },
    { value: 'updated', text: '最近更新' },
    { value: 'priority', text: '优先级' },
    { value: 'provider', text: '按平台' }
  ];

  onMount(() => {
    const updateToday = () => (today = todayISO());
    updateToday();

    // 页面长期开着（例如桌面端过夜）时也要跨零点刷新「今天」，否则到期/可领状态停在昨天。
    let dayTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleDayTick = () => {
      if (dayTimer) clearTimeout(dayTimer);
      dayTimer = setTimeout(
        () => {
          updateToday();
          scheduleDayTick();
        },
        Math.max(1000, msUntilNextDay())
      );
    };
    scheduleDayTick();

    const fromHash = decodeFilterHash(location.hash);
    if (fromHash) {
      filter = fromHash;
    } else if (/[#&]f=/.test(location.hash)) {
      notify('链接中的筛选条件无法识别，已回退默认视图');
    }

    void (async () => {
      try {
        await runMigrations();
        await load();
        await loadViews();
        defaultViewId = await getDefaultViewId();
        if (!fromHash && defaultViewId) {
          const view = get(savedViews).find((item) => item.id === defaultViewId);
          if (view) filter = view.filter;
        }
        void maybeAutoSnapshot();
        const backup = await getBackupStatus();
        if (backup.pending >= 10) {
          notify(`有 ${backup.pending} 次改动还没导出备份，建议打开「导入/导出」备份一次`);
        }
      } catch (error) {
        reportError(error);
      }
    })();
    if (SYNC_ENABLED) void initSync();
    void ensurePersistentStorage();

    const onRejection = (event: PromiseRejectionEvent) => reportError(event.reason);
    const onError = (event: ErrorEvent) => reportError(event.error ?? event.message);
    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('error', onError);

    const offTab = onExternalChange(() => {
      void load();
      void loadViews();
    });

    const isTyping = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      return (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      );
    };

    const onKeydown = (event: KeyboardEvent) => {
      const commandKey = event.metaKey || event.ctrlKey;
      if (commandKey && event.key.toLowerCase() === 'k') {
        if (!showCommand && anyPanelOpen()) return;
        event.preventDefault();
        showCommand = !showCommand;
        return;
      }
      if (event.key === 'Escape') {
        if (showCommand) {
          showCommand = false;
          return;
        }
        if (selected.size > 0) selected = new Set();
        return;
      }
      if (commandKey || event.altKey) return;
      if (modalOpen) return;
      if (isTyping(event.target)) return;

      if (event.key === 'n') {
        event.preventDefault();
        openNew();
      } else if (event.key === '/') {
        event.preventDefault();
        searchInput?.focus();
      }
    };

    window.addEventListener('keydown', onKeydown);

    const onOnline = () => autoSync(true);
    window.addEventListener('online', onOnline);

    const onVisibility = () => {
      updateToday();
      if (document.visibilityState === 'visible') autoSync();
    };
    document.addEventListener('visibilitychange', onVisibility);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    }

    ready = true;

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('error', onError);
      window.removeEventListener('keydown', onKeydown);
      window.removeEventListener('online', onOnline);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
      offTab();
      if (toastTimer) clearTimeout(toastTimer);
      if (dayTimer) clearTimeout(dayTimer);
    };
  });

  $: filtered = applyFilter($offers, filter, today);
  $: visibleOffers = filtered.slice(0, renderCount);
  $: providers = Array.from(new Set($offers.map((o) => o.provider).filter(Boolean))).sort();
  $: activeFilters =
    filter.claim.length +
    filter.holding.length +
    filter.assetType.length +
    filter.access.length +
    filter.eligibility.length +
    filter.provider.length +
    filter.mode.length +
    filter.unit.length +
    filter.tags.length +
    filter.priority.length +
    Number(filter.deadline !== 'any') +
    Number(filter.review === 'due');

  $: if (ready) {
    const hash = encodeFilterHash(filter);
    const target = hash ? `#${hash}` : '';
    if (location.hash !== target) {
      history.replaceState(null, '', target || `${location.pathname}${location.search}`);
    }
  }

  const uiState = { filterSignature: '' };
  $: {
    const signature = JSON.stringify(filter);
    if (uiState.filterSignature !== signature) {
      uiState.filterSignature = signature;
      renderCount = PAGE_SIZE;
      if (selected.size > 0) selected = new Set();
    }
  }

  function notify(
    message: string,
    undo?: { label: string; run: () => Promise<void> }
  ): void {
    toast = message;
    undoAction = undo ?? null;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(
      () => {
        toast = '';
        undoAction = null;
      },
      undo ? 8000 : 3200
    );
    if (SYNC_ENABLED) void refreshPending();
  }

  async function runUndo(): Promise<void> {
    const action = undoAction;
    undoAction = null;
    toast = '';
    if (toastTimer) clearTimeout(toastTimer);
    if (!action) return;
    try {
      await action.run();
      notify('已撤销');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  function toggle(
    key: 'claim' | 'holding' | 'assetType' | 'access',
    value: string
  ): void {
    const current = filter[key] as unknown as string[];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    filter = { ...filter, [key]: next } as FilterState;
  }

  function toggleSelect(offer: Offer): void {
    const next = new Set(selected);
    if (next.has(offer.id)) next.delete(offer.id);
    else next.add(offer.id);
    selected = next;
  }

  function loadMore(): void {
    renderCount = Math.min(renderCount + PAGE_SIZE, filtered.length);
  }

  /** 列表底部哨兵进入视野时继续分批渲染。 */
  function autoLoadMore(node: HTMLElement) {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  function openNew(): void {
    editing = makeEmpty();
    showEditor = true;
  }

  function openEdit(offer: Offer): void {
    editing = offer;
    showEditor = true;
  }

  function filterProvider(provider: string): void {
    filter = { ...defaultFilter(), provider: [provider] };
  }

  function editFromInsights(offer: Offer): void {
    showInsights = false;
    openEdit(offer);
  }

  function closeEditor(): void {
    showEditor = false;
    editing = null;
  }

  async function claim(offer: Offer): Promise<void> {
    const snapshot = structuredClone(offer);
    await markClaimed(offer);
    notify('已标记为已领', {
      label: '撤销',
      run: async () => {
        await restoreOffers([snapshot]);
      }
    });
  }

  async function remove(offer: Offer): Promise<void> {
    if (!window.confirm(`删除「${offer.title}」？`)) return;
    const snapshot = structuredClone(offer);
    await removeOffer(offer.id);
    notify('已删除', {
      label: '撤销',
      run: async () => {
        await restoreOffers([snapshot]);
      }
    });
  }

  async function duplicate(offer: Offer): Promise<void> {
    const copy = await saveOffer(freshOfferFrom(offer, '（副本）'));
    notify(`已复制「${copy.title}」`, {
      label: '撤销',
      run: async () => {
        await removeOffer(copy.id);
      }
    });
  }

  function selectedSnapshots(): Offer[] {
    return $offers
      .filter((offer) => selected.has(offer.id))
      .map((offer) => structuredClone(offer));
  }

  async function batchClaimSelected(): Promise<void> {
    const snapshots = selectedSnapshots();
    await batchClaim([...selected]);
    selected = new Set();
    notify('已标记为已领', {
      label: '撤销',
      run: async () => {
        await restoreOffers(snapshots);
      }
    });
  }

  async function batchInvalid(): Promise<void> {
    const snapshots = selectedSnapshots();
    await batchSetStatus([...selected], 'invalid');
    selected = new Set();
    notify('已标记为失效', {
      label: '撤销',
      run: async () => {
        await restoreOffers(snapshots);
      }
    });
  }

  async function batchTag(): Promise<void> {
    const input = window.prompt('追加标签（逗号分隔）');
    if (!input?.trim()) return;
    const snapshots = selectedSnapshots();
    await batchAddTags([...selected], input.split(/[,，]/));
    selected = new Set();
    notify('标签已追加', {
      label: '撤销',
      run: async () => {
        await restoreOffers(snapshots);
      }
    });
  }

  async function batchVerify(): Promise<void> {
    const snapshots = selectedSnapshots();
    await batchSetVerified([...selected], today);
    selected = new Set();
    notify('已标记为已核实', {
      label: '撤销',
      run: async () => {
        await restoreOffers(snapshots);
      }
    });
  }

  async function batchDelete(): Promise<void> {
    if (!window.confirm(`删除选中的 ${selected.size} 条记录？`)) return;
    const snapshots = selectedSnapshots();
    await batchRemove([...selected]);
    selected = new Set();
    notify('已删除', {
      label: '撤销',
      run: async () => {
        await restoreOffers(snapshots);
      }
    });
  }

  async function handleSaveView(): Promise<void> {
    const name = window.prompt('视图名称', '我的视图');
    if (!name?.trim()) return;
    await saveView(name, filter);
    notify('视图已保存');
  }

  async function handleDeleteView(id: string): Promise<void> {
    if (!window.confirm('删除这个视图？')) return;
    const view = get(savedViews).find((item) => item.id === id);
    const wasDefault = defaultViewId === id;
    await deleteView(id);
    if (wasDefault) {
      defaultViewId = '';
      await setDefaultView(null);
    }
    notify(
      '视图已删除',
      view
        ? {
            label: '撤销',
            run: async () => {
              await restoreView(view);
              if (wasDefault) {
                await setDefaultView(id);
                defaultViewId = id;
              }
            }
          }
        : undefined
    );
  }

  async function handleRenameView(id: string, name: string): Promise<void> {
    try {
      await renameView(id, name);
      notify('视图已重命名');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  async function handleSetDefaultView(id: string | null): Promise<void> {
    try {
      await setDefaultView(id);
      defaultViewId = id ?? '';
      notify(id ? '已设为默认视图' : '已取消默认视图');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  function handleCleared(): void {
    if (defaultViewId) {
      defaultViewId = '';
      void setDefaultView(null);
    }
    autoSync(true);
  }

  function runCommand(id: string): void {
    if (id === 'new') openNew();
    else if (id === 'search') searchInput?.focus();
    else if (id === 'paste') showPaste = true;
    else if (id === 'data') showData = true;
    else if (id === 'sync') showSync = true;
    else if (id === 'insights') showInsights = true;
    else if (id === 'settings') showSettings = true;
    else if (id === 'clear') filter = defaultFilter();
  }
</script>

<div class="app" inert={modalOpen} aria-hidden={modalOpen ? 'true' : undefined}>
  {#if $appError}
    <div class="error-banner" role="alert">
      <span>{$appError}</span>
      <button class="btn ghost" on:click={clearError}>关闭</button>
    </div>
  {/if}

  <header class="app-header">
    <div class="app-title">
      <h1>赛博鸡蛋备忘录</h1>
      <span class="count">{$offers.length} 条 · 当前 {filtered.length} 条</span>
    </div>
    <div class="header-actions">
      {#if activeFilters > 0}
        <button class="btn ghost" on:click={() => (filter = defaultFilter())}>清空筛选</button>
      {/if}
      <button class="btn" on:click={() => (showInsights = true)}>统计</button>
      <button class="btn" on:click={() => (showSettings = true)}>设置</button>
      {#if SYNC_ENABLED}
        <button class="btn" on:click={() => (showSync = true)}>
          同步
          {#if $syncStatus.phase === 'syncing'}
            <span class="sync-dot syncing" aria-hidden="true"></span>
          {:else if $syncStatus.phase === 'error'}
            <span class="sync-dot error" title={$syncStatus.message} aria-label="同步失败"></span>
          {:else if $syncStatus.phase === 'ok'}
            <span class="sync-dot ok" aria-label="同步正常"></span>
          {/if}
          {#if $syncStatus.pending > 0}
            <span class="pending-dot">{$syncStatus.pending}</span>
          {/if}
        </button>
      {/if}
      <button class="btn" on:click={() => (showPaste = true)}>批量粘贴</button>
      <button class="btn" on:click={() => (showData = true)}>导入/导出</button>
      <button class="btn primary" on:click={openNew}>新增</button>
    </div>
  </header>

  <ViewBar
    {filter}
    views={$savedViews}
    onApply={(next) => (filter = next)}
    onSave={() => void handleSaveView()}
    onDelete={(id) => void handleDeleteView(id)}
    onManage={() => (showViewManager = true)}
  />

  <div class="toolbar">
    <input
      bind:this={searchInput}
      type="search"
      placeholder="本地搜索：平台 / 标题 / 标签 / 备注 / 链接 / 要求"
      value={filter.q}
      on:input={(e) => (filter = { ...filter, q: (e.currentTarget as HTMLInputElement).value })}
    />
    <select
      value={filter.provider[0] ?? ''}
      on:change={(e) => {
        const value = (e.currentTarget as HTMLSelectElement).value;
        filter = { ...filter, provider: value ? [value] : [] };
      }}
    >
      <option value="">全部平台</option>
      {#each providers as p}
        <option value={p}>{p}</option>
      {/each}
    </select>
    <select
      value={filter.deadline}
      on:change={(e) =>
        (filter = {
          ...filter,
          deadline: (e.currentTarget as HTMLSelectElement).value as DeadlineFilter
        })}
    >
      {#each deadlineOptions as option}
        <option value={option.value}>{option.text}</option>
      {/each}
    </select>
    <select
      value={filter.sort}
      on:change={(e) =>
        (filter = { ...filter, sort: (e.currentTarget as HTMLSelectElement).value as SortMode })}
    >
      {#each sortOptions as option}
        <option value={option.value}>{option.text}</option>
      {/each}
    </select>
  </div>

  <div class="filter-block">
    <div class="filter-row">
      <span class="row-label">领取</span>
      {#each CLAIM_STATES as value}
        <button class="chip" class:on={filter.claim.includes(value)} on:click={() => toggle('claim', value)}>
          {CLAIM_LABELS[value]}
          <span class="n">{facetCount($offers, filter, 'claim', value, today)}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">持有</span>
      {#each HOLDING_STATES as value}
        <button class="chip" class:on={filter.holding.includes(value)} on:click={() => toggle('holding', value)}>
          {HOLDING_LABELS[value]}
          <span class="n">{facetCount($offers, filter, 'holding', value, today)}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">类型</span>
      {#each ASSET_TYPES as value}
        <button class="chip" class:on={filter.assetType.includes(value)} on:click={() => toggle('assetType', value)}>
          {label(value)}
          <span class="n">{facetCount($offers, filter, 'assetType', value, today)}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">接入</span>
      {#each ACCESS_CHANNELS as value}
        <button class="chip" class:on={filter.access.includes(value)} on:click={() => toggle('access', value)}>
          {label(value)}
          <span class="n">{facetCount($offers, filter, 'access', value, today)}</span>
        </button>
      {/each}
    </div>
  </div>

  {#if filtered.length === 0}
    <div class="empty">
      {#if $offers.length === 0}
        <p>还没有记录。点「新增」记下第一颗鸡蛋，或先「批量粘贴」。</p>
      {:else}
        <p>当前条件没有匹配。</p>
        <button class="btn" on:click={() => (filter = defaultFilter())}>清空筛选</button>
      {/if}
    </div>
  {:else}
    <div class="list">
      {#each visibleOffers as offer (offer.id)}
        <EggRow
          {offer}
          {today}
          query={filter.q}
          selectable
          selected={selected.has(offer.id)}
          onSelect={toggleSelect}
          onEdit={openEdit}
          onDelete={(o) => void remove(o)}
          onClaim={(o) => void claim(o)}
          onDuplicate={(o) => void duplicate(o)}
        />
      {/each}
      {#if renderCount < filtered.length}
        <div class="list-more" use:autoLoadMore>
          <button class="btn" on:click={loadMore}>
            继续加载（已显示 {Math.min(renderCount, filtered.length)} / {filtered.length} 条）
          </button>
        </div>
      {/if}
    </div>
  {/if}

  <button class="fab" aria-label="新增" on:click={openNew}>+</button>
</div>

{#if selected.size > 0}
  <div class="batchbar">
    <span class="batch-count">已选 {selected.size} 条</span>
    <button class="btn" on:click={() => void batchClaimSelected()}>标记已领</button>
    <button class="btn" on:click={() => void batchVerify()}>标记核实</button>
    <button class="btn" on:click={() => void batchInvalid()}>标记失效</button>
    <button class="btn" on:click={() => void batchTag()}>加标签</button>
    <button class="btn danger" on:click={() => void batchDelete()}>删除</button>
    <button class="btn ghost" on:click={() => (selected = new Set())}>取消</button>
  </div>
{/if}

{#if toast}
  <div class="toast" role="status">
    <span>{toast}</span>
    {#if undoAction}
      <button class="toast-action" on:click={() => void runUndo()}>{undoAction.label}</button>
    {/if}
  </div>
{/if}

{#if showEditor && editing}
  <EggEditor offer={editing} onClose={closeEditor} onSaved={() => { closeEditor(); notify('已保存'); }} />
{/if}

{#if showData}
  <DataPanel
    items={$offers}
    filteredItems={filtered}
    views={$savedViews}
    {today}
    onClose={() => (showData = false)}
    onDone={notify}
    onCleared={handleCleared}
  />
{/if}

{#if showPaste}
  <PasteImport
    items={$offers}
    {today}
    onClose={() => (showPaste = false)}
    onDone={notify}
  />
{/if}

{#if SYNC_ENABLED && showSync}
  <SyncPanel onClose={() => (showSync = false)} />
{/if}

{#if showSettings}
  <SettingsPanel onClose={() => (showSettings = false)} />
{/if}

{#if showCommand}
  <CommandPalette
    syncEnabled={SYNC_ENABLED}
    onClose={() => (showCommand = false)}
    onAction={runCommand}
  />
{/if}

{#if showInsights}
  <InsightsPanel
    items={$offers}
    {today}
    onClose={() => (showInsights = false)}
    onDone={notify}
    onFilter={filterProvider}
    onEdit={editFromInsights}
  />
{/if}

{#if showViewManager}
  <ViewManager
    views={$savedViews}
    {defaultViewId}
    onClose={() => (showViewManager = false)}
    onRename={handleRenameView}
    onSetDefault={handleSetDefaultView}
    onDelete={handleDeleteView}
  />
{/if}

{#if updateReady}
  <div class="update-banner" role="status">
    <span>新版本已就绪</span>
    <button class="btn primary" on:click={applyUpdate}>刷新</button>
  </div>
{/if}
