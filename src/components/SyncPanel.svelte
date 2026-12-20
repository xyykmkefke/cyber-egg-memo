<script lang="ts">
  import { onMount } from 'svelte';
  import {
    clearSyncConfig,
    diagnoseSyncError,
    getLastConflicts,
    getLastSyncAt,
    loadSyncConfig,
    refreshPending,
    resolveConflict,
    saveSyncConfig,
    syncNow,
    syncStatus,
    type SyncConflict,
    type SyncDiagnosis
  } from '../lib/sync';
  import { getClientId } from '../lib/store';

  let token = '';
  let gistId = '';
  let deviceId = '';
  let lastSyncAt = '';
  let conflicts: SyncConflict[] = [];
  let busy = false;
  let error = '';
  let diagnosis: SyncDiagnosis | null = null;
  let notice = '';

  onMount(() => {
    void (async () => {
      const config = await loadSyncConfig();
      if (config) {
        token = config.token;
        gistId = config.gistId;
        deviceId = config.deviceId;
      } else {
        deviceId = await getClientId();
      }
      lastSyncAt = await getLastSyncAt();
      conflicts = await getLastConflicts();
      await refreshPending();
    })();
  });

  function validate(): boolean {
    error = '';
    if (!token.trim()) {
      error = '请填写 GitHub Token（只需 gist 读写权限）';
      return false;
    }
    return true;
  }

  async function saveOnly(): Promise<void> {
    if (busy) return;
    notice = '';
    if (!validate()) return;
    const config = await saveSyncConfig({ token, gistId, deviceId });
    deviceId = config.deviceId;
    gistId = config.gistId;
    notice = '配置已保存（Token 仅存本机 IndexedDB）';
  }

  async function run(): Promise<void> {
    if (busy) return;
    notice = '';
    error = '';
    diagnosis = null;
    if (!validate()) return;
    busy = true;
    try {
      const config = await saveSyncConfig({ token, gistId, deviceId });
      deviceId = config.deviceId;
      const report = await syncNow(config);
      gistId = report.gistId;
      lastSyncAt = report.lastSyncAt;
      conflicts = report.conflicts;
      if (report.pushed > 0 && report.pulled === 0) {
        notice = `已上传 ${report.pushed} 条到 Gist`;
      } else if (report.pushed === 0 && report.pulled > 0) {
        notice = `已从 Gist 拉取 ${report.pulled} 条`;
      } else {
        notice = `同步完成：拉取 ${report.pulled} · 应用 ${report.applied} · 上传 ${report.pushed}`;
      }
    } catch (e) {
      diagnosis = diagnoseSyncError(e);
      error = diagnosis.title;
    } finally {
      busy = false;
    }
  }

  async function forget(): Promise<void> {
    if (busy) return;
    if (!window.confirm('清除本机保存的 Token？Gist 与其中数据不会被删除。')) return;
    await clearSyncConfig();
    token = '';
    gistId = '';
    notice = '已清除本机 Token';
  }

  async function copyGistId(): Promise<void> {
    try {
      await navigator.clipboard.writeText(gistId);
      notice = 'Gist ID 已复制';
    } catch {
      notice = '复制失败，请手动选中 Gist ID';
    }
  }

  async function choose(conflictId: string, choice: 'local' | 'remote'): Promise<void> {
    if (busy) return;
    busy = true;
    error = '';
    diagnosis = null;
    const label = choice === 'local' ? '本机' : '远端';
    try {
      await resolveConflict(conflictId, choice);
      conflicts = await getLastConflicts();
      if (!token.trim()) {
        notice = `已保留${label}版本；填写 Token 后会同步`;
        return;
      }
      const config = await saveSyncConfig({ token, gistId, deviceId });
      deviceId = config.deviceId;
      const report = await syncNow(config);
      gistId = report.gistId;
      lastSyncAt = report.lastSyncAt;
      conflicts = report.conflicts;
      notice = `已保留${label}版本并同步上传`;
    } catch (e) {
      diagnosis = diagnoseSyncError(e);
      error = diagnosis.title;
    } finally {
      busy = false;
    }
  }
