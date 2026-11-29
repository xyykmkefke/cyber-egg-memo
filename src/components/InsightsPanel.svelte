<script lang="ts">
  import { focusTrap } from '../lib/modal';
  import { formatAmount, label } from '../lib/labels';
  import {
    findDuplicates,
    groupByPlatform,
    monthList,
    monthlyStats,
    mostUrgent,
    suggestRules,
    type PlatformGroup,
    type RuleSuggestion
  } from '../lib/insights';
  import { canonicalProvider } from '../lib/providers';
  import { batchAddEligibility, batchAddTags, batchSetVerified, normalizeProviders } from '../lib/store';
  import { diffDays } from '../lib/dates';
  import { earliestDeadline } from '../lib/status';
  import type { Offer, Unit } from '../lib/types';

  export let items: Offer[];
  export let today: string;
  export let onClose: () => void;
  export let onDone: (message: string) => void;
  export let onFilter: (provider: string) => void;
  export let onEdit: (offer: Offer) => void;

  let month = today.slice(0, 7);
  let busy = false;

  $: groups = groupByPlatform(items, today);
  $: months = monthList(today, 6);
  $: series = months.map((value) => monthlyStats(items, value, today));
  $: current = monthlyStats(items, month, today);
  $: duplicates = findDuplicates(items);
  $: urgent = mostUrgent(items, today, 5);
  $: suggestions = items
    .filter((offer) => !offer.deletedAt)
    .map((offer) => ({ offer, suggestion: suggestRules(offer) }))
    .filter((entry) => entry.suggestion.tags.length > 0 || entry.suggestion.eligibility.length > 0)
    .slice(0, 8);
  $: aliasCount = items.filter(
    (offer) => !offer.deletedAt && canonicalProvider(offer.provider) !== offer.provider
  ).length;
  $: reviewDue = items.filter(
    (offer) =>
      !offer.deletedAt &&
      offer.status !== 'invalid' &&
      (!offer.verifiedAt || diffDays(offer.verifiedAt, today) > 30)
  );

  function totalsText(group: PlatformGroup): string {
    const parts = Object.entries(group.totals).map(([unit, amount]) =>
      formatAmount({ unit: unit as Unit, amount })
    );
    for (const unit of group.unlimited) parts.push(`${label(unit)} ∞`);
    return parts.length > 0 ? parts.join(' · ') : '—';
  }

  function urgencyText(offer: Offer): string {
    const deadline = earliestDeadline(offer);
    if (!deadline) return '无期限';
    const days = diffDays(today, deadline);
    if (days < 0) return `已过期 ${Math.abs(days)} 天`;
    if (days === 0) return '今天截止';
    return `剩 ${days} 天`;
  }

  async function applySuggestion(offer: Offer, suggestion: RuleSuggestion): Promise<void> {
    busy = true;
    try {
      if (suggestion.tags.length > 0) await batchAddTags([offer.id], suggestion.tags);
      if (suggestion.eligibility.length > 0) {
        await batchAddEligibility([offer.id], suggestion.eligibility);
      }
      onDone(`已为「${offer.title}」补充 ${suggestion.tags.length + suggestion.eligibility.length} 项`);
    } finally {
      busy = false;
    }
  }

  async function runNormalize(): Promise<void> {
    busy = true;
    try {
      const count = await normalizeProviders();
      onDone(count > 0 ? `已归一化 ${count} 条记录的平台名` : '没有需要归一化的平台');
    } finally {
      busy = false;
    }
  }

  async function verifyOne(id: string): Promise<void> {
    busy = true;
    try {
      await batchSetVerified([id], today);
      onDone('已标记为已核实');
    } finally {
      busy = false;
    }
  }

  async function verifyAll(): Promise<void> {
    if (reviewDue.length === 0) return;
    busy = true;
    try {
      await batchSetVerified(
        reviewDue.map((offer) => offer.id),
        today
      );
      onDone(`已核实 ${reviewDue.length} 条记录`);
    } finally {
      busy = false;
    }
  }
</script>

