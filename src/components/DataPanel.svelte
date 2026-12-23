<script lang="ts">
  import { onMount } from 'svelte';
  import {
    buildBackup,
    csvToOffers,
    offersToCSV,
    offersToMarkdown,
    parseBackup,
    planImport,
    redactCodes,
    summarizeParse,
    computeViewPreview,
    type ConflictMode
  } from '../lib/transfer';
  import { clearAllData, getBackupStatus, importOffers, listTrash, markExported, restoreOffers } from '../lib/store';
  import {
    createSnapshot,
    deleteSnapshot,
    getPersistStatus,
    listSnapshots,
    restoreSnapshot,
    verifySnapshot,
    type PersistStatus
  } from '../lib/snapshots';
  import { compactOps, getStorageStats, type StorageStats } from '../lib/maintenance';
  import type { SavedView } from '../lib/filter';
  import type { Offer, Snapshot } from '../lib/types';

  export let items: Offer[];
  export let filteredItems: Offer[] = [];
  export let views: SavedView[];
  export let today: string;
  export let onClose: () => void;
  export let onDone: (
    message: string,
    undo?: { label: string; run: () => Promise<void> }
  ) => void;
  export let onCleared: () => void = () => {};

  let mode: ConflictMode = 'skip';
  let pending: Offer[] = [];
  let pendingViews: SavedView[] = [];
  let fileName = '';
  let skipped = 0;
  let skippedViews = 0;
  let error = '';
  let busy = false;
  let snapshots: Snapshot[] = [];
  let verified: Record<string, boolean> = {};
  let persistStatus: PersistStatus = 'unsupported';
  let snapBusy = false;
  let backupPending = 0;
  let lastExportAt = '';
  let stats: StorageStats | null = null;
  let statsBusy = false;
  let trash: Offer[] = [];
  let trashBusy = false;

  $: plan =
    pending.length > 0 || pendingViews.length > 0 ? planImport(items, pending, mode) : null;
  $: viewPreview = computeViewPreview(
    pendingViews,
    views.map((view) => view.name),
    mode
  );
  // 与 importOffers 的顺序去重一致：同名首次新增，后续按模式计更新或跳过。
  $: newViewCount = viewPreview.added;
  $: duplicateViewCount = viewPreview.updated + viewPreview.skipped;
  $: actionableViews = viewPreview.actionable;
  $: importCount = plan ? plan.counts.new + plan.counts.update : 0;
  $: confirmLabel =
    [importCount > 0 ? `${importCount} 条` : '', actionableViews > 0 ? `${actionableViews} 个视图` : '']
      .filter(Boolean)
      .join(' + ') || '0 项';
  $: persistLabel =
    persistStatus === 'granted' ? '已授予' : persistStatus === 'denied' ? '未授予' : '不支持';

  onMount(() => {
    void refreshTrash();
    void refreshSnapshots();
    void refreshBackup();
    void refreshStats();
    void (async () => (persistStatus = await getPersistStatus()))();
  });

  async function refreshTrash(): Promise<void> {
    trash = await listTrash();
  }

  async function restoreTrash(id: string): Promise<void> {
    if (trashBusy) return;
    trashBusy = true;
    error = '';
    try {
      const rec = trash.find((o) => o.id === id);
      if (rec) await restoreOffers([rec]);
      await refreshTrash();
      onDone('已从回收站恢复 1 条');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      trashBusy = false;
    }
  }

  async function refreshStats(): Promise<void> {
    stats = await getStorageStats();
  }

  function formatBytes(value: number | null): string {
    if (value === null) return '未知';
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
  }

  async function compactLogs(): Promise<void> {
    statsBusy = true;
    error = '';
    try {
      const result = await compactOps(30);
      await refreshStats();
      await refreshBackup();
      onDone(
        result.removed > 0
          ? `已清理 ${result.removed} 条 30 天前的操作日志，保留 ${result.kept} 条`
          : '没有需要清理的旧操作日志'
      );
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      statsBusy = false;
    }
  }

  async function removeSnapshot(id: string): Promise<void> {
    if (!window.confirm('删除这份本地快照？')) return;
    snapBusy = true;
    error = '';
    try {
      await deleteSnapshot(id);
      await refreshSnapshots();
      await refreshStats();
      onDone('快照已删除');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      snapBusy = false;
    }
  }

  async function refreshBackup(): Promise<void> {
    const status = await getBackupStatus();
    backupPending = status.pending;
    lastExportAt = status.lastExportAt;
  }

  async function refreshSnapshots(): Promise<void> {
    const rows = await listSnapshots();
    const checks = await Promise.all(
      rows.map(async (row) => [row.id, await verifySnapshot(row)] as const)
    );
    snapshots = rows;
    verified = Object.fromEntries(checks);
  }

  async function takeSnapshot(): Promise<void> {
    snapBusy = true;
    error = '';
    try {
      await createSnapshot('manual');
      await refreshSnapshots();
      await refreshStats();
      onDone('已创建本地快照');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      snapBusy = false;
    }
  }

  async function restoreSnap(id: string): Promise<void> {
    if (!window.confirm('恢复快照会覆盖当前记录与视图，继续？')) return;
    snapBusy = true;
    error = '';
    try {
      const result = await restoreSnapshot(id);
      onDone(`已恢复 ${result.offers} 条记录、${result.views} 个视图`);
      await refreshSnapshots();
      await refreshStats();
      await refreshBackup();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      snapBusy = false;
    }
  }

  async function clearAll(): Promise<void> {
    if (busy) return;
    const answer = window.prompt(
      '这会删除全部记录与视图，并同步删除其他设备上的同一批数据。输入「清空」确认：'
    );
    if (answer !== '清空') return;
    busy = true;
    error = '';
    try {
      await createSnapshot('manual');
      const result = await clearAllData();
      await refreshSnapshots();
      await refreshStats();
      await refreshBackup();
      onCleared();
      onDone(`已清空 ${result.offers} 条记录、${result.views} 个视图；清空前快照已保留`);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  const ACTION_LABELS: Record<string, string> = {
    new: '新增',
    update: '覆盖',
    skip: '跳过'
  };

  function download(name: string, text: string, mime: string): void {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** 当前筛选导出只含记录，不标记「已备份」，避免掩盖未备份的改动。 */
  function exportFilteredJSON(): void {
    download(
      `cyber-egg-filtered-${today}.json`,
      // 分享/按筛选导出不含券码，与 CSV 口径一致；完整备份仍保留。
      buildBackup(redactCodes(filteredItems), []),
      'application/json'
    );
  }

  function exportFilteredCSV(): void {
    download(
      `cyber-egg-filtered-${today}.csv`,
      offersToCSV(filteredItems),
      'text/csv;charset=utf-8'
    );
  }

  async function exportJSON(): Promise<void> {
    download(`cyber-egg-${today}.json`, buildBackup(items, views), 'application/json');
    await markExported();
    await refreshBackup();
  }

  async function exportCSV(): Promise<void> {
    download(`cyber-egg-${today}.csv`, offersToCSV(items), 'text/csv;charset=utf-8');
  }

  async function exportMarkdown(): Promise<void> {
    download(`cyber-egg-${today}.md`, offersToMarkdown(items), 'text/markdown;charset=utf-8');
  }

  async function onFile(event: Event): Promise<void> {
    error = '';
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    fileName = file.name;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.csv')) {
        const report = csvToOffers(text);
        const summary = summarizeParse(report);
        pending = report.offers;
        pendingViews = [];
        skipped = summary.skipped;
        skippedViews = 0;
      } else {
        const parsed = parseBackup(text);
        if (parsed.unsupported) {
          pending = [];
          pendingViews = [];
          skipped = 0;
          skippedViews = 0;
          error =
            parsed.unsupported === 'version'
              ? '备份来自更高版本的应用，请先升级后再导入'
              : '这不是本应用的备份文件';
          return;
        }
        const summary = summarizeParse(parsed);
        pending = parsed.offers;
        pendingViews = parsed.views;
        skipped = summary.skipped;
        skippedViews = summary.skippedViews;
      }
      // 只有视图的备份也应可导入；此前按 pending.length 判空会把它挡住。
      if (pending.length === 0 && pendingViews.length === 0) {
        error = '没有解析到有效记录或视图（记录需平台与标题，视图需名称）';
      }
    } catch (e) {
      pending = [];
      pendingViews = [];
      skipped = 0;
      skippedViews = 0;
      error = e instanceof Error ? e.message : String(e);
    } finally {
      input.value = '';
    }
  }

  async function confirmImport(): Promise<void> {
    if (busy) return;
    if (pending.length === 0 && actionableViews === 0) return;
    busy = true;
    error = '';
    try {
      const snapshot = await createSnapshot('manual');
      const result = await importOffers(pending, mode, pendingViews);
      await refreshStats();
      await refreshBackup();
      const parts: string[] = [];
      if (result.added + result.updated + result.skipped > 0) {
        parts.push(`新增 ${result.added}，覆盖 ${result.updated}，跳过 ${result.skipped}`);
      }
      if (result.viewsAdded > 0) parts.push(`视图新增 ${result.viewsAdded} 个`);
      if (result.viewsUpdated > 0) parts.push(`视图更新 ${result.viewsUpdated} 个`);
      if (result.viewsSkipped > 0) parts.push(`同名视图跳过 ${result.viewsSkipped} 个`);
      onDone(
        `导入完成：${parts.length > 0 ? parts.join('，') : '没有新增内容'}；导入前快照已保留`,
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

  function reset(): void {
    pending = [];
    pendingViews = [];
    fileName = '';
    skipped = 0;
    skippedViews = 0;
    error = '';
  }
</script>

    <details class="section" open>
      <summary>本地快照（最多 7 份）</summary>
      <p class="hint">
        快照存于本机 IndexedDB，含全部记录与视图，并带 SHA-256 校验；恢复前会先校验，损坏则拒绝。持久化存储：{persistLabel}。
      </p>
      <div class="button-row">
        <button class="btn" on:click={() => void takeSnapshot()} disabled={snapBusy}>立即快照</button>
      </div>
      {#if snapshots.length === 0}
        <p class="hint">还没有快照。</p>
      {:else}
        <ul class="snapshot-list">
          {#each snapshots as snap (snap.id)}
            <li>
              <div class="snap-info">
                <span>{snap.createdAt.replace('T', ' ').slice(0, 19)}</span>
                <span class="badge" class:ok={verified[snap.id]} class:bad={!verified[snap.id]}>
                  {verified[snap.id] ? '校验通过' : '校验失败'}
                </span>
                <span class="hint">{snap.kind === 'auto' ? '自动' : '手动'} · {Math.max(1, Math.round(snap.payload.length / 1024))} KB</span>
              </div>
              <span class="button-row">
                <button class="btn" on:click={() => void restoreSnap(snap.id)} disabled={snapBusy}>恢复</button>
                <button class="btn danger" on:click={() => void removeSnapshot(snap.id)} disabled={snapBusy}>删除</button>
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </details>

    <details class="section">
      <summary>本地存储</summary>
      <p class="hint">
        {#if stats}
          占用 {formatBytes(stats.usage)} / 配额 {formatBytes(stats.quota)}
          · 记录 {stats.offers} · 墓碑 {stats.tombstones} · 视图 {stats.views}
          · 操作日志 {stats.ops} · 快照 {stats.snapshots}
        {:else}
          正在读取存储占用…
        {/if}
      </p>
      <p class="hint">
        操作日志用于备份提醒和视图删除时间戳；压缩只清理 30 天前的普通日志，保留视图删除记录。记录墓碑会保留，避免同步时把已删数据从其他设备带回来。
      </p>
      <div class="button-row">
        <button class="btn" on:click={() => void refreshStats()} disabled={statsBusy}>刷新占用</button>
        <button class="btn" on:click={() => void compactLogs()} disabled={statsBusy}>
          {statsBusy ? '清理中…' : '压缩旧日志（30 天前）'}
        </button>
      </div>
    </details>

    <details class="section" open>
      <summary>导出</summary>
      <p class="hint">JSON 含记录与保存视图，可用于完整备份；CSV 带 BOM，可直接用 Excel 打开（不含券码）。</p>
      <p class="hint">
        当前筛选 {filteredItems.length} 条 · 全部 {items.length} 条
        {#if lastExportAt}· 上次完整导出：{lastExportAt.replace('T', ' ').slice(0, 19)}{:else}· 还没有完整导出过{/if}
        · 待备份改动 {backupPending} 次
      </p>
      {#if filteredItems.length !== items.length}
        <div class="button-row">
          <button
            class="btn"
            on:click={exportFilteredJSON}
            disabled={filteredItems.length === 0}
          >导出当前筛选 JSON（{filteredItems.length} 条）</button>
          <button
            class="btn"
            on:click={exportFilteredCSV}
            disabled={filteredItems.length === 0}
          >导出当前筛选 CSV</button>
        </div>
      {/if}
      <div class="button-row">
        <button class="btn" on:click={() => void exportJSON()}>导出全部 JSON（{items.length} 条）</button>
        <button class="btn" on:click={() => void exportCSV()}>导出全部 CSV</button>
        <button class="btn" on:click={() => void exportMarkdown()}>导出 Markdown</button>
      </div>
    </details>

    <details class="section" open>
      <summary>导入</summary>
      <p class="hint">支持本项目导出的 JSON 备份或 CSV。导入前会先预览新增 / 覆盖 / 跳过数量，确认后才写入。</p>

      <label class="field">
        <span>选择文件</span>
        <input type="file" accept=".json,.csv,application/json,text/csv" on:change={(e) => void onFile(e)} />
      </label>

      {#if fileName}
        <p class="hint">
          {fileName} · 解析到 {pending.length} 条，视图 {pendingViews.length} 个{#if skipped > 0}
            ，另有 {skipped} 条无法解析已跳过{/if}{#if skippedViews > 0}
            ，另有 {skippedViews} 个视图无法解析已跳过{/if}
        </p>
      {/if}
      {#if skipped > 0}
        <p class="hint">
          跳过的 {skipped} 条缺少平台或平台不是英文 slug（如中文平台名）。请把平台改成英文 slug 后重新导入。
        </p>
      {/if}
      {#if skippedViews > 0}
        <p class="hint">跳过的 {skippedViews} 个视图缺少名称，已跳过。</p>
      {/if}

      <div class="checks">
        <label>
          <input type="radio" bind:group={mode} value="skip" />
          重复则跳过
        </label>
        <label>
          <input type="radio" bind:group={mode} value="overwrite" />
          重复则覆盖
        </label>
        <label>
          <input type="radio" bind:group={mode} value="new" />
          重复则新建副本
        </label>
      </div>

      {#if plan}
        <div class="plan-summary">
          {#if pending.length > 0}
            新增 {plan.counts.new} · 覆盖 {plan.counts.update} · 跳过 {plan.counts.skip}
          {/if}
          {#if pendingViews.length > 0}
            {#if pending.length > 0}·{/if}
            视图 新增 {newViewCount}{#if mode === 'overwrite'} · 更新 {duplicateViewCount}{:else} · 跳过同名 {duplicateViewCount}{/if}
          {/if}
        </div>
        <ul class="plan-list">
          {#each plan.entries.slice(0, 8) as entry}
            <li>
              <span class="badge" class:ok={entry.action === 'new'} class:warn={entry.action === 'update'}>
                {ACTION_LABELS[entry.action]}
              </span>
              <span class="plan-title">{entry.offer.provider} · {entry.offer.title}</span>
              {#if entry.reason}<span class="hint">{entry.reason}</span>{/if}
            </li>
          {/each}
          {#if plan.entries.length > 8}
            <li class="hint">另有 {plan.entries.length - 8} 条…</li>
          {/if}
        </ul>
        <div class="button-row">
          <button class="btn" on:click={reset}>重新选择</button>
          <button
            class="btn primary"
            on:click={confirmImport}
            aria-disabled={busy ? 'true' : undefined}
            aria-busy={busy ? 'true' : undefined}
            disabled={importCount === 0 && actionableViews === 0}
          >
            {busy ? '导入中…' : `确认导入 ${confirmLabel}`}
          </button>
        </div>
      {/if}
    </details>

    <details class="section">
      <summary>回收站（本机保留 7 天）</summary>
      <p class="hint">最近 7 天内删除的记录会保留在这里，可逐条恢复；超过 7 天自动清理。回收站只存本机，不参与同步。</p>
      {#if trash.length === 0}
        <p class="hint">回收站为空。</p>
      {:else}
        <ul class="plan-list">
          {#each trash as item (item.id)}
            <li>
              <span class="plan-title">{item.provider} · {item.title}</span>
              <span class="hint">剩余 {Math.max(0, Math.ceil((Date.parse(item.deletedAt as string) + 7 * 86400000 - Date.now()) / 86400000))} 天</span>
              <button
                class="btn"
                on:click={() => void restoreTrash(item.id)}
                aria-disabled={trashBusy ? 'true' : undefined}
                disabled={trashBusy}
              >恢复</button>
            </li>
          {/each}
        </ul>
      {/if}
    </details>

    <details class="section">
      <summary>危险操作</summary>
      <p class="hint">
        清空会删除全部记录与视图，并通过同步删除其他设备上的同一批数据。清空前会自动创建一份本地快照，可从上方恢复。
      </p>
      <button
        class="btn danger"
        on:click={() => void clearAll()}
        aria-disabled={busy ? 'true' : undefined}
        aria-busy={busy ? 'true' : undefined}
      >清空全部数据</button>
    </details>

    {#if error}
      <p class="error">{error}</p>
    {/if}
