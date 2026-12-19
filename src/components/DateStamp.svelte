<script lang="ts">
  /**
   * 账簿日期戳：纸面观感的日期输入。
   *
   * 不用原生 type="date"——它的默认观感（yyyy/mm/日 占位、系统日历图标）与账簿纸面不统一。
   * 改成等宽文本 + 归一化：接受 2026-12-31 / 2026/12/31 / 2026年12月31日 / 20261231 / 12-31（补今年）。
   * 归一化不通过时不动数据层，文本框在失焦时回退到上一次合法值；清空照旧存 ''（与原生 date 清空一致）。
   */
  export let value: string | undefined = undefined;
  export let today = '';
  export let placeholder = '2026-12-31';

  let text = value ?? '';
  let invalid = false;
  let lastValue = value;

  // 外部改值（切换记录 / 撤销）时把文本框同步回来。
  $: if (value !== lastValue) {
    lastValue = value;
    text = value ?? '';
    invalid = false;
  }

  function normalize(raw: string): string | null {
    const input = raw.trim();
    if (!input) return '';
    const full = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(input);
    const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(input);
    const short = /^(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(input);
    let year: number;
    let month: number;
    let day: number;
    if (full) {
      year = Number(full[1]);
      month = Number(full[2]);
      day = Number(full[3]);
    } else if (compact) {
      year = Number(compact[1]);
      month = Number(compact[2]);
      day = Number(compact[3]);
    } else if (short && today.length >= 4) {
      year = Number(today.slice(0, 4));
      month = Number(short[1]);
      day = Number(short[2]);
    } else {
      return null;
    }
    if (!Number.isInteger(year) || year < 1900 || year > 2999) return null;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    // 真实存在的日期才算数：2026-02-30 这类要拦下。
    const probe = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== iso) return null;
    return iso;
  }

  function commit(next: string): void {
    text = next;
    invalid = false;
    value = next;
    lastValue = next;
  }

  function onInput(event: Event): void {
    const next = (event.currentTarget as HTMLInputElement).value;
    const iso = normalize(next);
    if (iso === null) {
      invalid = true;
      return;
    }
    text = next;
    invalid = false;
    if (iso !== (value ?? '')) {
      value = iso;
      lastValue = iso;
    }
  }

  function onBlur(): void {
    const iso = normalize(text);
    if (iso === null) {
      // 非法输入不落库，但保留用户输入并给出可读提示（不回退，E-8）。
      invalid = true;
      return;
    }
    commit(iso);
  }

  function fillToday(): void {
    if (!today) return;
    commit(today);
  }
</script>

<span class="date-stamp" class:invalid>
  <input
    type="text"
    inputmode="numeric"
    autocomplete="off"
    spellcheck="false"
    {placeholder}
    aria-invalid={invalid}
    bind:value={text}
    on:input={onInput}
    on:blur={onBlur}
  />
  {#if invalid}
    <span class="date-error" role="alert">日期无效，如 2026-12-31</span>
  {/if}
  {#if !text && today}
    <button type="button" class="date-today" on:click={fillToday}>今天</button>
  {/if}
</span>