</script>

    <details class="section" open>
      <summary>连接</summary>
      <p class="hint">
        数据存进你账号下的一个 <strong>secret Gist</strong>（不在列表公开，但拿到链接的人可见）。
        Token 只需 <code>gist</code> 读写权限，只保存在本机 IndexedDB，不写入任何仓库。
      </p>

      <label class="field">
        <span>GitHub Token（gist 权限）</span>
        <input bind:value={token} type="password" autocomplete="off" placeholder="ghp_... 或 github_pat_..." />
      </label>

      <label class="field">
        <span>Gist ID（留空自动查找 / 创建）</span>
        <input bind:value={gistId} placeholder="例如 3f2a1b..." autocomplete="off" spellcheck="false" />
      </label>

      <label class="field">
        <span>本机设备标识</span>
        <input value={deviceId} readonly />
      </label>

      <div class="button-row">
        <button
          class="btn primary"
          on:click={() => void run()}
          aria-disabled={busy ? 'true' : undefined}
          aria-busy={busy ? 'true' : undefined}
        >
          {busy ? '同步中…' : '保存并同步'}
        </button>
        <button
          class="btn"
          on:click={() => void saveOnly()}
          aria-disabled={busy ? 'true' : undefined}
          aria-busy={busy ? 'true' : undefined}
        >仅保存</button>
        <button
          class="btn ghost"
          on:click={() => void forget()}
          aria-disabled={busy ? 'true' : undefined}
          aria-busy={busy ? 'true' : undefined}
        >清除 Token</button>
      </div>

      {#if gistId}
        <p class="hint">
          Gist ID：<code>{gistId}</code>
          <button class="btn ghost" on:click={() => void copyGistId()}>复制</button>
          <br />另一台设备填入同一个 Token 即可自动找到；也可以直接填这个 ID。
        </p>
      {/if}
    </details>

    <div class="sync-status phase-{$syncStatus.phase}">
      <div>
        <strong>待同步</strong> {$syncStatus.pending} 条
        {#if $syncStatus.pending > 0}
          <span class="hint">（记录 {$syncStatus.pendingOffers} / 视图 {$syncStatus.pendingViews}）</span>
        {/if}
        <span class="view-divider"></span>
        <strong>最近成功</strong> {lastSyncAt ? lastSyncAt.replace('T', ' ').slice(0, 19) : '从未'}
      </div>
      <div>{$syncStatus.message || '尚未同步'}</div>
      {#if $syncStatus.phase === 'error'}
        {#if $syncStatus.hint}
          <div class="hint">{$syncStatus.hint}</div>
        {/if}
        <div class="button-row">
          <button class="btn" aria-disabled={busy ? 'true' : undefined}
            aria-busy={busy ? 'true' : undefined} on:click={() => void run()}>
            {busy ? '同步中…' : '重试同步'}
          </button>
        </div>
      {/if}
    </div>

    {#if conflicts.length > 0}
      <div class="sync-status phase-error">
        <div><strong>上次同步冲突 {conflicts.length} 条</strong>（已保留较新版本）</div>
        <ul class="group-list">
          {#each conflicts.slice(0, 8) as conflict (conflict.id)}
            <li>
              <span class="plan-title">{conflict.title}</span>
              <span class="group-total">
                {conflict.winner === 'remote' ? '保留远端' : '保留本机'}
                · {conflict.localUpdatedAt.slice(0, 16)} / {conflict.remoteUpdatedAt.slice(0, 16)}
              </span>
              <span class="button-row">
                <button class="btn" aria-disabled={busy ? 'true' : undefined}
            aria-busy={busy ? 'true' : undefined} on:click={() => void choose(conflict.id, 'local')}>
                  保留本机
                </button>
                <button class="btn" aria-disabled={busy ? 'true' : undefined}
            aria-busy={busy ? 'true' : undefined} on:click={() => void choose(conflict.id, 'remote')}>
                  保留远端
                </button>
              </span>
            </li>
          {/each}
        </ul>
        {#if conflicts.length > 8}
          <div class="hint">另有 {conflicts.length - 8} 条…</div>
        {/if}
      </div>
    {/if}

    {#if notice}
      <p class="hint">{notice}</p>
    {/if}
    {#if error && $syncStatus.phase !== 'error'}
      <div class="sync-status phase-error">
        <div><strong>{error}</strong></div>
        {#if diagnosis?.hint}
          <div class="hint">{diagnosis.hint}</div>
        {/if}
        {#if diagnosis?.retryable}
          <div class="button-row">
            <button class="btn" aria-disabled={busy ? 'true' : undefined}
            aria-busy={busy ? 'true' : undefined} on:click={() => void run()}>
              {busy ? '重试中…' : '重试同步'}
            </button>
          </div>
        {/if}
      </div>
    {/if}
