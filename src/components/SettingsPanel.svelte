<script lang="ts">
  import { loadPrefs, savePrefs, type FontPref } from '../lib/prefs';

  let prefs = loadPrefs();

  const fonts: Array<{ value: FontPref; label: string }> = [
    { value: 'small', label: '小' },
    { value: 'standard', label: '标准' },
    { value: 'large', label: '大' }
  ];

  function setFont(font: FontPref): void {
    prefs = { ...prefs, font };
    savePrefs(prefs);
  }

  function reset(): void {
    prefs = { font: 'standard' };
    savePrefs(prefs);
  }
</script>

<details class="section" open>
  <summary>字号</summary>
  <p class="hint">只影响本机，不参与同步。会缩放入口、账页、筛选与弹窗中的文字。</p>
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

<details class="section">
  <summary>手势</summary>
  <p class="hint">账页行上左滑标记已领（仅可领 / 未开始），右滑删除；点标题打开凭证。批量操作先勾选行首方框。</p>
</details>
