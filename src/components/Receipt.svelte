<script lang="ts">
  import { formatAmount, CLAIM_LABELS, HOLDING_LABELS, ACQUISITION_LABELS, label } from '../lib/labels';
  import {
    canUseInCode,
    checkpointShortText,
    checkpointText,
    claimState,
    holdingState,
    nextCheckpoint,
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
  /** 打开编辑器并定位到「接入方式」区块（凭证区块的编辑入口）。 */
  export let onEditAccess: (offer: Offer) => void = () => {};

  $: claim = claimState(offer, today);
  $: holding = holdingState(offer, today);
  $: checkpoint = nextCheckpoint(offer, today);
  $: remaining = remainingTotal(offer);
  $: reviewDueFlag = reviewDue(offer, today);
  $: hasAccess = offer.access.channels.length > 0 || !!offer.access.baseUrl || offer.access.credential !== 'none';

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

  /** 复制到剪贴板：无权限 / 非安全上下文时静默降级，不影响查看。 */
  async function copyAccess(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* 剪贴板不可用时忽略 */
    }
  }
</script>

<div class="receipt-head">
  <button class="btn ghost receipt-close" on:click={onClose}>收起</button>
  <span class="receipt-provider">{offer.providerLabel || offer.provider}</span>
  <h2>{offer.title}</h2>
  <p class="next-step">下一步 {checkpointText(checkpoint, today)}</p>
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

  <dt>领取</dt>
  <dd>{CLAIM_LABELS[claim]}</dd>

  {#if holding !== 'none'}
    <dt>持有</dt>
    <dd>{HOLDING_LABELS[holding]}</dd>
  {/if}

  {#if offer.priority === 1 || offer.priority === 2}
    <dt>优先级</dt>
    <dd>
      <span class="badge" class:warn={offer.priority === 1} class:bad={offer.priority === 2}>
        {offer.priority === 2 ? '重要' : '关注'}
      </span>
    </dd>
  {/if}

  {#if reviewDueFlag}
    <dt>核实</dt>
    <dd><span class="badge warn review" title="新记录默认未核实，点「记账」核实">未核实</span></dd>
  {/if}

  <dt>截止</dt>
  <dd>{checkpointShortText(checkpoint, today)}{checkpoint.date ? `（${checkpoint.date}）` : ''}</dd>

  <dt>类型</dt>
  <dd>{label(offer.assetType)}</dd>

  {#if offer.claimWindow?.start || offer.claimWindow?.end}
    <dt>领取窗口</dt>
    <dd>{offer.claimWindow?.start ?? '—'} ～ {offer.claimWindow?.end ?? '—'}</dd>
  {/if}

  <dt>领取方式</dt>
  <dd>
    <div>{ACQUISITION_LABELS[offer.acquisition.mode] ?? offer.acquisition.mode}</div>
    {#if offer.acquisition.cadence && offer.acquisition.cadence !== 'once'}
      <div>{label(offer.acquisition.cadence)}</div>
    {/if}
    {#if offer.acquisition.code}
      <div>券码 <code>{offer.acquisition.code}</code></div>
    {/if}
    {#if offer.acquisition.requirements && offer.acquisition.requirements.length > 0}
      <div class="hint">要求：{offer.acquisition.requirements.join('、')}</div>
    {/if}
  </dd>

  {#if offer.access.channels.length > 0}
    <dt>接入</dt>
    <dd>
      <div>{offer.access.channels.map((c) => label(c)).join(' / ')}</div>
      {#if offer.access.apiCompat && offer.access.apiCompat !== 'none'}
        <div>{label(offer.access.apiCompat)}</div>
      {/if}
      {#if canUseInCode(offer)}<div>可用代码调用</div>{/if}
    </dd>
  {/if}

  {#if hasAccess}
    <dt>凭证</dt>
    <dd>
      <div>凭证类型：{label(offer.access.credential)}</div>
      {#if offer.access.baseUrl}
        <div class="credential-url">
          Base URL：<code>{offer.access.baseUrl}</code>
          <button class="link" type="button" on:click={() => copyAccess(offer.access.baseUrl ?? '')}>复制</button>
        </div>
      {:else}
        <div class="hint">未填写 Base URL</div>
      {/if}
      <div class="hint credential-note">🔒 未存储密钥（安全设计）：此处只记录接入方式与 Base URL，不保存 API Key 等密钥。</div>
      <button class="btn ghost" type="button" on:click={() => onEditAccess(offer)}>编辑接入方式</button>
    </dd>
  {/if}

  {#if offer.claimUrl || offer.sourceUrl}
    <dt>链接</dt>
    <dd>
      {#if offer.claimUrl}<a href={safeHref(offer.claimUrl)} target="_blank" rel="noreferrer">领取页</a>{/if}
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
