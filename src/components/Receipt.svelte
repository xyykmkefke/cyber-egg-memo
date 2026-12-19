<script lang="ts">
  import { diffDays } from '../lib/dates';
  import { formatAmount, CLAIM_LABELS, HOLDING_LABELS, ACQUISITION_LABELS, label } from '../lib/labels';
  import {
    canUseInCode,
    claimState,
    earliestDeadline,
    holdingState,
    remainingTotal,
    reviewDue
  } from '../lib/status';
  import type { Offer } from '../lib/types';

  export let offer: Offer;
  export let today: string;
  export let onClose: () => void;
  export let onEdit: (offer: Offer) => void;
  export let onClaim: (offer: Offer) => void;
  export let onDelete: (offer: Offer) => void;
  export let onDuplicate: (offer: Offer) => void;

  $: claim = claimState(offer, today);
  $: holding = holdingState(offer, today);
  $: deadline = earliestDeadline(offer);
  $: remainingDays = deadline ? diffDays(today, deadline) : null;
  $: remaining = remainingTotal(offer);
  $: reviewDueFlag = reviewDue(offer, today);

  let stampText: string;
  let stampShape: 'square' | 'round';
  let stampGrey: boolean;
  $: {
    if (claim === 'invalid') {
      stampText = '失效';
      stampShape = 'square';
      stampGrey = true;
    } else if (holding === 'expired') {
      stampText = '逾期';
      stampShape = 'square';
      stampGrey = true;
    } else if (claim === 'claimed' || claim === 'auto') {
      stampText = '已领';
      stampShape = 'square';
      stampGrey = false;
    } else if (claim === 'open') {
      stampText = '可领';
      stampShape = 'round';
      stampGrey = false;
    } else {
      // not_started / closed / not_required：主状态不盖章，只给行内小字
      stampText = CLAIM_LABELS[claim];
      stampShape = 'round';
      stampGrey = true;
    }
  }

  function deadlineText(): string {
    if (!deadline || remainingDays === null) return '无期限';
    if (remainingDays < 0) return `已过期 ${Math.abs(remainingDays)} 天`;
    if (remainingDays === 0) return '今天截止';
    return `剩 ${remainingDays} 天`;
  }

  /** 只把 http(s) 链接渲染成可点击的 href：手工录入的 javascript:/data: 等协议会退化为纯文本，避免脚本执行。 */
  function safeHref(url: string | undefined): string | undefined {
    if (!url) return undefined;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : undefined;
    } catch {
      return undefined;
    }
  }
</script>

<div class="receipt-head">
  <button class="btn ghost receipt-close" on:click={onClose}>收起</button>
  <span class="receipt-provider">{offer.providerLabel || offer.provider}</span>
  <h2>{offer.title}</h2>
  <span class="stamp {stampShape}" class:grey={stampGrey}>{stampText}</span>
</div>

<dl class="receipt-block">
  <dt>额度</dt>
  <dd>
    {#if offer.grants.length === 0}
      —
    {:else}
      {#each offer.grants as grant}
        <div class="receipt-amount">{formatAmount(grant)}</div>
      {/each}
      {#if remaining !== null}
        <div class="hint">剩余 {remaining}</div>
      {/if}
    {/if}
  </dd>

  <dt>状态</dt>
  <dd>
    领取：{CLAIM_LABELS[claim]}
    {#if holding !== 'none'} · 持有：{HOLDING_LABELS[holding]}{/if}
    {#if offer.priority === 1 || offer.priority === 2}
      · {offer.priority === 2 ? '重要' : '关注'}
    {/if}
    {#if reviewDueFlag} · 待复核{/if}
  </dd>

  <dt>截止</dt>
  <dd>{deadlineText()}{deadline ? `（${deadline}）` : ''}</dd>

  <dt>类型</dt>
  <dd>{label(offer.assetType)}</dd>

  {#if offer.claimWindow?.start || offer.claimWindow?.end}
    <dt>领取窗口</dt>
    <dd>{offer.claimWindow?.start ?? '—'} ～ {offer.claimWindow?.end ?? '—'}</dd>
  {/if}

  <dt>领取方式</dt>
  <dd>
    {ACQUISITION_LABELS[offer.acquisition.mode] ?? offer.acquisition.mode}
    {#if offer.acquisition.cadence && offer.acquisition.cadence !== 'once'}
      · {label(offer.acquisition.cadence)}
    {/if}
    {#if offer.acquisition.code}
      · 券码 <code>{offer.acquisition.code}</code>
    {/if}
    {#if offer.acquisition.requirements && offer.acquisition.requirements.length > 0}
      <div class="hint">要求：{offer.acquisition.requirements.join('、')}</div>
    {/if}
  </dd>

  {#if offer.access.channels.length > 0}
    <dt>接入</dt>
    <dd>
      {offer.access.channels.map((c) => label(c)).join(' / ')}
      {#if offer.access.apiCompat && offer.access.apiCompat !== 'none'}
        · {label(offer.access.apiCompat)}
      {/if}
      {#if canUseInCode(offer)} · 可用代码调用{/if}
    </dd>
  {/if}

  {#if offer.claimUrl || offer.sourceUrl}
    <dt>链接</dt>
    <dd>
      {#if offer.claimUrl}<a href={safeHref(offer.claimUrl)} target="_blank" rel="noreferrer">领取页</a>{/if}
      {#if offer.claimUrl && offer.sourceUrl} · {/if}
      {#if offer.sourceUrl}<a href={safeHref(offer.sourceUrl)} target="_blank" rel="noreferrer">来源</a>{/if}
    </dd>
  {/if}

  {#if offer.quantity && offer.quantity.total > 0}
    <dt>用量</dt>
    <dd>{offer.quantity.used} / {offer.quantity.total}</dd>
  {/if}

  {#if offer.tags.length > 0}
    <dt>标签</dt>
    <dd>{offer.tags.map((t) => `#${t}`).join(' ')}</dd>
  {/if}

  {#if offer.notes}
    <dt>备注</dt>
    <dd>{offer.notes}</dd>
  {/if}

  {#if offer.verifiedAt}
    <dt>最近核实</dt>
    <dd>{offer.verifiedAt.slice(0, 10)}</dd>
  {/if}
</dl>

<div class="receipt-actions">
  {#if claim === 'open' || claim === 'not_started'}
    <button class="btn primary" on:click={() => onClaim(offer)}>标记已领</button>
  {/if}
  <button class="btn" on:click={() => onEdit(offer)}>记账</button>
  <button class="btn" on:click={() => onDuplicate(offer)}>复制一笔</button>
  <button class="btn danger" on:click={() => onDelete(offer)}>删除</button>
</div>
