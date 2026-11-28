<script lang="ts">
  import { onMount } from 'svelte';
  import EggRow from './components/EggRow.svelte';
  import EggEditor from './components/EggEditor.svelte';
  import { load, offers, makeEmpty, markClaimed, removeOffer } from './lib/store';
  import {
    applyFilter,
    defaultFilter,
    facetCount,
    type DeadlineFilter,
    type FilterState,
    type SortMode
  } from './lib/filter';
  import { todayISO } from './lib/dates';
  import { ACCESS_CHANNELS, ASSET_TYPES, CLAIM_LABELS, HOLDING_LABELS, label } from './lib/labels';
  import type { ClaimState, HoldingState } from './lib/status';
  import type { Offer } from './lib/types';

  let filter: FilterState = defaultFilter();
  let editing: Offer | null = null;
  let showEditor = false;
  let today = todayISO();

  const claimOptions: ClaimState[] = [
    'open',
    'not_started',
    'auto',
    'not_required',
    'claimed',
    'closed',
    'invalid'
  ];
  const holdingOptions: HoldingState[] = ['held', 'partial', 'used_up', 'expired', 'none'];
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

  onMount(() => {
    const updateToday = () => (today = todayISO());
    updateToday();
    void load();
    document.addEventListener('visibilitychange', updateToday);
    return () => document.removeEventListener('visibilitychange', updateToday);
  });

  $: filtered = applyFilter($offers, filter, today);
  $: providers = Array.from(new Set($offers.map((o) => o.provider).filter(Boolean))).sort();
  $: activeFilters =
    Number(filter.claim.length > 0) +
    Number(filter.holding.length > 0) +
    Number(filter.assetType.length > 0) +
    Number(filter.access.length > 0) +
    Number(filter.deadline !== 'any') +
    Number(filter.provider.length > 0);

  function toggle(
    key: 'claim' | 'holding' | 'assetType' | 'access',
    value: string
  ): void {
    const current = filter[key] as unknown as string[];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    filter = { ...filter, [key]: next } as FilterState;
  }

  function openNew(): void {
    editing = makeEmpty();
    showEditor = true;
  }

  function openEdit(offer: Offer): void {
    editing = offer;
    showEditor = true;
  }

  function closeEditor(): void {
    showEditor = false;
    editing = null;
  }

  async function claim(offer: Offer): Promise<void> {
    await markClaimed(offer);
  }

  async function remove(offer: Offer): Promise<void> {
    if (!window.confirm(`删除「${offer.title}」？`)) return;
    await removeOffer(offer.id);
  }
</script>

<div class="app">
  <header class="app-header">
    <div class="app-title">
      <h1>赛博鸡蛋备忘录</h1>
      <span class="count">{$offers.length} 条 · 当前 {filtered.length} 条</span>
    </div>
    <div>
      {#if activeFilters > 0}
        <button class="btn ghost" on:click={() => (filter = defaultFilter())}>清空筛选</button>
      {/if}
      <button class="btn primary" on:click={openNew}>新增</button>
    </div>
  </header>

  <div class="toolbar">
    <input
      type="search"
      placeholder="本地搜索：平台 / 标题 / 标签 / 备注"
      value={filter.q}
      on:input={(e) => (filter = { ...filter, q: (e.currentTarget as HTMLInputElement).value })}
    />
    <select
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
      value={filter.sort}
      on:change={(e) =>
        (filter = { ...filter, sort: (e.currentTarget as HTMLSelectElement).value as SortMode })}
    >
      {#each sortOptions as option}
        <option value={option.value}>{option.text}</option>
      {/each}
    </select>
  </div>

  <div class="filter-block">
    <div class="filter-row">
      <span class="row-label">领取</span>
      {#each claimOptions as value}
        <button class="chip" class:on={filter.claim.includes(value)} on:click={() => toggle('claim', value)}>
          {CLAIM_LABELS[value]}
          <span class="n">{facetCount($offers, filter, 'claim', value, today)}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">持有</span>
      {#each holdingOptions as value}
        <button class="chip" class:on={filter.holding.includes(value)} on:click={() => toggle('holding', value)}>
          {HOLDING_LABELS[value]}
          <span class="n">{facetCount($offers, filter, 'holding', value, today)}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">类型</span>
      {#each ASSET_TYPES as value}
        <button class="chip" class:on={filter.assetType.includes(value)} on:click={() => toggle('assetType', value)}>
          {label(value)}
          <span class="n">{facetCount($offers, filter, 'assetType', value, today)}</span>
        </button>
      {/each}
    </div>
    <div class="filter-row">
      <span class="row-label">接入</span>
      {#each ACCESS_CHANNELS as value}
        <button class="chip" class:on={filter.access.includes(value)} on:click={() => toggle('access', value)}>
          {label(value)}
          <span class="n">{facetCount($offers, filter, 'access', value, today)}</span>
        </button>
      {/each}
    </div>
  </div>

  {#if filtered.length === 0}
    <div class="empty">
      {#if $offers.length === 0}
        <p>还没有记录。点「新增」记下第一颗鸡蛋。</p>
      {:else}
        <p>当前条件没有匹配。</p>
        <button class="btn" on:click={() => (filter = defaultFilter())}>清空筛选</button>
      {/if}
    </div>
  {:else}
    <div class="list">
      {#each filtered as offer (offer.id)}
        <EggRow {offer} {today} onEdit={openEdit} onDelete={(o) => void remove(o)} onClaim={(o) => void claim(o)} />
      {/each}
    </div>
  {/if}

  <button class="fab" aria-label="新增" on:click={openNew}>+</button>
</div>

{#if showEditor && editing}
  <EggEditor offer={editing} onClose={closeEditor} onSaved={closeEditor} />
{/if}
