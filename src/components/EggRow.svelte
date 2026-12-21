<script lang="ts">
  import { onDestroy } from 'svelte';
  import { diffDays } from '../lib/dates';
  import { highlight } from '../lib/highlight';
  import { formatAmount, CLAIM_LABELS } from '../lib/labels';
  import { canUseInCode, checkpointShortText, claimState, clientOnly, holdingState, nextCheckpoint, remainingTotal, reviewDue } from '../lib/status';
  import type { Offer } from '../lib/types';

  export let offer: Offer;
  export let today: string;
  export let onOpen: (offer: Offer) => void;
  export let onClaim: (offer: Offer) => void;
  export let onDelete: (offer: Offer) => void;
  export let selectable = false;
  export let selected = false;
  export let onSelect: (offer: Offer) => void = () => {};
  export let query = '';
  /** 账页行号（从 1 开始）；0 表示不编号。 */
  export let line = 0;

  $: claim = claimState(offer, today);
  $: holding = holdingState(offer, today);
  $: checkpoint = nextCheckpoint(offer, today);
  $: remainingDays = checkpoint.date ? diffDays(today, checkpoint.date) : null;
  $: deadlineKind =
    checkpoint.kind === 'claim' || checkpoint.kind === 'usage' || checkpoint.kind === 'grant';
  $: dueSoon = deadlineKind && remainingDays !== null && remainingDays >= 0 && remainingDays <= 7;
  $: overdue =
    checkpoint.kind === 'closed' || (deadlineKind && remainingDays !== null && remainingDays < 0);
  $: firstGrant = offer.grants[0];
  $: extraGrants = offer.grants.length > 1 ? ` +${offer.grants.length - 1}笔` : '';
  $: remaining = remainingTotal(offer);
  $: api = canUseInCode(offer);
  $: onlyClient = clientOnly(offer);
  $: reviewDueFlag = reviewDue(offer, today);

  /* 行内 badge 预算上限 2 枚，按优先级填空（Phase 2 §8.2）：
     ① 重要 / 关注（优先级的唯一非颜色编码载体，必须保留文字）
     ② 待复核（时间派生，能解释「为什么这条在这里」）
     ③ API / 客户端（只在 ≥769 且 ①② 缺位时占位，由 .meta-desk 在窄屏隐藏）
     ④ 标签、持有、类型 一律进凭证（行内不重复，避免 5 个框挤一行）
     不补「+N」计数——那只会再加一个噪音框。 */
  type RowBadge = { text: string; tone: string; title?: string; desk?: boolean };
  function rowBadges(
    priority: number,
    needsReview: boolean,
    hasApi: boolean,
    clientOnlyFlag: boolean
  ): RowBadge[] {
    const list: RowBadge[] = [];
    if (priority === 1 || priority === 2) {
      list.push({ text: priority === 2 ? '重要' : '关注', tone: priority === 1 ? 'warn' : 'bad' });
    }
    if (needsReview) list.push({ text: '待复核', tone: 'warn review', title: '超过 30 天未核实' });
    if (hasApi) list.push({ text: 'API', tone: 'api', desk: true });
    else if (clientOnlyFlag) list.push({ text: '客户端', tone: '', desk: true });
    return list.slice(0, 2);
  }
  // 把依赖显式写进 `$:`，否则编译器看不到函数内部的 offer.priority 等依赖。
  $: badges = rowBadges(offer.priority, reviewDueFlag, api, onlyClient);

  /* 主状态印章：已领（方章）/ 可领（圆戳）/ 逾期 / 失效（灰章）。
     not_started 等其余主状态不盖章，只在状态列给行内小字。 */
  $: stampText =
    claim === 'invalid'
      ? '失效'
      : holding === 'expired'
        ? '逾期'
        : claim === 'claimed' || claim === 'auto'
          ? '已领'
          : claim === 'open'
            ? '可领'
            : '';
  $: stampGrey = claim === 'invalid' || holding === 'expired';
  $: stampRound = claim === 'open';

  let touchStart: { x: number; y: number } | null = null;
  let suppressClick = false;
  let suppressTimer: ReturnType<typeof setTimeout> | undefined;

  // 组件销毁后不再写已失效实例的闭包变量。
  onDestroy(() => {
    if (suppressTimer) clearTimeout(suppressTimer);
  });

  function onTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1) return;
    touchStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  }

  function onTouchEnd(event: TouchEvent): void {
    if (!touchStart) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - touchStart.x;
    const dy = touch.clientY - touchStart.y;
    touchStart = null;
    if (Math.abs(dx) < 60 || Math.abs(dy) > 40) return;

    suppressClick = true;
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = setTimeout(() => (suppressClick = false), 300);
    if (dx < 0) {
      if (claim === 'open' || claim === 'not_started') onClaim(offer);
    } else {
      onDelete(offer);
    }
  }

</script>

<div
  class="row"
  class:selected
  class:p1={offer.priority === 1}
  class:p2={offer.priority === 2}
  role="presentation"
  on:touchstart={onTouchStart}
  on:touchend={onTouchEnd}
>
  <span class="cell no" aria-hidden="true">{line > 0 ? String(line).padStart(3, '0') : ''}</span>

  <div class="cell platform">
    {#if selectable}
      <span class="pick">
        <input
          type="checkbox"
          checked={selected}

          on:change={() => onSelect(offer)}
          aria-label="选择这条记录"
        />
      </span>
    {/if}
    <span class="provider">{@html highlight(offer.providerLabel || offer.provider, query)}</span>
  </div>

  <div class="cell project">
    <div class="project-main">
      <button
        class="row-link"
        title="打开凭证"
        on:click|stopPropagation={() => onOpen(offer)}
      >{@html highlight(offer.title, query)}</button>
      <div class="meta">
        {#each badges as badge (badge.text)}
          <span
            class="badge {badge.tone} {badge.desk ? 'meta-desk' : ''}"
            class:warn={badge.tone.includes('warn')}
            class:bad={badge.tone === 'bad'}
            title={badge.title}
          >{badge.text}</span>
        {/each}
      </div>
    </div>
    <!-- 横向引导点线：把项目引到额度，账簿语汇，行内不留大片空白 -->
    <span class="leader" aria-hidden="true"></span>
    <div class="amount">
      {#if firstGrant}
        {formatAmount(firstGrant)}{extraGrants}
        {#if remaining !== null}
          <span class="amount-remaining">余 {remaining}</span>
        {/if}
      {:else}
        —
      {/if}
    </div>
  </div>

  <div class="cell deadline" class:due-soon={dueSoon} class:overdue={overdue}>
    {checkpointShortText(checkpoint, today)}
  </div>

  <div class="cell status">
    {#if stampText}
      <span class="stamp" class:round={stampRound} class:grey={stampGrey}>{stampText}</span>
    {:else}
      <span class="status-text">{CLAIM_LABELS[claim]}</span>
    {/if}
  </div>
</div>
