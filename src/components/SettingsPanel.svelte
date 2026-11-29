<script lang="ts">
  import { focusTrap } from '../lib/modal';
  import { loadPrefs, savePrefs, type FontPref, type ThemePref } from '../lib/prefs';

  export let onClose: () => void;

  let prefs = loadPrefs();

  const themes: Array<{ value: ThemePref; label: string }> = [
    { value: 'system', label: '跟随系统' },
    { value: 'light', label: '浅色' },
    { value: 'dark', label: '深色' }
  ];

  const fonts: Array<{ value: FontPref; label: string }> = [
    { value: 'small', label: '小' },
    { value: 'standard', label: '标准' },
    { value: 'large', label: '大' }
  ];

  function setTheme(theme: ThemePref): void {
    prefs = { ...prefs, theme };
    savePrefs(prefs);
  }

  function setFont(font: FontPref): void {
    prefs = { ...prefs, font };
    savePrefs(prefs);
  }

  function reset(): void {
    prefs = { theme: 'system', font: 'standard' };
    savePrefs(prefs);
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
      <h2>设置</h2>
      <button class="btn ghost" on:click={onClose}>关闭</button>
    </div>

    <details class="section" open>
      <summary>主题</summary>
      <p class="hint">只影响本机，不参与同步。</p>
      <div class="button-row">
        {#each themes as item (item.value)}
          <button
            class="chip"
            class:on={prefs.theme === item.value}
            on:click={() => setTheme(item.value)}
          >{item.label}</button>
        {/each}
      </div>
    </details>

    <details class="section" open>
      <summary>字号</summary>
      <p class="hint">会缩放入口、卡片、筛选与弹窗中的文字。</p>
      <div class="button-row">
        {#each fonts as item (item.value)}
          <button
            class="chip"
            class:on={prefs.font === item.value}
            on:click={() => setFont(item.value)}
          >{item.label}</button>
        {/each}
      </div>
    </details>

    <div class="button-row">
      <button class="btn" on:click={reset}>恢复默认</button>
    </div>
  </div>
</div>
