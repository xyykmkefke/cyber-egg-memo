<script lang="ts">
  import {
    loadPrefs,
    savePrefs,
    type FontPref,
    type DensityPref,
    type MotionPref
  } from '../lib/prefs';

  let prefs = loadPrefs();

  const fonts: Array<{ value: FontPref; label: string }> = [
    { value: 'small', label: '小' },
    { value: 'standard', label: '标准' },
    { value: 'large', label: '大' }
  ];

  const densities: Array<{ value: DensityPref; label: string }> = [
    { value: 'std', label: '标准' },
    { value: 'compact', label: '紧凑' }
  ];

  const motions: Array<{ value: MotionPref; label: string }> = [
    { value: 'auto', label: '跟随系统' },
    { value: 'reduce', label: '减少' }
  ];

  function setFont(font: FontPref): void {
    prefs = { ...prefs, font };
    savePrefs(prefs);
  }

  function setDensity(density: DensityPref): void {
    prefs = { ...prefs, density };
    savePrefs(prefs);
  }

  function setMotion(motion: MotionPref): void {
    prefs = { ...prefs, motion };
    savePrefs(prefs);
  }

  function reset(): void {
    prefs = { font: 'standard', density: 'std', motion: 'auto' };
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

<details class="section" open>
  <summary>密度</summary>
  <p class="hint">只影响本机，不参与同步。紧凑只看收紧账簿行的上下留白，字号与触屏命中区不变，一屏能多看几笔。</p>
  <div class="button-row">
    {#each densities as item (item.value)}
      <button
        class="chip"
        class:on={prefs.density === item.value}
        on:click={() => setDensity(item.value)}
      >{item.label}</button>
    {/each}
  </div>
</details>

<details class="section" open>
  <summary>动效</summary>
  <p class="hint">只影响本机，不参与同步。「跟随系统」沿用系统的减少动态效果偏好；「减少」无论系统如何都关掉过渡与动画。</p>
  <div class="button-row">
    {#each motions as item (item.value)}
      <button
        class="chip"
        class:on={prefs.motion === item.value}
        on:click={() => setMotion(item.value)}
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
