<script lang="ts">
  import { onDestroy } from 'svelte';
  import { diffDays } from '../lib/dates';
  import { highlight } from '../lib/highlight';
  import { formatAmount, CLAIM_LABELS, HOLDING_LABELS, label } from '../lib/labels';
  import { canUseInCode, claimState, clientOnly, earliestDeadline, holdingState, remainingTotal, reviewDue } from '../lib/status';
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
  $: deadline = earliestDeadline(offer);
  $: remainingDays = deadline ? diffDays(today, deadline) : null;
  $: firstGrant = offer.grants[0];
  $: extraGrants = offer.grants.length > 1 ? ` +${offer.grants.length - 1}笔` : '';
  $: remaining = remainingTotal(offer);
  $: api = canUseInCode(offer);
  $: onlyClient = clientOnly(offer);
  $: reviewDueFlag = reviewDue(offer, today);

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

  function deadlineText(): string {
    if (!deadline || remainingDays === null) return '无期限';
    if (remainingDays < 0) return `已过期 ${Math.abs(remainingDays)} 天`;
    if (remainingDays === 0) return '今天截止';
    return `剩 ${remainingDays} 天`;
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
          on:click|stopPropagation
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
        {#if holding !== 'none'}
          <span>{HOLDING_LABELS[holding]}</span>
          <span class="sep">·</span>
        {/if}
        <span class="asset">{label(offer.assetType)}</span>
        {#if offer.priority === 1 || offer.priority === 2}
          <span class="badge" class:warn={offer.priority === 1} class:bad={offer.priority === 2}>
            {offer.priority === 2 ? '重要' : '关注'}
          </span>
        {/if}
        {#if reviewDueFlag}
          <span class="badge warn review" title="超过 30 天未核实">待复核</span>
        {/if}
        {#if api}
          <span class="badge api">API</span>
        {:else if onlyClient}
          <span class="badge">客户端</span>
        {/if}
        {#each offer.tags.slice(0, 3) as tag}
          <span class="badge">{tag}</span>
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

  <div class="cell deadline" class:due-soon={remainingDays !== null && remainingDays >= 0 && remainingDays <= 7} class:overdue={remainingDays !== null && remainingDays < 0}>
    {deadlineText()}
  </div>

  <div class="cell status">
    {#if stampText}
      <span class="stamp" class:round={stampRound} class:grey={stampGrey}>{stampText}</span>
    {:else}
      <span class="status-text">{CLAIM_LABELS[claim]}</span>
    {/if}
  </div>
</div>
