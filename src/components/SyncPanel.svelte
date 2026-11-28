<script lang="ts">
  import { onMount } from 'svelte';
  import {
    clearSyncConfig,
    getLastSyncAt,
    loadSyncConfig,
    refreshPending,
    saveSyncConfig,
    syncNow,
    syncStatus
  } from '../lib/sync';
  import { getClientId } from '../lib/store';

  export let onClose: () => void;

  let owner = '';
  let repo = '';
  let branch = 'main';
  let token = '';
  let deviceId = '';
  let lastSyncAt = '';
  let busy = false;
  let error = '';
  let notice = '';

  onMount(() => {
    void (async () => {
      const config = await loadSyncConfig();
      if (config) {
        owner = config.owner;
        repo = config.repo;
        branch = config.branch;
        token = config.token;
        deviceId = config.deviceId;
      } else {
        deviceId = await getClientId();
      }
      lastSyncAt = await getLastSyncAt();
      await refreshPending();
    })();
  });

  function validate(): boolean {
    error = '';
    if (!owner.trim() || !repo.trim()) {
      error = '请填写仓库 owner 与 repo';
      return false;
    }
    if (!token.trim()) {
      error = '请填写 Personal Access Token';
      return false;
    }
    return true;
  }

  async function save(): Promise<void> {
    notice = '';
    if (!validate()) return;
    const config = await saveSyncConfig({ owner, repo, branch, token, deviceId });
    deviceId = config.deviceId;
    notice = '配置已保存（令牌仅存本机 IndexedDB）';
  }

  async function run(): Promise<void> {
    notice = '';
    if (!validate()) return;
    busy = true;
    try {
      const config = await saveSyncConfig({ owner, repo, branch, token, deviceId });
      const report = await syncNow(config);
      lastSyncAt = report.lastSyncAt;
      notice = `推送 ${report.pushed} 条 · 拉取 ${report.pulled} 条 · 应用 ${report.applied} 条`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  async function forget(): Promise<void> {
    if (!window.confirm('清除本机保存的令牌？记录本身不会删除。')) return;
    await clearSyncConfig();
    token = '';
    notice = '已清除本机令牌';
  }
</script>

<div class="modal-backdrop" role="presentation" on:click|self={onClose}>
  <div class="modal" role="dialog" aria-modal="true">
    <div class="modal-header">
      <h2>同步</h2>
      <button class="btn ghost" on:click={onClose}>关闭</button>
    </div>

    <details class="section" open>
      <summary>GitHub 私有仓</summary>
      <p class="hint">
        使用 Fine-grained PAT，仅授予目标私有仓库的 Contents: Read and write。令牌只存本机 IndexedDB，不写入仓库。
        每个设备只追加自己的 <code>oplog/&lt;设备&gt;.jsonl</code>，拉取时按记录时间合并。
      </p>

      <div class="grid-2">
        <label class="field">
          <span>Owner</span>
          <input bind:value={owner} placeholder="xyykmkefke" />
        </label>
        <label class="field">
          <span>Repo</span>
          <input bind:value={repo} placeholder="cyber-egg-data" />
        </label>
      </div>
      <div class="grid-2">
        <label class="field">
          <span>分支</span>
          <input bind:value={branch} placeholder="main" />
        </label>
        <label class="field">
          <span>设备</span>
          <input value={deviceId} readonly />
        </label>
      </div>
      <label class="field">
        <span>Personal Access Token</span>
        <input bind:value={token} type="password" autocomplete="off" placeholder="github_pat_..." />
      </label>

      <div class="button-row">
        <button class="btn" on:click={() => void save()}>保存配置</button>
        <button class="btn primary" on:click={() => void run()} disabled={busy}>
          {busy ? '同步中…' : '立即同步'}
        </button>
        <button class="btn ghost" on:click={() => void forget()}>清除令牌</button>
      </div>
    </details>

    <div class="sync-status phase-{$syncStatus.phase}">
      <div>
        <strong>待推送</strong> {$syncStatus.pending} 条
        <span class="view-divider"></span>
        <strong>最近同步</strong> {lastSyncAt ? lastSyncAt.replace('T', ' ').slice(0, 19) : '从未'}
      </div>
      <div>{$syncStatus.message || '尚未同步'}</div>
    </div>

    {#if notice}
      <p class="hint">{notice}</p>
    {/if}
    {#if error}
      <p class="error">{error}</p>
    {/if}
  </div>
</div>
