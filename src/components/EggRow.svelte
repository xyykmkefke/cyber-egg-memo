<script lang="ts">
  import { diffDays } from '../lib/dates';
  import { formatAmount, CLAIM_LABELS, HOLDING_LABELS, label } from '../lib/labels';
  import { canUseInCode, claimState, clientOnly, earliestDeadline, holdingState } from '../lib/status';
  import type { Offer } from '../lib/types';

  export let offer: Offer;
  export let today: string;
  export let onEdit: (offer: Offer) => void;
  export let onDelete: (offer: Offer) => void;
  export let onClaim: (offer: Offer) => void;
  export let selectable = false;
  export let selected = false;
  export let onSelect: (offer: Offer) => void = () => {};

  $: claim = claimState(offer, today);
  $: holding = holdingState(offer, today);
  $: deadline = earliestDeadline(offer);
  $: remainingDays = deadline ? diffDays(today, deadline) : null;
  $: firstGrant = offer.grants[0];
  $: extraGrants = offer.grants.length > 1 ? ` +${offer.grants.length - 1}` : '';
  $: api = canUseInCode(offer);
  $: onlyClient = clientOnly(offer);
  $: reviewDue =
    offer.status !== 'invalid' &&
    (!offer.verifiedAt || diffDays(offer.verifiedAt, today) > 30);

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
  role="button"
  tabindex="0"
  on:click={() => onEdit(offer)}
  on:keydown={(e) => e.key === 'Enter' && onEdit(offer)}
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
      <span class="provider">{offer.providerLabel || offer.provider}</span>
      <span class="badge" class:ok={claim === 'open' || claim === 'auto'} class:warn={claim === 'not_started'} class:bad={claim === 'closed' || claim === 'invalid'}>
        {CLAIM_LABELS[claim]}
      </span>
      <span class="badge" class:ok={holding === 'held'} class:warn={holding === 'partial'} class:bad={holding === 'expired'}>
        {HOLDING_LABELS[holding]}
      </span>
      {#if reviewDue}
        <span class="badge warn" title="超过 30 天未核实">待复核</span>
      {/if}
      {#if api}
        <span class="badge api">API</span>
      {:else if onlyClient}
        <span class="badge">客户端</span>
      {/if}
    </div>
    <h3>{offer.title}</h3>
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
    <button class="btn danger" on:click|stopPropagation={() => onDelete(offer)}>删除</button>
  </div>
</div>