<div class="modal-backdrop" role="presentation" on:click|self={onClose}>
  <div
    class="modal"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    use:focusTrap={{ onEscape: onClose }}
  >
    <div class="modal-header">
      <h2>统计与建议</h2>
      <button class="btn ghost" on:click={onClose}>关闭</button>
    </div>

    <details class="section" open>
      <summary>月度统计</summary>
      <div class="stat-row">
        <div class="stat">
          <span class="stat-n">{current.added}</span>
          <span class="hint">新增</span>
        </div>
        <div class="stat">
          <span class="stat-n">{current.claimed}</span>
          <span class="hint">领取</span>
        </div>
        <div class="stat">
          <span class="stat-n">{current.expired}</span>
          <span class="hint">过期</span>
        </div>
        <label class="field stat-month">
          <span>选择月份</span>
          <input type="month" bind:value={month} />
        </label>
      </div>
      <table class="stat-table">
        <thead>
          <tr><th>月份</th><th>新增</th><th>领取</th><th>过期</th></tr>
        </thead>
        <tbody>
          {#each series as row (row.month)}
            <tr class:on={row.month === month}>
              <td>{row.month}</td>
              <td>{row.added}</td>
              <td>{row.claimed}</td>
              <td>{row.expired}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </details>

    <details class="section" open>
      <summary>平台分组（{groups.length}）</summary>
      {#if aliasCount > 0}
        <div class="notice-row">
          <span class="hint">检测到 {aliasCount} 条平台别名，可统一为规范 slug。</span>
          <button class="btn" on:click={() => void runNormalize()} disabled={busy}>归一化平台</button>
        </div>
      {/if}
      {#if groups.length === 0}
        <p class="hint">还没有记录。</p>
      {:else}
        <ul class="group-list">
          {#each groups as group (group.provider)}
            <li>
              <button class="link" on:click={() => { onFilter(group.provider); onClose(); }}>
                {group.provider}
              </button>
              <span class="hint">{group.count} 条 · 可领 {group.open} · 已领 {group.claimed}</span>
              <span class="group-total">{totalsText(group)}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </details>

    <details class="section">
      <summary>最近截止（{urgent.length}）</summary>
      {#if urgent.length === 0}
        <p class="hint">没有带期限的记录。</p>
      {:else}
        <ul class="group-list">
          {#each urgent as offer (offer.id)}
            <li>
              <button class="link" on:click={() => { onEdit(offer); onClose(); }}>{offer.title}</button>
              <span class="hint">{offer.provider}</span>
              <span class="group-total">{urgencyText(offer)}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </details>

    <details class="section" open>
      <summary>待复核（{reviewDue.length}）</summary>
      <p class="hint">从未核实或超过 30 天未核实的记录；核实日期写入今天。</p>
      {#if reviewDue.length === 0}
        <p class="hint">全部已核实。</p>
      {:else}
        <ul class="group-list">
          {#each reviewDue.slice(0, 8) as offer (offer.id)}
            <li>
              <button class="link" on:click={() => { onEdit(offer); onClose(); }}>{offer.title}</button>
              <span class="group-total">{offer.verifiedAt ?? '从未核实'}</span>
              <button class="btn" disabled={busy} on:click={() => void verifyOne(offer.id)}>标记核实</button>
            </li>
          {/each}
        </ul>
        {#if reviewDue.length > 8}
          <p class="hint">另有 {reviewDue.length - 8} 条…</p>
        {/if}
        <button class="btn" disabled={busy} on:click={() => void verifyAll()}>
          全部标记已核实（{reviewDue.length}）
        </button>
      {/if}
    </details>

    <details class="section" open>
      <summary>重复建议（{duplicates.length}）</summary>
      {#if duplicates.length === 0}
        <p class="hint">未发现明显重复。</p>
      {:else}
        <ul class="group-list">
          {#each duplicates as pair, index (pair.a.id + pair.b.id + index)}
            <li class="dup">
              <span>
                <button class="link" on:click={() => { onEdit(pair.a); onClose(); }}>{pair.a.title}</button>
                <span class="hint"> 与 </span>
                <button class="link" on:click={() => { onEdit(pair.b); onClose(); }}>{pair.b.title}</button>
              </span>
              <span class="hint">{pair.reason}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </details>

    <details class="section" open>
      <summary>本地规则建议（{suggestions.length}）</summary>
      <p class="hint">仅根据标题、备注、已有标签做关键词匹配，不联网。</p>
      {#if suggestions.length === 0}
        <p class="hint">没有可补充的标签或资格。</p>
      {:else}
        <ul class="suggestion-list">
          {#each suggestions as entry (entry.offer.id)}
            <li>
              <div class="sug-main">
                <span class="sug-title">{entry.offer.title}</span>
                <span class="sug-chips">
                  {#each entry.suggestion.tags as tag}<span class="badge">{tag}</span>{/each}
                  {#each entry.suggestion.eligibility as value}
                    <span class="badge api">{label(value)}</span>
                  {/each}
                </span>
                <span class="hint">{entry.suggestion.reasons.join('；')}</span>
              </div>
              <button
                class="btn"
                disabled={busy}
                on:click={() => void applySuggestion(entry.offer, entry.suggestion)}
              >应用</button>
            </li>
          {/each}
        </ul>
      {/if}
    </details>
  </div>
</div>
