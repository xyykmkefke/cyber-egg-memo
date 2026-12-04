<script lang="ts">
  import { onDestroy } from 'svelte';
  import { diffDays } from '../lib/dates';
  import { highlight } from '../lib/highlight';
  import { formatAmount, CLAIM_LABELS, HOLDING_LABELS, label } from '../lib/labels';
  import { canUseInCode, claimState, clientOnly, earliestDeadline, holdingState, reviewDue } from '../lib/status';
  import type { Offer } from '../lib/types';

  export let offer: Offer;
  export let today: string;
  export let onEdit: (offer: Offer) => void;
  export let onDelete: (offer: Offer) => void;
  export let onClaim: (offer: Offer) => void;
  export let onDuplicate: (offer: Offer) => void;
  export let selectable = false;
  export let selected = false;
  export let onSelect: (offer: Offer) => void = () => {};
  export let query = '';

  $: claim = claimState(offer, today);
  $: holding = holdingState(offer, today);
  $: deadline = earliestDeadline(offer);
  $: remainingDays = deadline ? diffDays(today, deadline) : null;
  $: firstGrant = offer.grants[0];
  $: extraGrants = offer.grants.length > 1 ? ` +${offer.grants.length - 1}` : '';
  $: api = canUseInCode(offer);
  $: onlyClient = clientOnly(offer);
  $: reviewDueFlag = reviewDue(offer, today);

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

  function open(): void {
    if (suppressClick) return;
    onEdit(offer);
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
  role="button"
  tabindex="0"
  on:click={open}
  on:keydown={(e) => {
    // 只处理行自身的按键：行内按钮的 keydown 会冒泡上来，否则按 Space 会同时弹编辑器。
    if (e.target !== e.currentTarget) return;
    // role="button" 约定 Enter 与 Space 都激活；Space 要阻止页面滚动。
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    open();
  }}
  on:touchstart={onTouchStart}
  on:touchend={onTouchEnd}
>
  <div class="row-main">
    <div class="row-head">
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
      <span class="badge" class:ok={claim === 'open' || claim === 'auto'} class:warn={claim === 'not_started'} class:bad={claim === 'closed' || claim === 'invalid'}>
        {CLAIM_LABELS[claim]}
      </span>
      <span class="badge" class:ok={holding === 'held'} class:warn={holding === 'partial'} class:bad={holding === 'expired'}>
        {HOLDING_LABELS[holding]}
      </span>
      {#if offer.priority === 1 || offer.priority === 2}
        <span class="badge" class:warn={offer.priority === 1} class:bad={offer.priority === 2}>
          {offer.priority === 2 ? '重要' : '关注'}
        </span>
      {/if}
      {#if reviewDueFlag}
        <span class="badge warn" title="超过 30 天未核实">待复核</span>
      {/if}
      {#if api}
        <span class="badge api">API</span>
      {:else if onlyClient}
        <span class="badge">客户端</span>
      {/if}
    </div>
    <h3>{@html highlight(offer.title, query)}</h3>
    <div class="meta">
      {#if firstGrant}
        <span>{formatAmount(firstGrant)}{extraGrants}</span>
      {/if}
      <span>·</span>
      <span>{label(offer.assetType)}</span>
      <span>·</span>
      <span class:bad={remainingDays !== null && remainingDays < 0} class:warn={remainingDays !== null && remainingDays >= 0 && remainingDays <= 7}>
        {deadlineText()}
      </span>
      {#each offer.tags.slice(0, 3) as tag}
        <span class="badge">{tag}</span>
      {/each}
    </div>
  </div>
  <div class="row-actions">
    {#if claim === 'open' || claim === 'not_started'}
      <button
        class="btn"
        on:click|stopPropagation={() => onClaim(offer)}
      >标记已领</button>
    {/if}
    <button class="btn" on:click|stopPropagation={() => onDuplicate(offer)}>复制</button>
    <button class="btn danger" on:click|stopPropagation={() => onDelete(offer)}>删除</button>
  </div>
</div>
