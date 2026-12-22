<script lang="ts">
  import { onMount, tick } from 'svelte';
  import DateStamp from './DateStamp.svelte';
  import { saveOffer } from '../lib/store';
  import { focusTrap } from '../lib/modal';
  import { canonicalProvider } from '../lib/providers';
  import {
    forgetPlatform,
    recallPlatform,
    rememberPlatform,
    type RetainedPlatform
  } from '../lib/editor-context';
import { windowIssue } from '../lib/dates';
  import {
    ACCESS_CHANNELS,
    ACQUISITION_LABELS,
    API_COMPATS,
    ASSET_TYPES,
    CADENCES,
    CREDENTIALS,
    ELIGIBILITIES,
    OFFER_STATUSES,
    RESET_CYCLES,
    UNITS,
    label
  } from '../lib/labels';
  import type {
    AccessChannel,
    AcquisitionMode,
    Eligibility,
    Offer,
    ResetCycle
  } from '../lib/types';

  export let offer: Offer;
  export let onClose: () => void;
  export let onSaved: () => void;
  /** 批量粘贴并入记账表单（宪章 §8）：同一弹层两个标签。 */
  export let initialTab: 'single' | 'paste' = 'single';
  /** 打开时定位到某个区块（凭证区块的「编辑接入方式」直达「接入方式」）。 */
  export let focusSection: 'access' | null = null;
  export let pasteItems: Offer[] = [];
  export let today = '';
  export let onNotify: (
    message: string,
    undo?: { label: string; run: () => Promise<void> }
  ) => void = () => {};

  let tab: 'single' | 'paste' = initialTab;

  /** 批量粘贴面板按需异步载入：它只在切到「批量粘贴」时才需要，拆成独立 chunk
   *  不进首屏主包（构建产物会被 Service Worker 的 SHELL 预缓存，离线仍可用）。 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pastePanel: any = null;
  let pasteError = '';

  async function ensurePastePanel(): Promise<void> {
    if (pastePanel) return;
    try {
      pastePanel = (await import('./PasteImport.svelte')).default;
    } catch (e) {
      pasteError = e instanceof Error ? e.message : String(e);
    }
  }

  $: if (tab === 'paste') void ensurePastePanel();

  /** 「编辑接入方式」进入：展开并滚动到「接入方式」区块，缓一拍再聚焦首个控件，
   *  避免被外层 focusTrap 的初始聚焦（宏任务）盖回去。 */
  onMount(() => {
    if (!focusSection) return;
    // 「接入方式」在「更多信息」折叠区内：先展开折叠，再等一拍让它真正进入 DOM。
    showMore = true;
    void tick().then(() => {
      const root = document.querySelector('.modal.editor');
      const section = root?.querySelector<HTMLDetailsElement>(`[data-section="${focusSection}"]`);
      if (!section) return;
      section.open = true;
      section.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const control = section.querySelector<HTMLElement>('input, select, textarea, button');
      if (control) setTimeout(() => control.focus({ preventScroll: true }), 80);
    });
  });

  function normalize(input: Offer): Offer {
    const draft = structuredClone(input);
    draft.eligibility = draft.eligibility ?? ['general'];
    draft.tags = draft.tags ?? [];
    draft.claimWindow = draft.claimWindow ?? {};
    draft.availability = draft.availability ?? {};
    draft.access = draft.access ?? { channels: [] };
    draft.access.channels = draft.access.channels ?? [];
    draft.access.credential = draft.access.credential ?? 'none';
    draft.access.apiCompat = draft.access.apiCompat ?? 'none';
    draft.quantity = draft.quantity ?? { total: 0, used: 0 };
    draft.grants = (draft.grants.length > 0
      ? draft.grants
      : [{ unit: 'usd' as const, amount: 0, scope: 'total' as const }]
    ).map((g) => ({ ...g, reset: g.reset ?? { cycle: 'none' as const } }));
    return draft;
  }

  const isNew = !offer.id;
  /** 分册 / 视图签名：取自 URL 的筛选 hash，用作「连记上下文」的隔离 key（切分册不沿用）。 */
  const viewKey = typeof location !== 'undefined' ? location.hash : '';

  let draft = normalize(offer);
  /** 连记沿用：新开一笔且上一笔在同一分册保存过平台时，回填 slug + 展示名并给轻量提示。 */
  const carried: RetainedPlatform | null = isNew ? recallPlatform(viewKey) : null;
  if (carried) {
    draft.provider = carried.provider;
    draft.providerLabel = carried.providerLabel;
  }
  let claimWindow = draft.claimWindow ?? {};
  let availability = draft.availability ?? {};
  const modes: AcquisitionMode[] = ['none', 'auto', 'manual', 'code', 'apply', 'recharge', 'invite'];
  let quantity = draft.quantity ?? { total: 0, used: 0 };
  let cost = draft.acquisition.cost ?? { amount: 0, unit: 'cny' as const };
  let tagText = draft.tags.join(', ');
  let error = '';
  let saving = false;
  let confirming = false;
  let confirmKeepBtn: HTMLButtonElement | null = null;
  let confirmEl: HTMLElement | null = null;
  let errorEl: HTMLElement | null = null;
  /** 确认条出现前聚焦的控件：取消确认条时把焦点送回去（否则会掉到 body）。 */
  let confirmReturnFocus: HTMLElement | null = null;

  /** 「更多信息（选填）」是否展开：新开一笔默认收起（只露必填，降视觉劝退）；
   *  编辑既有记录默认展开（不藏字段，编辑流程保持原样）。
   *  收起时用 {#if} 真正不渲染——不是只把 aria-expanded 置 false 却仍撑高。 */
  let showMore = !isNew;
  /** 连记沿用的轻量提示是否还在；点「清空」后隐藏并清空平台框。 */
  let carriedNotice = carried !== null;
  const carriedLabel = carried?.providerLabel || carried?.provider || '';

  /** 「清空」：清掉沿用的平台 slug / 展示名，并忘掉内存上下文，回到空表单。 */
  function clearCarried(): void {
    draft.provider = '';
    draft.providerLabel = '';
    carriedNotice = false;
    forgetPlatform();
  }

  /** 表单当前值的快照：脏检查用，避免误触遮罩 / Esc 丢掉已填内容（B-11）。 */
  function snapshotForm(): string {
    return JSON.stringify({
      draft,
      quantity: quantity.total > 0 ? quantity : undefined,
      cost,
      tags: tagText
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
    });
  }
  const initialSnapshot = snapshotForm();

  function isDirty(): boolean {
    return snapshotForm() !== initialSnapshot;
  }

  function requestClose(): void {
    if (!isDirty()) {
      // 关闭 / 取消（非保存退出）：不保留连记上下文，避免把半成品平台带进下一笔。
      forgetPlatform();
      onClose();
      return;
    }
    if (!confirming) {
      const active = document.activeElement;
      confirmReturnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    confirming = true;
    void tick().then(() => confirmKeepBtn?.focus());
  }

  /** 关掉确认条（继续编辑 / 再按一次 Esc）：焦点送回触发它的表单控件。 */
  function cancelConfirm(): void {
    confirming = false;
    const target = confirmReturnFocus;
    confirmReturnFocus = null;
    void tick().then(() => target?.focus());
  }

  function closeBackdrop(): void {
    if (confirming) return;
    requestClose();
  }

  function escapeClose(): void {
    if (confirming) {
      cancelConfirm();
      return;
    }
    requestClose();
  }

  /** 确认条显示时 Tab 只在两个按钮里循环，不让焦点跑到确认条背后的字段上。 */
  function trapConfirmTab(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || !confirmEl) return;
    const buttons = Array.from(confirmEl.querySelectorAll<HTMLElement>('button'));
    if (buttons.length === 0) return;
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    const active = document.activeElement;
    if (!(active instanceof Node) || !confirmEl.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
    // 外层 focusTrap 也在听 Tab：这里处理完就不要再让它按新的 activeElement 再跳一次。
    event.stopPropagation();
  }

  function discardAndClose(): void {
    confirming = false;
    confirmReturnFocus = null;
    // 放弃修改 = 取消退出：同样不保留连记上下文。
    forgetPlatform();
    onClose();
  }

  function showError(message: string): void {
    error = message;
    void tick().then(() => errorEl?.focus());
  }

  function toggleEligibility(value: Eligibility): void {
    draft.eligibility = draft.eligibility.includes(value)
      ? draft.eligibility.filter((v) => v !== value)
      : [...draft.eligibility, value];
  }

  function toggleChannel(value: AccessChannel): void {
    draft.access.channels = draft.access.channels.includes(value)
      ? draft.access.channels.filter((v) => v !== value)
      : [...draft.access.channels, value];
  }

  function onModeChange(mode: AcquisitionMode): void {
    draft.acquisition.mode = mode;
    if (mode === 'manual' && !draft.acquisition.cadence) draft.acquisition.cadence = 'once';
    if (mode === 'recharge' && !draft.acquisition.cost) draft.acquisition.cost = { amount: 0, unit: 'cny' };
    if (mode === 'none') draft.status = 'available';
  }

  function addGrant(): void {
    draft.grants = [...draft.grants, { unit: 'usd', amount: 0, scope: 'total', reset: { cycle: 'none' } }];
  }

  function removeGrant(index: number): void {
    draft.grants = draft.grants.filter((_, i) => i !== index);
  }

  function setReset(index: number, cycle: ResetCycle): void {
    draft.grants = draft.grants.map((g, i) =>
      i === index ? { ...g, reset: { cycle, anchor: g.reset?.anchor } } : g
    );
  }

  async function submit(): Promise<void> {
    // 忙碌中走 aria-disabled（不是 disabled）：焦点留在按钮上，重复点击由这行早退拦住。
    if (saving) return;
    error = '';
    // 先归一化再校验：中文/纯符号输入归一后是空串，必须拦下，否则会存成空平台，
    // 让去重键退化成「|标题|截止日」而把不同平台误判为重复。
    draft.provider = canonicalProvider(draft.provider);
    if (!draft.provider) {
      showError('平台需英文 slug（中文名请填「平台显示名」）');
      return;
    }
    if (!draft.title.trim()) {
      showError('平台与标题必填');
      return;
    }
    if (draft.acquisition.mode === 'manual' && !draft.acquisition.cadence) {
      draft.acquisition.cadence = 'once';
    }
    if (draft.acquisition.mode === 'code' && !draft.acquisition.code?.trim()) {
      showError('兑换码模式需要填写券码');
      return;
    }
    if (draft.acquisition.mode === 'recharge' && cost.amount <= 0) {
      showError('充值模式需要填写成本');
      return;
    }
    for (const g of draft.grants) {
      // 清空数字框时 bind:value 给的是 null，不能用 `=== undefined` 判断，否则会存成空额度。
      if (!g.unlimited && (typeof g.amount !== 'number' || Number.isNaN(g.amount))) {
        showError('额度需要填写数量，或勾选「无限」');
        return;
      }
    }
    if (draft.access.channels.includes('api') && draft.access.credential === 'account') {
      draft.access.credential = 'api_key';
    }

    draft.tags = tagText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    draft.quantity = quantity.total > 0 ? quantity : undefined;
    draft.claimWindow = claimWindow;
    draft.availability = availability;
    if (draft.acquisition.mode === 'recharge') draft.acquisition.cost = cost;
    if (draft.acquisition.mode === 'none') draft.status = 'available';
    const windowError =
      windowIssue(claimWindow?.start, claimWindow?.end) ??
      windowIssue(availability?.start, availability?.end);
    if (windowError) {
      showError(windowError);
      return;
    }

    saving = true;
    try {
      await saveOffer(draft);
      // 保存成功才记住平台，供「连记」下一笔沿用（同一分册内）。
      rememberPlatform(draft.provider, draft.providerLabel ?? '', viewKey);
      carriedNotice = false;
      onSaved();
    } catch (e) {
      showError(e instanceof Error ? e.message : String(e));
    } finally {
      saving = false;
    }
  }
</script>

  <div class="modal-backdrop" role="presentation" on:click|self={closeBackdrop}>
  <div
    class="modal editor"
    role="dialog"
    aria-modal="true"
    aria-label="记账"
    tabindex="-1"
    data-autofocus
    use:focusTrap={{ onEscape: escapeClose }}
  >
    <div class="sheet">
      <div class="modal-header">
        <div class="editor-title">
          <h2>记账</h2>
          <span class="editor-stamp">{isNew ? '新增一笔' : '编辑这笔'} · 记录日 {today}</span>
        </div>
        <button class="btn ghost" on:click={requestClose}>关闭</button>
      </div>

      <div class="editor-tabs">
        <button
          class:on={tab === 'single'}
          aria-current={tab === 'single' ? 'true' : undefined}
          on:click={() => (tab = 'single')}
        >
          {isNew ? '新增一笔' : '编辑这笔'}
        </button>
        <button
          class:on={tab === 'paste'}
          aria-current={tab === 'paste' ? 'true' : undefined}
          on:click={() => (tab = 'paste')}
        >批量粘贴</button>
      </div>

      {#if tab === 'paste'}
        {#if pastePanel}
          <svelte:component this={pastePanel} items={pasteItems} {today} {onClose} onDone={onNotify} />
        {:else if pasteError}
          <p class="error" role="alert">{pasteError}</p>
        {:else}
          <p class="hint">正在载入…</p>
        {/if}
      {:else}
        {#if carriedNotice}
          <div class="carry-banner" role="status">
            <span class="carry-text">沿用上次平台：<strong>{carriedLabel}</strong></span>
            <button type="button" class="link carry-clear" on:click={clearCarried}>清空</button>
          </div>
        {/if}

        <details class="section" open>
          <summary>
            <span class="no">01</span>
            <span class="t">基本信息</span>
            <span class="dots"></span>
            <span class="fold" aria-hidden="true"></span>
          </summary>
          <label class="entry">
            <span class="k">平台（slug）*</span>
            <span class="v"><input bind:value={draft.provider} required aria-required="true" placeholder="wiro" /></span>
          </label>
          <label class="entry">
            <span class="k">标题 *</span>
            <span class="v"><input bind:value={draft.title} required aria-required="true" placeholder="学生 $200 额度" /></span>
          </label>
          <p class="entry-hint more-only-hint">填好平台和标题就能保存；类型、额度、时限等都在下面「更多信息」里，按需展开。</p>
        </details>

        <button
          type="button"
          class="more-toggle"
          aria-expanded={showMore}
          aria-controls="editor-more"
          on:click={() => (showMore = !showMore)}
        >
          <span class="fold" aria-hidden="true">{showMore ? '−' : '+'}</span>
          <span class="more-toggle-t">更多信息</span>
          <span class="dots"></span>
          <span class="more-toggle-sub">可选：资格 / 时限 / 额度 / 接入方式 / 备注</span>
        </button>

        {#if showMore}
          <div id="editor-more" class="more-body">
            <label class="entry">
              <span class="k">平台展示名</span>
              <span class="v"><input bind:value={draft.providerLabel} placeholder="Wiro" /></span>
            </label>
            <label class="entry">
              <span class="k">类型</span>
              <span class="v">
                <select bind:value={draft.assetType}>
                  {#each ASSET_TYPES as value}
                    <option value={value}>{label(value)}</option>
                  {/each}
                </select>
              </span>
            </label>
            <label class="entry">
              <span class="k">状态</span>
              <span class="v">
                <select bind:value={draft.status}>
                  {#each OFFER_STATUSES as value}
                    <option value={value}>{label(value)}</option>
                  {/each}
                </select>
              </span>
            </label>
            <label class="entry">
              <span class="k">优先级</span>
              <span class="v">
                <select bind:value={draft.priority}>
                  <option value={0}>普通</option>
                  <option value={1}>关注</option>
                  <option value={2}>重要</option>
                </select>
              </span>
            </label>

        <details class="section">
          <summary>
            <span class="no">02</span>
            <span class="t">资格</span>
            <span class="dots"></span>
            <span class="fold" aria-hidden="true"></span>
          </summary>
          <div class="entry">
            <span class="k">资格</span>
            <span class="v checks">
              {#each ELIGIBILITIES as value}
                <label>
                  <input
                    type="checkbox"
                    checked={draft.eligibility.includes(value)}
                    on:change={() => toggleEligibility(value)}
                  />
                  {label(value)}
                </label>
              {/each}
            </span>
          </div>
        </details>

        <details class="section">
          <summary>
            <span class="no">03</span>
            <span class="t">获取方式与时限</span>
            <span class="dots"></span>
            <span class="fold" aria-hidden="true"></span>
          </summary>
          <label class="entry">
            <span class="k">怎么拿</span>
            <span class="v">
              <select
                value={draft.acquisition.mode}
                on:change={(e) => onModeChange((e.currentTarget as HTMLSelectElement).value as AcquisitionMode)}
              >
                {#each modes as mode}
                  <option value={mode}>{ACQUISITION_LABELS[mode]}</option>
                {/each}
              </select>
            </span>
          </label>

          {#if draft.acquisition.mode === 'manual'}
            <label class="entry">
              <span class="k">领取节奏</span>
              <span class="v">
                <select bind:value={draft.acquisition.cadence}>
                  {#each CADENCES as c}
                    <option value={c}>{label(c)}</option>
                  {/each}
                </select>
              </span>
            </label>
          {/if}

          {#if draft.acquisition.mode === 'code'}
            <label class="entry">
              <span class="k">券码 / 兑换码</span>
              <span class="v"><input bind:value={draft.acquisition.code} placeholder="默认打码，导出 CSV 不包含" /></span>
            </label>
          {/if}

          {#if draft.acquisition.mode === 'recharge'}
            <label class="entry">
              <span class="k">获取成本</span>
              <span class="v"><input type="number" min="0" step="0.01" bind:value={cost.amount} /></span>
            </label>
            <label class="entry">
              <span class="k">成本币种</span>
              <span class="v">
                <select bind:value={cost.unit}>
                  <option value="cny">CNY</option>
                  <option value="usd">USD</option>
                </select>
              </span>
            </label>
          {/if}

          <label class="entry">
            <span class="k" title="领取窗口从这天开始（可选，留空表示不限开始）">领取开始</span>
            <span class="v"><DateStamp bind:value={claimWindow.start} {today} /></span>
          </label>
          <label class="entry entry-date">
            <span class="k">最晚什么时候必须领<span class="sub">（领取截止）</span></span>
            <span class="v"><DateStamp bind:value={claimWindow.end} {today} /></span>
            <span class="entry-hint">例：2026-12-31，过了这天就领不到了；留空表示常年可领</span>
          </label>

          {#if draft.acquisition.mode === 'none'}
            <label class="entry">
              <span class="k" title="免费额度从这天开始生效（可选）">免费开始</span>
              <span class="v"><DateStamp bind:value={availability.start} {today} /></span>
            </label>
            <label class="entry">
              <span class="k" title="免费额度到这天结束（可选）">免费结束</span>
              <span class="v"><DateStamp bind:value={availability.end} {today} /></span>
            </label>
          {/if}

          <label class="entry entry-date">
            <span class="k">额度什么时候过期<span class="sub">（使用截止）</span></span>
            <span class="v"><DateStamp bind:value={draft.usageDeadline} {today} /></span>
            <span class="entry-hint">例：2026-12-31，过了这天额度作废；与下面「到期日」二选一即可</span>
          </label>
          <label class="entry">
            <span class="k" title="实际领取 / 到账那天，用于推算「领取后有效天数」的到期日">领取日期</span>
            <span class="v"><DateStamp bind:value={draft.claimedAt} {today} /></span>
          </label>
          <label class="entry">
            <span class="k" title="上次核实这条信息为真的日期（超过 30 天会提示未核实）">核实时点</span>
            <span class="v"><DateStamp bind:value={draft.verifiedAt} {today} /></span>
          </label>
        </details>

        <details class="section" open>
          <summary>
            <span class="no">04</span>
            <span class="t">额度（可多条）</span>
            <span class="dots"></span>
            <span class="fold" aria-hidden="true"></span>
          </summary>
          {#each draft.grants as grant, index}
            <div class="grant">
              <div class="grant-head">
                <span class="grant-no">第 {index + 1} 笔</span>
                <span class="dots"></span>
                {#if draft.grants.length > 1}
                  <button class="link danger" on:click={() => removeGrant(index)}>移除这条额度</button>
                {/if}
              </div>
              <label class="entry">
                <span class="k">单位</span>
                <span class="v">
                  <select bind:value={grant.unit}>
                    {#each UNITS as u}
                      <option value={u}>{label(u)}</option>
                    {/each}
                  </select>
                </span>
              </label>
              <label class="entry">
                <span class="k">数量</span>
                <span class="v"><input type="number" step="any" bind:value={grant.amount} disabled={grant.unlimited} /></span>
              </label>
              <div class="entry">
                <span class="k">无限（限速）</span>
                <span class="v">
                  <label class="check">
                    <input type="checkbox" bind:checked={grant.unlimited} />
                    无限
                  </label>
                </span>
              </div>
              <label class="entry">
                <span class="k">作用域</span>
                <span class="v">
                  <select bind:value={grant.scope}>
                    <option value="total">总额</option>
                    <option value="per_cycle">每周期</option>
                  </select>
                </span>
              </label>
              <label class="entry">
                <span class="k">重置</span>
                <span class="v">
                  <select
                    value={grant.reset?.cycle ?? 'none'}
                    on:change={(e) => setReset(index, (e.currentTarget as HTMLSelectElement).value as ResetCycle)}
                  >
                    {#each RESET_CYCLES as c}
                      <option value={c}>{label(c)}</option>
                    {/each}
                  </select>
                </span>
              </label>
              <label class="entry entry-date">
                <span class="k">什么时候过期<span class="sub">（到期日）</span></span>
                <span class="v"><DateStamp bind:value={grant.validUntil} {today} /></span>
                <span class="entry-hint">例：2026-12-31，这份额度用到这天为止</span>
              </label>
              <label class="entry">
                <span class="k" title="领取后多少天到期（不填到期日时用它按领取日期推算）">领取后有效天数</span>
                <span class="v"><input type="number" min="0" bind:value={grant.validDays} /></span>
              </label>
              <label class="entry">
                <span class="k">剩余量（手动）</span>
                <span class="v"><input type="number" step="any" bind:value={grant.remaining} /></span>
              </label>
              <label class="entry">
                <span class="k" title="额度从这天开始生效（可选）">生效日</span>
                <span class="v"><DateStamp bind:value={grant.validFrom} {today} /></span>
              </label>
            </div>
          {/each}
          <button class="btn" on:click={addGrant}>+ 添加额度</button>

          <label class="entry">
            <span class="k">张数 / 次数</span>
            <span class="v"><input type="number" min="0" bind:value={quantity.total} /></span>
          </label>
          <label class="entry">
            <span class="k">已用</span>
            <span class="v"><input type="number" min="0" bind:value={quantity.used} /></span>
          </label>
        </details>

        <details class="section" data-section="access" open={focusSection === 'access'}>
          <summary>
            <span class="no">05</span>
            <span class="t">接入方式</span>
            <span class="dots"></span>
            <span class="fold" aria-hidden="true"></span>
          </summary>
          <div class="entry">
            <span class="k">渠道</span>
            <span class="v checks">
              {#each ACCESS_CHANNELS as channel}
                <label>
                  <input
                    type="checkbox"
                    checked={draft.access.channels.includes(channel)}
                    on:change={() => toggleChannel(channel)}
                  />
                  {label(channel)}
                </label>
              {/each}
            </span>
          </div>
          <label class="entry">
            <span class="k">API 兼容</span>
            <span class="v">
              <select bind:value={draft.access.apiCompat}>
                {#each API_COMPATS as compat}
                  <option value={compat}>{label(compat)}</option>
                {/each}
              </select>
            </span>
          </label>
          <label class="entry">
            <span class="k">凭证类型</span>
            <span class="v">
              <select bind:value={draft.access.credential}>
                {#each CREDENTIALS as credential}
                  <option value={credential}>{label(credential)}</option>
                {/each}
              </select>
            </span>
          </label>
          <label class="entry">
            <span class="k">Base URL（不存密钥）</span>
            <span class="v"><input bind:value={draft.access.baseUrl} placeholder="https://api.example.com/v1" /></span>
          </label>
        </details>

        <details class="section">
          <summary>
            <span class="no">06</span>
            <span class="t">备注与链接</span>
            <span class="dots"></span>
            <span class="fold" aria-hidden="true"></span>
          </summary>
          <label class="entry">
            <span class="k">标签（逗号分隔）</span>
            <span class="v"><input bind:value={tagText} placeholder="限时, 学生, 官方" /></span>
          </label>
          <label class="entry block">
            <span class="k">备注</span>
            <span class="v"><textarea bind:value={draft.notes}></textarea></span>
          </label>
          <label class="entry">
            <span class="k">领取链接</span>
            <span class="v"><input bind:value={draft.claimUrl} placeholder="https://" /></span>
          </label>
          <label class="entry">
            <span class="k">来源链接</span>
            <span class="v"><input bind:value={draft.sourceUrl} placeholder="https://" /></span>
          </label>
        </details>
          </div>
        {/if}

        {#if error}
          <p class="error" bind:this={errorEl} role="alert" tabindex="-1">{error}</p>
        {/if}

        <div class="modal-footer">
          <button class="btn ghost" on:click={requestClose}>关闭</button>
          <button
            class="btn stamp-btn"
            aria-disabled={saving ? 'true' : undefined}
            aria-busy={saving ? 'true' : undefined}
            on:click={submit}
          >{saving ? '保存中…' : '保存'}</button>
        </div>
      {/if}

      {#if confirming}
        <div
          class="close-confirm"
          role="alertdialog"
          aria-labelledby="close-confirm-title"
          bind:this={confirmEl}
          tabindex="-1"
          on:keydown={trapConfirmTab}
        >
          <p id="close-confirm-title">放弃未保存的修改？</p>
          <div class="close-confirm-actions">
            <button class="btn ghost" bind:this={confirmKeepBtn} on:click={cancelConfirm}>继续编辑</button>
            <button class="btn danger" on:click={discardAndClose}>放弃修改</button>
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>
