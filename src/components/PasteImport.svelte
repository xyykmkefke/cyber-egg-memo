<script lang="ts">
  import { onDestroy } from 'svelte';
  import { focusTrap } from '../lib/modal';
  import { formatAmount } from '../lib/labels';
  import { debounce, parsePaste, rowToOffer, type PasteRow } from '../lib/paste';
  import { dedupeKey, dedupeKeyFrom, planImport, type ConflictMode } from '../lib/transfer';
  import { importOffers } from '../lib/store';
  import { createSnapshot, restoreSnapshot } from '../lib/snapshots';
  import type { Offer } from '../lib/types';

  export let items: Offer[];
  export let today: string;
  export let onClose: () => void;
  export let onDone: (
    message: string,
    undo?: { label: string; run: () => Promise<void> }
  ) => void;

  let text = '';
  let mode: ConflictMode = 'skip';
  let selected = new Set<number>();
  let error = '';
  let busy = false;
  const uiState = { signature: '' };

  // 逐键输入不立刻全量解析：200ms 内的连续输入只解析最后一次。
  let parsedText = '';
  const commitText = debounce((value: string) => {
    parsedText = value;
  }, 200);
  onDestroy(commitText.cancel);

  $: commitText.run(text);
  $: rows = parsePaste(parsedText, today);
  $: {
    const signature = rows.map((row) => `${row.line}:${row.ok}:${row.provider}:${row.title}`).join('|');
    if (uiState.signature !== signature) {
      uiState.signature = signature;
      selected = new Set(rows.filter((row) => row.ok).map((row) => row.line));
    }
  }
  $: existingKeys = new Set(items.map(dedupeKey));
  $: display = rows.map((row: PasteRow) => ({
    row,
    amount: row.grant ? formatAmount(row.grant) : '—',
    duplicate: existingKeys.has(dedupeKeyFrom(row.provider, row.title, row.deadline ?? ''))
  }));
  $: candidates = rows.filter((row) => row.ok && selected.has(row.line)).map((row) => rowToOffer(row));
  $: plan = candidates.length > 0 ? planImport(items, candidates, mode) : null;

  function toggle(line: number): void {
    const next = new Set(selected);
    if (next.has(line)) next.delete(line);
    else next.add(line);
    selected = next;
  }

  function selectAll(): void {
    selected = new Set(rows.filter((row) => row.ok).map((row) => row.line));
  }

  function selectNone(): void {
    selected = new Set();
  }

  async function confirm(): Promise<void> {
    if (candidates.length === 0) return;
    busy = true;
    error = '';
    try {
      const snapshot = await createSnapshot('manual');
      const result = await importOffers(candidates, mode);
      onDone(
        `粘贴导入完成：新增 ${result.added}，覆盖 ${result.updated}，跳过 ${result.skipped}；导入前快照已保留`,
        {
          label: '撤销导入',
          run: async () => {
            await restoreSnapshot(snapshot.id, { allowEmpty: true });
          }
        }
      );
      onClose();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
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
      <h2>批量粘贴</h2>
      <button class="btn ghost" on:click={onClose}>关闭</button>
    </div>

    <p class="hint">
      每行一条，默认列序：平台 | 标题 | 额度 | 截止日 | 链接 | 标签 | 备注。Tab、竖线或逗号分隔均可；首行写「平台,标题,…」时按表头识别。
    </p>

    <label class="field">
      <span>粘贴内容</span>
      <textarea
        bind:value={text}
        rows="8"
        placeholder={"wiro | 学生 $200 额度 | $200 | 2026-12-05 | https://wiro.ai/student | 学生,限时\nqoder | 每日 100 credits | 100 credits | | https://qoder.com | 每日"}
      ></textarea>
    </label>

    {#if rows.length > 0}
      <div class="paste-toolbar">
        <span class="hint">解析 {rows.length} 行，勾选 {selected.size} 条</span>
        <button class="btn ghost" on:click={selectAll}>全选</button>
        <button class="btn ghost" on:click={selectNone}>全不选</button>
      </div>

      <div class="paste-list">
        {#each display as item (item.row.line)}
          <label class="paste-row" class:bad={!item.row.ok}>
            <input
              type="checkbox"
              disabled={!item.row.ok}
              checked={selected.has(item.row.line)}
              on:change={() => toggle(item.row.line)}
            />
            {#if item.row.ok}
              <span class="paste-main">
                <strong>{item.row.provider}</strong>
                <span>{item.row.title}</span>
              </span>
              <span class="paste-meta">
                {item.amount}
                {#if item.row.deadline}· 截止 {item.row.deadline}{/if}
                {#if item.duplicate}<span class="badge warn">重复</span>{/if}
              </span>
            {:else}
              <span class="paste-main"><span class="error">{item.row.error}</span></span>
              <span class="paste-meta raw">{item.row.raw}</span>
            {/if}
          </label>
        {/each}
      </div>

      <div class="checks">
        <label><input type="radio" bind:group={mode} value="skip" /> 重复则跳过</label>
        <label><input type="radio" bind:group={mode} value="overwrite" /> 重复则覆盖</label>
        <label><input type="radio" bind:group={mode} value="new" /> 重复则新建副本</label>
      </div>

      {#if plan}
        <div class="plan-summary">
          将新增 {plan.counts.new} · 覆盖 {plan.counts.update} · 跳过 {plan.counts.skip}
        </div>
      {/if}
    {/if}

    {#if error}
      <p class="error">{error}</p>
    {/if}

    <div class="modal-footer">
      <button class="btn" on:click={onClose}>取消</button>
      <button
        class="btn primary"
        disabled={busy || candidates.length === 0}
        on:click={confirm}
      >
        {busy ? '导入中…' : `导入选中 ${candidates.length} 条`}
      </button>
    </div>
  </div>
</div>
