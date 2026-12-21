<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { get } from 'svelte/store';
  import EggRow from './components/EggRow.svelte';
  import ViewBar from './components/ViewBar.svelte';
  import ToolDrawer from './components/ToolDrawer.svelte';
  import { focusTrap } from './lib/modal';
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
  import { runMigrations } from './lib/migrations';
  import { appError, clearError, reportError } from './lib/errors';
  import { onExternalChange } from './lib/crosstab';
  import {
    applyFilter,
    defaultFilter,
    facetCounts,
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
  import { CLAIM_STATES, HOLDING_STATES, claimState } from './lib/status';
  import { decodeFilterHash, encodeFilterHash } from './lib/urlstate';
  import { freshOfferFrom } from './lib/transfer';
  import type { Offer } from './lib/types';

  /** 首屏与筛选后分批渲染，避免上千条记录一次性重建 DOM。 */
  const PAGE_SIZE = 60;

  /** 空账页铺几条空行：只画行号与横线，没有数据时也读成一张账页。 */
  const blankLines = [1, 2, 3, 4, 5, 6, 7, 8];

  /** 续行上限：账页写不满视口时最多补多少条空行，防止超长列表后拖出无意义的空白页。 */
  const FILL_MAX = 24;

  type DrawerTab = 'settings' | 'sync' | 'data' | 'views';

  let filter: FilterState = defaultFilter();
  let filtersOpen = false;
  let editing: Offer | null = null;
  let editingTab: 'single' | 'paste' = 'single';
  let showEditor = false;
  let showDrawer = false;
  let drawerTab: DrawerTab = 'settings';
  let receiptOffer: Offer | null = null;
  let defaultViewId = '';
  let modalOpen = false;
  let updateReady = false;
  let lastAutoSyncAt = 0;
  let searchInput: HTMLInputElement | null = null;
  let today = todayISO();
  let ready = false;
  let dataReady = false;
  let selected = new Set<string>();
  let toast = '';
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  /** 每次 notify 自增：{@html} 没有，用 {#key} 让同文案的 toast 也重建节点，读屏才会重播。 */
  let toastNonce = 0;
  /** 撤销窗口的剩余毫秒：焦点/悬停进 toast 时暂停，离开时按剩余时间续上（UX-20）。 */
  let toastRemain = 0;
  let toastDeadline = 0;
  let undoAction: { label: string; run: () => Promise<void> } | null = null;
  let renderCount = PAGE_SIZE;
  /** 打开浮层前聚焦的元素（点击路径），关闭后把焦点还回去；`n` 快捷键路径回退到「记一笔」。 */
  let lastTrigger: HTMLElement | null = null;
  let newBtn: HTMLButtonElement | null = null;

  /** 记账抽屉与凭证小票按需载入：两者都只在用户点开时才需要，拆成独立 chunk，
   *  首屏主包少 ~30KB。构建脚本会把 dist/assets 下所有 chunk 注入 SW 的 SHELL，
   *  离线打开仍然可用（离线韧性由探针复测）。 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let editorComp: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let receiptComp: any = null;
  let overlayError = '';

  async function ensureEditor(): Promise<void> {
    if (editorComp) return;
    try {
      editorComp = (await import('./components/EggEditor.svelte')).default;
    } catch (error) {
      overlayError = error instanceof Error ? error.message : String(error);
    }
  }

  async function ensureReceipt(): Promise<void> {
    if (receiptComp) return;
    try {
      receiptComp = (await import('./components/Receipt.svelte')).default;
    } catch (error) {
      overlayError = error instanceof Error ? error.message : String(error);
    }
  }

  $: if (showEditor) void ensureEditor();
  $: if (receiptOffer) void ensureReceipt();

  /** 续行：账页写不满视口时，用编号空行把纸铺到视口底边（消除账页下方的大片空白）。 */
  let fillRows = 0;
  let viewportH = 0;
  let ledgerEl: HTMLElement | null = null;
  let footEl: HTMLElement | null = null;

  /** Pages 本地版构建通过 VITE_SYNC=off 关闭跨设备同步入口。 */
  const SYNC_ENABLED = import.meta.env.VITE_SYNC !== 'off';
  const hadController =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    !!navigator.serviceWorker.controller;

  /** 浮层开关：记账表单 / 工具抽屉 / 凭证小票。`inert` 隔离与快捷键拦截共用这一份清单。
   *  注意用响应式数组而不是函数调用，否则 Svelte 追不到 showEditor 等依赖。 */
  let panels: boolean[] = [];
  $: panels = [showEditor, showDrawer, receiptOffer !== null];


  $: modalOpen = panels.some(Boolean);

  $: if (typeof document !== 'undefined') {
    document.body.classList.toggle('modal-open', modalOpen);
  }

  /** 持久化申请与自动快照：都不是首屏必需，按需载入模块（不进首屏主包）。 */
  async function runSnapshotTasks(): Promise<void> {
    try {
      const { ensurePersistentStorage, maybeAutoSnapshot } = await import('./lib/snapshots');
      void ensurePersistentStorage();
      void maybeAutoSnapshot();
    } catch (error) {
      reportError(error);
    }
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

  const deadlineText: Record<string, string> = {
    any: '任何时限',
    overdue: '已过期',
    today: '今天截止',
    next7: '7 天内',
    next30: '30 天内',
    none: '无期限'
  };
  const priorityText: Record<number, string> = { 0: '普通', 1: '关注', 2: '重要' };
  const unitText = (value: string): string => label(value);
  const tagsText = (tags: string[]): string => tags.map((tag) => `#${tag}`).join(' ');

  /** 人话条件摘要：覆盖 FilterState 的每个维度（含检索词），供筛选面板首行与空态共用。
   *  `priority / eligibility / mode / unit / tags` 没有独立 UI（只能从保存的视图 / URL 进来），
   *  摘要也必须把它们说出来，否则用户看不懂为什么只剩几条。 */
  function describeFilter(f: FilterState): string[] {
    const items: string[] = [];
    const q = f.q.trim();
    if (q) items.push(`检索「${q}」`);
    if (f.provider.length > 0) items.push(`平台 ${f.provider.join(' / ')}`);
    if (f.deadline !== 'any') items.push(`期限 ${deadlineText[f.deadline] ?? f.deadline}`);
    if (f.claim.length > 0) items.push(`领取 ${f.claim.map((v) => CLAIM_LABELS[v]).join(' / ')}`);
    if (f.holding.length > 0) items.push(`持有 ${f.holding.map((v) => HOLDING_LABELS[v]).join(' / ')}`);
    if (f.assetType.length > 0) items.push(`类型 ${f.assetType.map((v) => label(v)).join(' / ')}`);
    if (f.access.length > 0) items.push(`接入 ${f.access.map((v) => label(v)).join(' / ')}`);
    if (f.eligibility.length > 0) {
      items.push(`资格 ${f.eligibility.map((v) => label(v)).join(' / ')}`);
    }
    if (f.priority.length > 0) {
      items.push(`优先级 ${f.priority.map((v) => priorityText[v] ?? String(v)).join(' / ')}`);
    }
    if (f.tags.length > 0) items.push(`标签 ${tagsText(f.tags)}`);
    if (f.mode.length > 0) items.push(`获取方式 ${f.mode.map((v) => label(v)).join(' / ')}`);
    if (f.unit.length > 0) items.push(`单位 ${f.unit.map((v) => unitText(v)).join(' / ')}`);
    if (f.review === 'due') items.push('待复核');
    return items;
  }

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
        void runSnapshotTasks();
        const backup = await getBackupStatus();
        if (backup.pending >= 10) {
          notify(`有 ${backup.pending} 次改动还没导出备份，建议打开「导入/导出」备份一次`);
        }
      } catch (error) {
        reportError(error);
      } finally {
        dataReady = true;
      }
    })();
    if (SYNC_ENABLED) void initSync();
    void runSnapshotTasks();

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
      if (event.key === 'Escape') {
        // 弹层内的 Esc 交给焦点陷阱关闭弹层；这里只清空批量选择。
        if (modalOpen) return;
        if (selected.size > 0) selected = new Set();
        return;
      }
      if (commandKeyOf(event) || event.altKey) return;
      if (modalOpen) return;
      if (isTyping(event.target)) return;

      if (event.key === 'n') {
        event.preventDefault();
        openNew();
      } else if (event.key === '/') {
        event.preventDefault();
        // ≤768 的筛选面板是折叠的（display:none），对不可见元素 focus 无效 → 先展开再等一帧。
        if (window.matchMedia('(max-width: 768px)').matches) filtersOpen = true;
        void tick().then(() => searchInput?.focus());
      }
    };

    function commandKeyOf(event: KeyboardEvent): boolean {
      return event.metaKey || event.ctrlKey;
    }

    window.addEventListener('keydown', onKeydown);

    const onOnline = () => autoSync(true);
    window.addEventListener('online', onOnline);

    const onVisibility = () => {
      updateToday();
      if (document.visibilityState === 'visible') autoSync();
    };
    document.addEventListener('visibilitychange', onVisibility);

    // 视口高度变化会改变账页能铺多少条续行，重排时重量一次。
    viewportH = window.innerHeight;
    const onResize = () => (viewportH = window.innerHeight);
    window.addEventListener('resize', onResize);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    }

    ready = true;

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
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
  // 同组 chip 计数一次算完，避免 30 个 chip 各扫一遍全部记录。
  $: claimFacets = facetCounts($offers, filter, 'claim', CLAIM_STATES, today);
  $: holdingFacets = facetCounts($offers, filter, 'holding', HOLDING_STATES, today);
  $: assetFacets = facetCounts($offers, filter, 'assetType', ASSET_TYPES, today);
  $: accessFacets = facetCounts($offers, filter, 'access', ACCESS_CHANNELS, today);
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

  /** 条件总数：activeFilters 漏了检索词（filter.q），只在检索框打字时条件数曾经恒为 0，
   *  「清空筛选」入口与空态分支都会消失。所有「有没有条件」的判断统一走 conditions。 */
  $: conditions = activeFilters + (filter.q.trim() ? 1 : 0);

  /** 条件摘要：与筛选面板首行、筛选为空空态共用同一套生成逻辑（说人话，不写 q=wiro）。 */
  $: summary = describeFilter(filter);
  $: summaryShort = summary.slice(0, 3).join('，');
  $: summaryMore = Math.max(0, summary.length - 3);
  $: summaryText = summaryMore > 0 ? `${summaryShort} 等 ${summary.length} 项` : summaryShort;

  /** 报头计数：无条件写「共 N 条」，有条件写「共 N 条，当前 M 条」（用中文逗号，不用「·」）。 */
  $: countText =
    conditions > 0 ? `共 ${$offers.length} 条，当前 ${filtered.length} 条` : `共 ${$offers.length} 条`;

  /** 「更多」的可访问名：必须带可见文字「更多」（WCAG 2.5.3），只在有状态可报时补后缀；
   *  正常态不打扰（状态只在 title 里），失败/同步中/待同步必须能被读屏读到。 */
  $: moreLabel = describeSync($syncStatus.phase, $syncStatus.pending);
  function describeSync(phase: string, pending: number): string | undefined {
    const parts: string[] = [];
    if (phase === 'syncing') parts.push('同步中');
    else if (phase === 'error') parts.push('同步失败');
    if (pending > 0) parts.push(`待同步 ${pending} 项`);
    return parts.length > 0 ? `更多 · ${parts.join(' ')}` : undefined;
  }

  /** 账页顶部的三个印章开关：可领 / 将过期 / 已过期。 */
  $: stampUnclaimed = filter.claim.length === 1 && filter.claim[0] === 'open';
  $: stampNext7 = filter.deadline === 'next7';
  $: stampOverdue = filter.deadline === 'overdue';

  /** 页脚合计统计条：只数当前筛选结果。 */
  $: claimableCount = filtered.filter((offer) => claimState(offer, today) === 'open').length;
  $: claimedCount = filtered.filter((offer) => {
    const state = claimState(offer, today);
    return state === 'claimed' || state === 'auto';
  }).length;
  $: pageTotal = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  $: pageNo = Math.max(1, Math.ceil(renderCount / PAGE_SIZE));

  /** 续行编号：接在真实行之后；空账页接在 8 条空行之后。 */
  $: fillNos = Array.from(
    { length: fillRows },
    (_, index) => (filtered.length === 0 ? blankLines.length : visibleOffers.length) + index + 1
  );

  /** 量一次账页底边到视口底边还剩多少，按行高折算成要补的空行数。
   *  续行渲染在 .ledger 之外，量的是 .ledger 自己的底边，所以不会自激。 */
  function measureFill(): void {
    if (!ledgerEl || typeof window === 'undefined') return;
    const lines = ledgerEl.querySelectorAll<HTMLElement>('.row, .ledger-blank-row');
    const lastLine = lines[lines.length - 1];
    const pitch = lastLine ? Math.max(24, Math.round(lastLine.getBoundingClientRect().height)) : 40;
    const appEl = document.querySelector<HTMLElement>('.app');
    const padBottom = appEl ? parseFloat(getComputedStyle(appEl).paddingBottom) || 0 : 64;
    const totalH = document.querySelector<HTMLElement>('.ledger-total')?.offsetHeight ?? 40;
    const footH = footEl?.offsetHeight ?? 30;
    const avail =
      window.innerHeight - ledgerEl.getBoundingClientRect().bottom - totalH - footH - padBottom - 8;
    const next = Math.max(0, Math.min(FILL_MAX, Math.floor(avail / pitch)));
    if (next !== fillRows) fillRows = next;
  }

  /** 记录数 / 已渲染数 / 视口高度任一变化，就在 DOM 更新后重量一次。 */
  $: fillKey = `${ready}:${visibleOffers.length}:${filtered.length}:${renderCount}:${viewportH}`;
  $: if (fillKey) void tick().then(measureFill);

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

  function clearToastTimer(): void {
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = undefined;
  }

  function dismissToast(): void {
    clearToastTimer();
    toast = '';
    undoAction = null;
  }

  /** 撤销窗口计时：起点固定在 deadline，暂停时把剩余毫秒记下来，恢复时按剩余时间续上。 */
  function armToastTimer(ms: number): void {
    clearToastTimer();
    toastRemain = ms;
    toastDeadline = Date.now() + ms;
    toastTimer = setTimeout(dismissToast, ms);
  }

  function pauseToastTimer(): void {
    if (!toastTimer) return;
    clearToastTimer();
    toastRemain = Math.max(1500, toastDeadline - Date.now());
  }

  function resumeToastTimer(): void {
    if (toastTimer || !toast) return;
    armToastTimer(toastRemain);
  }

  function notify(
    message: string,
    undo?: { label: string; run: () => Promise<void> }
  ): void {
    toast = message;
    undoAction = undo ?? null;
    // 每次反馈都是新节点（{#key toastNonce}），同一句文案也会被读屏重播。
    toastNonce += 1;
    armToastTimer(undo ? 8000 : 3200);
    if (SYNC_ENABLED) void refreshPending();
  }

  async function runUndo(): Promise<void> {
    const action = undoAction;
    undoAction = null;
    toast = '';
    clearToastTimer();
    if (!action) return;
    try {
      await action.run();
      notify('已撤销');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  /** 打开浮层前记下触发元素：点击路径能原样还回焦点，快捷键路径回退到「记一笔」。 */
  function rememberTrigger(): void {
    const active = document.activeElement;
    lastTrigger = active instanceof HTMLElement && active !== document.body ? active : null;
  }

  /** 关闭浮层后归还焦点；被删掉的节点 / body 一律回退（UX-22、10.3）。 */
  function restoreFocus(nearestRow = false): void {
    void tick().then(() => {
      const keep = lastTrigger && document.contains(lastTrigger) ? lastTrigger : null;
      lastTrigger = null;
      if (keep) {
        keep.focus();
        return;
      }
      if (nearestRow) {
        const row = document.querySelector<HTMLElement>('.ledger .row-link');
        if (row) {
          row.focus();
          return;
        }
      }
      newBtn?.focus();
    });
  }

  function toggle(
    key: 'claim' | 'holding' | 'assetType' | 'access',
    value: string
  ): void {
    const current = filter[key] as unknown as string[];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    filter = { ...filter, [key]: next } as FilterState;
  }

  function toggleStampUnclaimed(): void {
    filter = { ...filter, claim: stampUnclaimed ? [] : ['open'] };
  }

  function toggleStampDeadline(value: DeadlineFilter): void {
    filter = { ...filter, deadline: filter.deadline === value ? 'any' : value };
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

  function openNew(tab: 'single' | 'paste' = 'single'): void {
    rememberTrigger();
    editing = makeEmpty();
    editingTab = tab;
    showEditor = true;
  }

  function openEdit(offer: Offer): void {
    rememberTrigger();
    editing = offer;
    editingTab = 'single';
    showEditor = true;
  }

  function openReceipt(offer: Offer): void {
    rememberTrigger();
    receiptOffer = offer;
  }

  function closeReceipt(): void {
    receiptOffer = null;
    restoreFocus();
  }

  function openDrawer(tab: DrawerTab): void {
    rememberTrigger();
    drawerTab = tab;
    showDrawer = true;
  }

  function closeDrawer(): void {
    showDrawer = false;
    restoreFocus();
  }

  function closeEditor(): void {
    showEditor = false;
    editing = null;
    restoreFocus();
  }

  async function claim(offer: Offer): Promise<void> {
    const snapshot = structuredClone(offer);
    await markClaimed(offer);
    // 小票持有的是打开时的快照；领取后刷新它，否则再次操作会命中「记录已变化」并发校验。
    if (receiptOffer?.id === offer.id) {
      receiptOffer = get(offers).find((item) => item.id === offer.id) ?? null;
    }
    notify('已标记为已领', {
      label: '撤销',
      run: async () => {
        await restoreOffers([snapshot]);
      }
    });
  }

  async function remove(offer: Offer): Promise<void> {
    if (!window.confirm(`删除「${offer.title}」？删除后可在提示里撤销。`)) return;
    const snapshot = structuredClone(offer);
    await removeOffer(offer.id);
    if (receiptOffer?.id === offer.id) {
      // 被删的那一行已经不在文档里：焦点不能还给它，回退到相邻行或「记一笔」（UX-22）。
      receiptOffer = null;
      restoreFocus(true);
    }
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
    if (!window.confirm(`删除选中的 ${selected.size} 条记录？可在提示里撤销。`)) return;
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
</script>

<div class="app" inert={modalOpen} aria-hidden={modalOpen ? 'true' : undefined}>
  {#if $appError}
    <div class="error-banner" role="alert">
      <span>{$appError}</span>
      <button class="btn ghost" on:click={clearError}>关闭</button>
    </div>
  {/if}

  <a class="skip-link" href="#main">跳到账页</a>

  <header class="app-header">
    <div class="app-title">
      <h1>赛博鸡蛋备忘录</h1>
      <span class="count">{countText}</span>
      <span class="day-stamp" title="今天（上海时区）">{today}</span>
    </div>
    <div class="header-actions">
      {#if SYNC_ENABLED}
        <button class="btn desk-only" on:click={() => openDrawer('sync')}>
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
      <button class="btn desk-only" on:click={() => openDrawer('settings')}>工具</button>
      <button class="btn desk-only" on:click={() => openDrawer('data')}>导入/导出</button>
      <!-- ≤640 折叠：一次激活打开工具抽屉（同步 / 导入导出 / 分册管理都在 tab 里）。
           状态不只靠颜色的角标：失败必须能被读屏读到（正常态不打扰，只在 title 里给）。 -->
      <button
        class="btn more-btn"
        aria-haspopup="dialog"
        title="同步 · 工具 · 导入导出"
        aria-label={moreLabel}
        on:click={() => openDrawer('settings')}
      >
        更多
        {#if $syncStatus.phase === 'syncing'}
          <span class="sync-dot syncing" aria-hidden="true"></span>
        {:else if $syncStatus.phase === 'error'}
          <span class="sync-dot error" aria-hidden="true"></span>
        {:else if $syncStatus.phase === 'ok'}
          <span class="sync-dot ok" aria-hidden="true"></span>
        {/if}
        {#if $syncStatus.pending > 0}
          <span class="pending-dot" aria-hidden="true">{$syncStatus.pending}</span>
        {/if}
      </button>
      <button class="btn primary" bind:this={newBtn} on:click={() => openNew('single')}>记一笔</button>
    </div>
  </header>

  <!-- 控件行：筛选开关 + 分册轨道同一行（≤768 合起来 44px，省掉独立一行的 52px） -->
  <div class="controls-row">
    <button
      class="btn filter-toggle-bar"
      class:on={filtersOpen}
      aria-expanded={filtersOpen}
      aria-label={conditions > 0 ? `筛选，已启用 ${conditions} 项条件` : undefined}
      on:click={() => (filtersOpen = !filtersOpen)}
    >筛选{#if conditions > 0}<span class="n">{conditions} 项</span>{/if}</button>

    <ViewBar
      {filter}
      views={$savedViews}
      onApply={(next) => (filter = next)}
      onSave={() => void handleSaveView()}
      onDelete={(id) => void handleDeleteView(id)}
      onManage={() => openDrawer('views')}
    />
  </div>

  <div class="filter-shell" class:open={filtersOpen}>
  {#if conditions > 0}
    <!-- 清空筛选从报头搬到这里：紧邻条件本身，不再让报头多出一个按钮 -->
    <div class="filter-active">
      <span class="summary-text">当前条件：{summaryText}</span>
      <button type="button" class="link" on:click={() => (filter = defaultFilter())}>清空筛选</button>
    </div>
  {/if}
  <div class="toolbar">
    <input
      bind:this={searchInput}
      type="search"
      placeholder="检索：平台 / 项目 / 标签 / 备注 / 链接 / 要求"
      value={filter.q}
      on:input={(e) => (filter = { ...filter, q: (e.currentTarget as HTMLInputElement).value })}
    />
    <select
      aria-label="筛选平台"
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
      aria-label="筛选期限"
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
      aria-label="排序方式"
      value={filter.sort}
      on:change={(e) =>
        (filter = { ...filter, sort: (e.currentTarget as HTMLSelectElement).value as SortMode })}
    >
      {#each sortOptions as option}
        <option value={option.value}>{option.text}</option>
      {/each}
    </select>
    <button
      class="stamp-toggle"
      class:on={stampUnclaimed}
      aria-pressed={stampUnclaimed}
      on:click={toggleStampUnclaimed}
    >可领</button>
    <button
      class="stamp-toggle"
      class:on={stampNext7}
      aria-pressed={stampNext7}
      on:click={() => toggleStampDeadline('next7')}
    >将过期</button>
    <button
      class="stamp-toggle"
      class:on={stampOverdue}
      aria-pressed={stampOverdue}
      on:click={() => toggleStampDeadline('overdue')}
    >已过期</button>
  </div>

  <details class="filter-block">
    <summary>更多筛选（领取 / 持有 / 类型 / 接入）</summary>
    <div class="filter-row">
      <span class="row-label">领取</span>
      {#each CLAIM_STATES as value}
        <button class="chip" class:on={filter.claim.includes(value)} on:click={() => toggle('claim', value)}>
          {CLAIM_LABELS[value]}
          <span class="n">{claimFacets[value]}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">持有</span>
      {#each HOLDING_STATES as value}
        <button class="chip" class:on={filter.holding.includes(value)} on:click={() => toggle('holding', value)}>
          {HOLDING_LABELS[value]}
          <span class="n">{holdingFacets[value]}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">类型</span>
      {#each ASSET_TYPES as value}
        <button class="chip" class:on={filter.assetType.includes(value)} on:click={() => toggle('assetType', value)}>
          {label(value)}
          <span class="n">{assetFacets[value]}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">接入</span>
      {#each ACCESS_CHANNELS as value}
        <button class="chip" class:on={filter.access.includes(value)} on:click={() => toggle('access', value)}>
          {label(value)}
          <span class="n">{accessFacets[value]}</span>
        </button>
      {/each}
    </div>
  </details>
  </div>

  {#if !dataReady}
    <!-- 加载中：0 个 CTA；role="status" 已隐含 polite，不再叠 aria-live（重复是噪音） -->
    <div class="ledger-note" role="status">
      <p class="note-lead">正在读账…</p>
    </div>
  {:else if $offers.length === 0}
    <!-- 首次使用：2 个 CTA 同一行（记一笔主 + 批量粘贴次）；8 条空行仍在其下 -->
    <div class="ledger-note">
      <div>
        <p class="note-lead">账页还是空的。</p>
        <p class="note-sub">新记的一笔会从 001 号开始排。</p>
      </div>
      <div class="note-actions">
        <button class="btn primary" on:click={() => openNew('single')}>记一笔</button>
        <button class="btn" on:click={() => openNew('paste')}>批量粘贴</button>
      </div>
    </div>
  {:else if filtered.length === 0}
    <!-- 筛选为空：1 个 CTA（清空筛选）+ 动态条件摘要，说清为什么空了 -->
    <div class="ledger-note">
      <div>
        <p class="note-lead">没有符合条件的记录。</p>
        <p class="note-sub">当前条件：{summaryText}。</p>
      </div>
      <div class="note-actions">
        <button class="btn" on:click={() => (filter = defaultFilter())}>清空筛选</button>
      </div>
    </div>
  {/if}

  <span id="main" tabindex="-1"></span>

  <!-- 账页表头：空态同样保留，空白账页也要有列头 -->
  <div class="ledger-head" aria-hidden="true">
    <span class="num">#</span>
    <span>平台</span>
    <span>项目</span>
    <span class="num amount-col">额度</span>
    <span class="num">截止</span>
    <span class="num">状态</span>
  </div>

  {#if filtered.length === 0}
    <!-- 空白账页：只有行号与横线，列宽与数据行同一套 -->
    <div class="ledger" bind:this={ledgerEl} aria-hidden="true">
      {#each blankLines as line (line)}
        <div class="ledger-blank-row">
          <span class="cell no">{String(line).padStart(3, '0')}</span>
          <span class="cell"></span>
          <span class="cell"></span>
          <span class="cell amount"></span>
          <span class="cell"></span>
          <span class="cell"></span>
        </div>
      {/each}
    </div>
  {:else}
    <div class="ledger" bind:this={ledgerEl}>
      {#each visibleOffers as offer, index (offer.id)}
        <EggRow
          {offer}
          {today}
          line={index + 1}
          query={filter.q}
          selectable
          selected={selected.has(offer.id)}
          onSelect={toggleSelect}
          onOpen={openReceipt}
          onClaim={(o) => void claim(o)}
          onDelete={(o) => void remove(o)}
        />
      {/each}
      {#if renderCount < filtered.length}
        <div class="list-more" use:autoLoadMore>
          <button class="btn" on:click={loadMore}>
            继续加载（已显示 {Math.min(renderCount, filtered.length)} / {filtered.length} 笔）
          </button>
        </div>
      {/if}
    </div>
  {/if}

  <!-- 续行：账页写不满视口时把纸铺到视口底边，行号接在真实行之后 -->
  {#if fillRows > 0}
    <div class="ledger-fill" aria-hidden="true">
      {#each fillNos as line (line)}
        <div class="ledger-blank-row">
          <span class="cell no">{String(line).padStart(3, '0')}</span>
          <span class="cell"></span>
          <span class="cell"></span>
          <span class="cell amount"></span>
          <span class="cell"></span>
          <span class="cell"></span>
        </div>
      {/each}
    </div>
  {/if}

  <!-- 合计行：账页末尾的合计双线；合计 + 横向点线引到右对齐的值 -->
  <div class="ledger-total" aria-hidden="true">
    <span class="cell no"></span>
    <span class="cell"></span>
    <div class="cell total-line">
      <span class="total-label">合计</span>
      <span class="leader"></span>
      <span class="total-value">{filtered.length === 0 ? '0 笔' : `共 ${filtered.length} 笔`}</span>
    </div>
    <span class="cell"></span>
    <span class="cell"></span>
  </div>

  <!-- 页脚：页码 + 合计统计条，小票收尾 -->
  <footer class="ledger-foot" bind:this={footEl}>
    <span class="foot-cell">第 {pageNo} 页 / 共 {pageTotal} 页</span>
    <span class="foot-cell">本页 {visibleOffers.length} 笔</span>
    <span class="foot-cell">可领 {claimableCount}</span>
    <span class="foot-cell">已领 {claimedCount}</span>
    <span class="foot-cell foot-right">打印于 {today}</span>
  </footer>

  <!-- 账页末尾的小票撕口 -->
  <div class="ledger-tear" aria-hidden="true"></div>

  <button class="fab" aria-label="记一笔" on:click={() => openNew('single')}>+</button>
</div>

{#if selected.size > 0}
  <div class="batchbar" role="region" aria-label="批量操作">
    <span class="batch-count">已选 {selected.size} 笔</span>
    <button class="btn" on:click={() => void batchClaimSelected()}>批量标记已领</button>
    <button class="btn" on:click={() => void batchVerify()}>标记核实</button>
    <button class="btn" on:click={() => void batchInvalid()}>标记失效</button>
    <button class="btn" on:click={() => void batchTag()}>加标签</button>
    <button class="btn danger" on:click={() => void batchDelete()}>删除</button>
    <button class="btn ghost" aria-label="取消选择" on:click={() => (selected = new Set())}>取消</button>
  </div>
{/if}

{#if toast}
  <!-- {#key}：同一句文案也重建节点 → 读屏每次都被重新播报；焦点/悬停进来暂停计时 -->
  {#key toastNonce}
    <div
      class="toast"
      role="status"
      on:focusin={pauseToastTimer}
      on:focusout={resumeToastTimer}
      on:mouseenter={pauseToastTimer}
      on:mouseleave={resumeToastTimer}
    >
      <span>{toast}</span>
      {#if undoAction}
        <button class="toast-action" on:click={() => void runUndo()}>{undoAction.label}</button>
      {/if}
    </div>
  {/key}
{/if}

{#if showEditor && editing}
  {#if editorComp}
    <svelte:component
      this={editorComp}
      offer={editing}
      initialTab={editingTab}
      pasteItems={$offers}
      {today}
      onClose={closeEditor}
      onSaved={() => { closeEditor(); notify('已保存'); }}
      onNotify={notify}
    />
  {/if}
{/if}

{#if showDrawer}
  <ToolDrawer
    syncEnabled={SYNC_ENABLED}
    initialTab={drawerTab}
    items={$offers}
    filteredItems={filtered}
    views={$savedViews}
    {today}
    {defaultViewId}
    onClose={closeDrawer}
    onNotify={notify}
    onCleared={handleCleared}
    onRenameView={handleRenameView}
    onSetDefaultView={handleSetDefaultView}
    onDeleteView={handleDeleteView}
  />
{/if}

{#if receiptOffer}
  <div class="receipt-backdrop" role="presentation" on:click={closeReceipt}></div>
  <!-- 凭证是模态对话框：<aside> 会被读屏当成「补充区域」，改用 div + role="dialog" 表达模态 -->
  <div
    class="receipt"
    role="dialog"
    aria-modal="true"
    aria-label="凭证"
    tabindex="-1"
    use:focusTrap={{ onEscape: closeReceipt }}
  >
    {#if receiptComp}
      <svelte:component
        this={receiptComp}
        offer={receiptOffer}
        {today}
        onClose={closeReceipt}
        onEdit={(o: Offer) => { closeReceipt(); openEdit(o); }}
        onClaim={(o: Offer) => void claim(o)}
        onDelete={(o: Offer) => void remove(o)}
        onDuplicate={(o: Offer) => void duplicate(o)}
      />
    {/if}
  </div>
{/if}

{#if overlayError}
  <div class="error-banner" role="alert">
    <span>{overlayError}</span>
  </div>
{/if}

{#if updateReady}
  <div class="update-banner" role="status">
    <span>新版本已就绪</span>
    <button class="btn primary" on:click={applyUpdate}>刷新</button>
  </div>
{/if}
