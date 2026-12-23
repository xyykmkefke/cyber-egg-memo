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
  import { getLastSyncAt, initSync, refreshPending, syncStatus } from './lib/sync';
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
  import { msUntilNextDay, relativeMinutes, todayISO } from './lib/dates';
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
  import {
    allOfSelected,
    batchBarVisible,
    batchCountLabel,
    batchDoneLabel,
    selectAllLabel,
    selectAllOf,
    selectedCount
  } from './lib/batch';
  import type { Offer } from './lib/types';

  /** 首屏与筛选后分批渲染，避免上千条记录一次性重建 DOM。 */
  const PAGE_SIZE = 60;

  /** 续行上限：账页写不满视口时最多补多少条空行，防止超长列表后拖出无意义的空白页。 */
  const FILL_MAX = 24;

  type DrawerTab = 'settings' | 'sync' | 'data' | 'views' | 'help';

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
  /** 同步时间的相对文案时钟：30 秒一跳，卸载时清理。 */
  let clockNow = Date.now();
  let storedSyncAt = '';
  let searchInput: HTMLInputElement | null = null;
  let today = todayISO();
  let ready = false;
  let dataReady = false;
  let selected = new Set<string>();
  /** 批量条实测高度：作为 .app 的底部留白，保证浮层不遮住账页最后一行。 */
  let batchbarH = 0;
  /** 「更多…」向上弹出菜单的展开态（标记类动作收进这里，避免批量条横向滚动）。 */
  let batchMoreOpen = false;
  /** 「更多…」按钮与容器节点：关闭菜单/Esc 后把焦点还回按钮。 */
  let batchMoreBtn: HTMLButtonElement | null = null;
  let batchMoreEl: HTMLElement | null = null;
  let toast = '';
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  /** 每次 notify 自增：{@html} 没有，用 {#key} 让同文案的 toast 也重建节点，读屏才会重播。 */
  let toastNonce = 0;
  /** 撤销窗口的剩余毫秒：焦点/悬停进 toast 时暂停，离开时按剩余时间续上（UX-20）。 */
  let toastRemain = 0;
  let toastDeadline = 0;
  let undoAction: { label: string; run: () => Promise<void> } | null = null;
  /** 打开记账表单时要定位到的区块（凭证「编辑接入方式」直达「接入方式」）。 */
  let editFocusSection: 'access' | null = null;
  /** 应用内危险操作确认层（替代原生 confirm）：初始焦点落「取消」，Esc 取消。 */
  let confirmDialog: {
    title: string;
    detail: string;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null = null;
  let renderCount = PAGE_SIZE;
  /** 吸顶头部滚动超过 8px 后加极浅阴影（T6）。 */
  let scrolled = false;
  /** 当前筛选签名：作为 {#key} 让筛选结果切回时淡入（T12），不重建同签名 DOM。 */
  let filterSig = '';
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
  /** ≤640：检索框与同步状态并成一行（顶部控制区预算 P0），占位文案同步收短，
   *  否则 200px 宽的框里长占位会被硬裁成半个字。 */
  let narrowScreen = false;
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
  $: panels = [showEditor, showDrawer, receiptOffer !== null, confirmDialog !== null];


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

  /** main.ts 探到 waiting 新版本时派发；比 controllerchange 早，先给提示不抢控制权。 */
  function onUpdateReady(): void {
    if (hadController) updateReady = true;
  }

  function applyUpdate(): void {
    updateReady = false;
    let reloaded = false;
    const reload = (): void => {
      if (reloaded) return;
      reloaded = true;
      location.reload();
    };
    // 先让 waiting 的新 SW 接管再刷新；只 reload 会让旧 SW 继续控制新页面（拿旧缓存）。
    navigator.serviceWorker?.addEventListener('controllerchange', reload, { once: true });
    void navigator.serviceWorker
      ?.getRegistration()
      .then((reg) => reg?.waiting?.postMessage({ type: 'SKIP_WAITING' }))
      .catch(() => undefined);
    // 兜底：消息通道异常时也要刷新，不能让「刷新」按钮点了没反应。
    setTimeout(reload, 3000);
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
    if (f.review === 'due') items.push('未核实');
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
    void getLastSyncAt()
      .then((value) => {
        if (value) storedSyncAt = value;
      })
      .catch(() => {});
    const clockTimer = setInterval(() => (clockNow = Date.now()), 30_000);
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
        // 弹层内的 Esc 交给焦点陷阱关闭弹层；这里只清空批量选择与筛选面板。
        if (modalOpen) return;
        // 「更多…」菜单先于整条关闭：Esc 只收菜单并把焦点还回按钮，不清空选择。
        if (batchMoreOpen) {
          batchMoreOpen = false;
          void tick().then(() => batchMoreBtn?.focus());
          return;
        }
        if (selected.size > 0) selected = new Set();
        if (filtersOpen) filtersOpen = false;
        return;
      }
      // Ctrl/Cmd+K：打开工具抽屉（README 既有承诺，与「⋯」同一入口）
      if (!modalOpen && commandKeyOf(event) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openDrawer('settings');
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
        // 搜索框在刊头常显，不再需要先展开筛选面板。
        void tick().then(() => searchInput?.focus());
      } else if (event.key === '?') {
        // 帮助浮层（R4 契约）：输入框内 `?` 因 isTyping 拦截不会触发，便于正常输入问号。
        event.preventDefault();
        openDrawer('help');
      }
    };

    function commandKeyOf(event: KeyboardEvent): boolean {
      return event.metaKey || event.ctrlKey;
    }

    window.addEventListener('keydown', onKeydown);

    // 「更多…」收起：点菜单/按钮以外的任何地方关闭（用捕获阶段，避免被其它 click 抢先）。
    const onDocClick = (event: MouseEvent) => {
      if (!batchMoreOpen) return;
      const target = event.target as Node | null;
      if (batchMoreEl && target && batchMoreEl.contains(target)) return;
      batchMoreOpen = false;
    };
    document.addEventListener('click', onDocClick, true);

    const onScroll = () => {
      const next = window.scrollY > 8;
      if (next !== scrolled) scrolled = next;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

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

    // 窄屏判定跟着媒体查询走（与 CSS 的 640px 断点保持一致），供检索占位文案使用。
    const narrowMq =
      typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 640px)') : null;
    const onNarrowChange = () => (narrowScreen = narrowMq ? narrowMq.matches : false);
    onNarrowChange();
    narrowMq?.addEventListener('change', onNarrowChange);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
      window.addEventListener('pwa:update-ready', onUpdateReady);
    }

    ready = true;

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      narrowMq?.removeEventListener('change', onNarrowChange);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('error', onError);
      window.removeEventListener('keydown', onKeydown);
      document.removeEventListener('click', onDocClick, true);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('online', onOnline);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
        window.removeEventListener('pwa:update-ready', onUpdateReady);
      }
      offTab();
      if (toastTimer) clearTimeout(toastTimer);
      if (dayTimer) clearTimeout(dayTimer);
      clearInterval(clockTimer);
    };
  });

  $: filtered = applyFilter($offers, filter, today);
  // 选中清空（含批量动作后 selected=new Set()）时收起「更多…」菜单，避免菜单悬空。
  $: if (selected.size === 0 && batchMoreOpen) batchMoreOpen = false;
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

  /** 刊头同步线的状态文案：状态用文字直说，不让颜色独自承担含义。 */
  function syncLineText(phase: string, minutes: number | null): string {
    if (phase === 'syncing') return '已存本机 · 同步中…';
    if (phase === 'error') return '同步失败 · 点击查看';
    if (minutes === null) return '已存本机 · 尚未同步';
    if (minutes < 1) return '已存本机 · 刚刚同步';
    if (minutes < 60) return `已存本机 · 同步于 ${minutes} 分钟前`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `已存本机 · 同步于 ${hours} 小时前`;
    return `已存本机 · 同步于 ${Math.floor(hours / 24)} 天前`;
  }

  $: lastSyncStamp = $syncStatus.lastSyncAt || storedSyncAt;
  $: syncMinutes = lastSyncStamp ? relativeMinutes(lastSyncStamp, clockNow) : null;
  $: syncLine = syncLineText($syncStatus.phase, syncMinutes);
  $: syncLineLabel = `${syncLine}${
    $syncStatus.pending > 0 ? `，待同步 ${$syncStatus.pending} 项` : ''
  }，打开同步面板`;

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

  /** 续行编号：接在真实行之后（空态是居中卡，不铺空行）。 */
  $: fillNos = Array.from(
    { length: fillRows },
    (_, index) => visibleOffers.length + index + 1
  );

  /** 量一次账页底边到视口底边还剩多少，按行高折算成要补的空行数。
   *  续行渲染在 .ledger 之外，量的是 .ledger 自己的底边，所以不会自激。 */
  function measureFill(): void {
    // 空态 / 筛选为空：不铺空白账行，账页保持紧凑（T7）。
    if (filtered.length === 0) {
      if (fillRows !== 0) fillRows = 0;
      return;
    }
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
      filterSig = signature;
      renderCount = PAGE_SIZE;
      if (selected.size > 0) selected = new Set();
    }
  }

  // a11y（WCAG 4.1.3）：筛选 / 搜索 / 视图变化后把结果数播报出去。
  // 用 filterSig 做去重：翻页、勾选、重渲染都改不动它，因此同一条不会被反复念。
  let resultAnnounce = '';
  let announcedSig = '';
  $: if (dataReady && filterSig && filterSig !== announcedSig) {
    announcedSig = filterSig;
    resultAnnounce = filtered.length > 0 ? `筛选后 ${filtered.length} 笔` : '没有符合条件的记录';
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
    // 统一契约（R4）：普通提示 2000ms；带撤销的保留 8s 操作窗（hover/focus 暂停已由 pause/resume 实现）。
    armToastTimer(undo ? 8000 : 2000);
    if (SYNC_ENABLED) void refreshPending();
  }

  /** 清除搜索（T5）：清空关键词并把焦点还给搜索框；Esc 在搜索框内走清除语义（见 onSearchKeydown）。 */
  function clearSearch(refocus = true): void {
    if (filter.q) filter = { ...filter, q: '' };
    if (refocus) void tick().then(() => searchInput?.focus());
  }

  /** Esc 契约（R4）：有值 → 清空并【保持焦点】便于继续输入；无值 → 失焦退出搜索。 */
  function onSearchKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (filter.q) {
      filter = { ...filter, q: '' };
      return; // 清空后保持焦点
    }
    (event.currentTarget as HTMLInputElement).blur();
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

  /** 当前筛选结果的 id 列表：全选 / 取消全选的作用域，只有这里（被筛掉的不算）。 */
  function filteredIds(): string[] {
    return filtered.map((offer) => offer.id);
  }

  /** 全选 / 取消全选：只作用于当前筛选后的可见集合，不把被筛掉的记录选进来。 */
  function toggleSelectAll(): void {
    const ids = filteredIds();
    selected = allOfSelected(ids, selected) ? new Set() : selectAllOf(ids);
  }

  /** 取消选择：同时收起「更多…」菜单（否则菜单悬空在已消失的批量条上）。 */
  function clearBatchSelection(): void {
    batchMoreOpen = false;
    selected = new Set();
  }

  /** 从「更多…」菜单里触发一个标记类动作：先收起菜单再执行，避免动作后条卸载时菜单残留。 */
  function runBatchMore(fn: () => Promise<void>): void {
    batchMoreOpen = false;
    void fn();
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

  function openEdit(offer: Offer, section: 'access' | null = null): void {
    rememberTrigger();
    editing = offer;
    editingTab = 'single';
    editFocusSection = section;
    showEditor = true;
  }

  /** 凭证区块的「编辑接入方式」：关掉小票，打开编辑器并定位到「接入方式」。 */
  function openEditAccess(offer: Offer): void {
    closeReceipt();
    openEdit(offer, 'access');
  }

  /** 危险操作确认层：替代原生 window.confirm，初始焦点在「取消」，Esc 取消。 */
  function requestConfirm(dialog: {
    title: string;
    detail: string;
    confirmLabel: string;
    run: () => Promise<void>;
  }): void {
    confirmDialog = dialog;
  }

  function cancelConfirm(): void {
    confirmDialog = null;
  }

  async function runConfirm(): Promise<void> {
    const dialog = confirmDialog;
    if (!dialog) return;
    confirmDialog = null;
    await dialog.run();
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
    editFocusSection = null;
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
    requestConfirm({
      title: `删除「${offer.title}」？`,
      detail: '删除后 8 秒内可在底部提示里点「撤销」恢复。',
      confirmLabel: '删除',
      run: async () => {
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
    notify(batchDoneLabel('claimed', snapshots.length), {
      label: '撤销',
      run: async () => {
        await restoreOffers(snapshots);
      }
    });
  }

  /** 标记为未核实：清空核实时间（reviewDue 依据 verifiedAt 判定），批量整批可撤销。 */
  async function batchUnverify(): Promise<void> {
    const snapshots = selectedSnapshots();
    await batchSetVerified([...selected], '');
    selected = new Set();
    notify(batchDoneLabel('unverified', snapshots.length), {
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
    notify(batchDoneLabel('invalid', snapshots.length), {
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
    notify(batchDoneLabel('tagged', snapshots.length), {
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
    notify(batchDoneLabel('verified', snapshots.length), {
      label: '撤销',
      run: async () => {
        await restoreOffers(snapshots);
      }
    });
  }

  async function batchDelete(): Promise<void> {
    const count = selected.size;
    requestConfirm({
      title: `删除选中的 ${count} 笔记录？`,
      detail: '删除后 8 秒内可在底部提示里点「撤销」恢复。',
      confirmLabel: '删除',
      run: async () => {
        const snapshots = selectedSnapshots();
        await batchRemove([...selected]);
        selected = new Set();
        notify(batchDoneLabel('deleted', count), {
          label: '撤销',
          run: async () => {
            await restoreOffers(snapshots);
          }
        });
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

<div
  class="app"
  class:has-batchbar={batchBarVisible(selected) && !modalOpen}
  style="--batchbar-h: {batchbarH}px"
  inert={modalOpen}
  aria-hidden={modalOpen ? 'true' : undefined}
>
  {#if $appError}
    <div class="error-banner" role="alert">
      <span>{$appError}</span>
      <button class="btn ghost" on:click={clearError}>关闭</button>
    </div>
  {/if}

  <a class="skip-link" href="#main">跳到账页</a>

  <!-- 刊头（modern-ux-20261221 §3.1 ①）：标题 + 搜索 + ⋯ + 主按钮「记一笔」。
       同步 / 工具 / 导入导出 / 分册管理全部收进「⋯」→ 工具抽屉（四个 tab），入口一个不少。 -->
  <header class="app-header" class:scrolled>
    <div class="header-bar">
      <div class="app-title">
        <h1>赛博鸡蛋备忘录</h1>
        <span class="count">{countText}</span>
        <span class="day-stamp" title="今天（上海时区）">{today}</span>
      </div>
      <div class="header-actions">
        <button
          class="btn icon-more more-btn"
          aria-haspopup="dialog"
          title="更多：同步 · 工具 · 导入导出 · 分册管理 · 帮助"
          aria-label={moreLabel ?? '更多操作：同步 / 工具 / 导入导出 / 分册管理 / 帮助'}
          on:click={() => openDrawer('settings')}
        >
          <span class="more-glyph" aria-hidden="true">⋯</span>
          {#if $syncStatus.phase === 'syncing'}
            <span class="sync-dot syncing" aria-hidden="true"></span>
          {:else if $syncStatus.phase === 'error'}
            <span class="sync-dot error" aria-hidden="true"></span>
          {:else if $syncStatus.phase === 'ok'}
            <span class="sync-dot ok" aria-hidden="true"></span>
          {/if}
          {#if $syncStatus.pending > 0}
            <span class="pending-mark" aria-hidden="true"></span>
          {/if}
        </button>
        <button class="btn primary" bind:this={newBtn} on:click={() => openNew('single')}>记一笔</button>
      </div>
    </div>
    <!-- 检索 + 同步状态：桌面各占一行（.header-util 为 display:contents），
         ≤640 并为同一行，省掉一整行 44px 的纵向预算。 -->
    <div class="header-util">
      <div class="header-search" role="search">
        <svg class="search-ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
          <circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" stroke-width="1.5" />
          <path d="M10.2 10.2 13.6 13.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
        <input
          bind:this={searchInput}
          type="search"
          aria-label="检索记录"
          title="检索记录：平台 / 项目 / 标签 / 备注 / 链接 / 要求"
          placeholder={narrowScreen ? '搜索记录' : '搜索：平台 / 项目 / 标签 / 备注 / 链接 / 要求'}
          value={filter.q}
          on:input={(e) => (filter = { ...filter, q: (e.currentTarget as HTMLInputElement).value })}
          on:keydown={onSearchKeydown}
        />
        {#if filter.q.trim()}
          <button
            type="button"
            class="search-clear"
            aria-label="清除搜索"
            title="清除搜索（Esc）"
            on:click={() => clearSearch()}
          >×</button>
        {/if}
      </div>
      <button
        type="button"
        class="sync-line"
        aria-label={syncLineLabel}
        title="打开同步面板"
        on:click={() => openDrawer('sync')}
      >{syncLine}</button>
    </div>
  </header>

  <!-- 控件行（T10）：胶囊分册段控件 + 「筛选」开关，同一行；其余筛选面板按需展开。 -->
  <div class="controls-row">
    <ViewBar
      {filter}
      views={$savedViews}
      compact={$offers.length === 0}
      onApply={(next) => (filter = next)}
      onSave={() => void handleSaveView()}
      onDelete={(id) => void handleDeleteView(id)}
      onManage={() => openDrawer('views')}
    />

    <button
      type="button"
      class="btn filter-toggle-bar"
      class:on={filtersOpen}
      aria-expanded={filtersOpen}
      aria-controls="filter-panel"
      aria-label={conditions > 0 ? `筛选，已启用 ${conditions} 项条件` : undefined}
      on:click={() => (filtersOpen = !filtersOpen)}
    >
      <svg class="ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
        <path
          d="M2 3h12l-4.5 5.2V13l-3 1.4V8.2L2 3Z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linejoin="round"
        />
      </svg>
      <span>筛选</span>
      {#if conditions > 0}<span class="n">{conditions} 项</span>{/if}
    </button>
  </div>

  <!-- 桌面页边摘要：账簿正文旁的批注栏；移动端隐藏，不参与网格与 Tab 序 -->
  <aside class="summary-rail" aria-label="账簿摘要">
    <div class="rail-head">
      <span class="rail-kicker">账簿摘要</span>
      <strong class="rail-date">{today}</strong>
    </div>
    <div class="stat-row">
      <div class="stat"><span class="stat-n">{filtered.length}</span><span>当前记录</span></div>
      <div class="stat"><span class="stat-n">{claimableCount}</span><span>可领</span></div>
      <div class="stat"><span class="stat-n">{claimedCount}</span><span>已领</span></div>
    </div>
    <div class="rail-rule"></div>
    <p class="rail-line"><span>账页状态</span><b>{conditions > 0 ? `筛选 ${conditions} 项` : '全部记录'}</b></p>
    {#if conditions > 0}
      <p class="rail-summary">当前条件：{summaryText}</p>
    {/if}
    <p class="rail-note">{countText}。</p>
  </aside>

  {#if conditions > 0}
    <!-- 条件摘要常显在控件行下：面板收起时也能看到「为什么只剩这些」并一键清空（T5） -->
    <div class="filter-active">
      <span class="summary-text">当前条件：{summaryText}</span>
      <button type="button" class="link" on:click={() => (filter = defaultFilter())}>清空筛选</button>
    </div>
  {/if}

  <div class="filter-shell" id="filter-panel" class:open={filtersOpen}>
  <div class="toolbar">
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
  </div>

  {#if !dataReady}
    <!-- 加载中：0 个 CTA；role="status" 已隐含 polite，不再叠 aria-live（重复是噪音） -->
    <div class="ledger-note" role="status">
      <p class="note-lead">正在读账…</p>
    </div>
  {:else if $offers.length === 0}
    <!-- 首次使用：紧凑居中卡（1 行标题 + 1 行说明 + 2 个 CTA），不再铺半屏空行（T7） -->
    <div class="ledger-note">
      <div>
        <p class="note-lead">账页还是空的。</p>
        <p class="note-sub">新记的一笔会从 001 号开始排。</p>
      </div>
      <div class="note-actions">
        <button class="btn" on:click={() => openNew('paste')}>批量粘贴</button>
      </div>
      <p class="note-hint">或点右上角「记一笔」开始第一笔。</p>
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

  <!-- a11y（WCAG 4.1.3）：结果数变化播报。只在筛选/搜索签名变化时更新，翻页与勾选不重念。 -->
  <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{resultAnnounce}</span>

  <!-- 账页表头 / 合计 / 分页只在有记录时出现：0 条时不再渲染空骨架，
       整页只留一张空态卡，避免同屏两个「空」信号（R4-B）。 -->
  {#if filtered.length > 0}
    <div class="ledger-head" aria-hidden="true">
      <span class="num">#</span>
      <span>平台</span>
      <span>项目</span>
      <span class="num amount-col">额度</span>
      <span class="num">截止</span>
      <span class="num">状态</span>
    </div>
  {/if}

  {#if filtered.length > 0}
    <!-- 筛选 / 视图切换后结果淡入（T12）：{filterSig} 只在筛选变化时重建，勾选不重放动画 -->
    {#key filterSig}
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
    {/key}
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

  <!-- 合计行：合计 + 横向点线引到右对齐的值（行线弱化为浅线）；0 条时随骨架一起隐藏 -->
  {#if filtered.length > 0}
    <div class="ledger-total" aria-hidden="true">
      <span class="cell no"></span>
      <span class="cell"></span>
      <div class="cell total-line">
        <span class="total-label">合计</span>
        <span class="leader"></span>
        <span class="total-value">{`共 ${filtered.length} 笔`}</span>
      </div>
      <span class="cell"></span>
      <span class="cell"></span>
    </div>

    <!-- 页脚：页码 + 合计统计条，小票收尾；0 条时同样隐藏，空态只剩一张卡 -->
    <footer class="ledger-foot" bind:this={footEl}>
      <span class="foot-cell">第 {pageNo} 页 / 共 {pageTotal} 页</span>
      <span class="foot-cell">本页 {visibleOffers.length} 笔</span>
      <span class="foot-cell">可领 {claimableCount}</span>
      <span class="foot-cell">已领 {claimedCount}</span>
      <span class="foot-cell foot-right">打印于 {today}</span>
    </footer>
  {/if}

  <button class="fab" aria-label="记一笔" on:click={() => openNew('single')}>+</button>
</div>

{#if batchBarVisible(selected) && !modalOpen}
  <div
    class="batchbar"
    role="region"
    aria-label="批量操作"
    bind:clientHeight={batchbarH}
  >
    <span class="batch-count" role="status" aria-live="polite">
      <span class="count-full">{batchCountLabel(selectedCount(selected))}</span><span class="count-short" aria-hidden="true">已选 {selectedCount(selected)}</span>
    </span>
    <button
      class="btn ghost batch-selectall"
      title="只选当前筛选与分册下的记录，不含其它分册"
      on:click={toggleSelectAll}
    >
      <span class="sa-full">{selectAllLabel(filtered.length, allOfSelected(filteredIds(), selected))}</span><span class="sa-short" aria-hidden="true">{allOfSelected(filteredIds(), selected) ? '取消全选' : `全选 ${filtered.length}`}</span>
    </button>
    <div class="batch-more" bind:this={batchMoreEl}>
      <button
        type="button"
        class="btn batch-more-btn"
        aria-haspopup="true"
        aria-expanded={batchMoreOpen}
        aria-controls="batch-more-menu"
        title="更多批量操作：标记已领 / 未核实 / 已核实 / 失效 / 加标签"
        on:click={() => (batchMoreOpen = !batchMoreOpen)}
        bind:this={batchMoreBtn}
      >
        更多<span aria-hidden="true">…</span>
      </button>
      {#if batchMoreOpen}
        <div class="batch-more-menu" id="batch-more-menu" role="menu" aria-label="更多批量操作">
          <button
            type="button"
            role="menuitem"
            class="batch-more-item"
            on:click={() => runBatchMore(batchClaimSelected)}
          >标记已领</button>
          <button
            type="button"
            role="menuitem"
            class="batch-more-item"
            title="清除核实时间：记录会重新计为「未核实」并出现在待复核筛选里"
            on:click={() => runBatchMore(batchUnverify)}
          >标记未核实</button>
          <button
            type="button"
            role="menuitem"
            class="batch-more-item"
            on:click={() => runBatchMore(batchVerify)}
          >标记为已核实</button>
          <button
            type="button"
            role="menuitem"
            class="batch-more-item"
            on:click={() => runBatchMore(batchInvalid)}
          >标记失效</button>
          <button
            type="button"
            role="menuitem"
            class="batch-more-item"
            on:click={() => runBatchMore(batchTag)}
          >加标签</button>
        </div>
      {/if}
    </div>
    <span class="batch-spacer" aria-hidden="true"></span>
    <button class="btn danger batch-delete" on:click={() => void batchDelete()}>删除</button>
    <button
      class="btn ghost batch-clear"
      aria-label="取消选择"
      title="取消选择"
      on:click={clearBatchSelection}
    ><span aria-hidden="true">×</span></button>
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
      focusSection={editFocusSection}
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
        onEditAccess={(o: Offer) => openEditAccess(o)}
        onClaim={(o: Offer) => void claim(o)}
        onDelete={(o: Offer) => void remove(o)}
        onDuplicate={(o: Offer) => void duplicate(o)}
      />
    {/if}
  </div>
{/if}

{#if confirmDialog}
  <div class="confirm-backdrop" role="presentation" on:click|self={cancelConfirm}>
    <div
      class="confirm-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-detail"
      tabindex="-1"
      use:focusTrap={{ onEscape: cancelConfirm }}
    >
      <h2 id="confirm-dialog-title">{confirmDialog.title}</h2>
      <p id="confirm-dialog-detail">{confirmDialog.detail}</p>
      <div class="close-confirm-actions">
        <button class="btn ghost" data-autofocus on:click={cancelConfirm}>取消</button>
        <button class="btn danger" on:click={() => void runConfirm()}>{confirmDialog.confirmLabel}</button>
      </div>
    </div>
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
