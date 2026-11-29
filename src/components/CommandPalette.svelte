<script lang="ts">
  import { onMount } from 'svelte';
  import { focusTrap } from '../lib/modal';

  export let onClose: () => void;
  export let onAction: (id: string) => void;
  export let syncEnabled = false;

  interface Command {
    id: string;
    label: string;
    keywords: string;
  }

  const commands: Command[] = [
    { id: 'new', label: '新增记录', keywords: 'new add 新建 添加' },
    { id: 'search', label: '聚焦搜索框', keywords: 'search find 搜索' },
    { id: 'paste', label: '批量粘贴', keywords: 'paste import 导入 粘贴' },
    { id: 'data', label: '导入 / 导出 / 快照', keywords: 'data export import backup 备份' },
    ...(syncEnabled
      ? [{ id: 'sync', label: '打开同步', keywords: 'sync gist 同步' }]
      : []),
    { id: 'insights', label: '统计与建议', keywords: 'stats insight 统计' },
    { id: 'settings', label: '设置（主题 / 字号）', keywords: 'settings theme font 设置' },
    { id: 'clear', label: '清空筛选', keywords: 'clear filter 筛选' }
  ];

  let query = '';
  let active = 0;
  let input: HTMLInputElement;

  $: filtered = commands.filter((command) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${command.label} ${command.keywords}`.toLowerCase().includes(q);
  });
  $: if (active >= filtered.length) active = 0;

  onMount(() => {
    input?.focus();
  });

  function run(id: string): void {
    onClose();
    onAction(id);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      active = Math.min(filtered.length - 1, active + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      active = Math.max(0, active - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[active] ?? filtered[0];
      if (target) run(target.id);
    }
  }
</script>

<div class="modal-backdrop" role="presentation" on:click|self={onClose}>
  <div
    class="modal command-modal"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    use:focusTrap={{ onEscape: onClose }}
  >
    <div class="modal-header">
      <h2>命令</h2>
      <button class="btn ghost" on:click={onClose}>关闭</button>
    </div>

    <input
      class="command-input"
      data-autofocus
      bind:this={input}
      bind:value={query}
      on:keydown={onKeydown}
      placeholder="输入命令，↑↓ 选择，Enter 执行"
      aria-label="命令搜索"
    />

    <ul class="command-list">
      {#each filtered as command, index (command.id)}
        <li>
          <button
            class="command-item"
            class:on={index === active}
            on:mouseenter={() => (active = index)}
            on:click={() => run(command.id)}
          >{command.label}</button>
        </li>
      {/each}
      {#if filtered.length === 0}
        <li class="hint">没有匹配的命令。</li>
      {/if}
    </ul>
  </div>
</div>
