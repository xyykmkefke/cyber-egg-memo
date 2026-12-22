import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  _resetEditorContextForTest,
  forgetPlatform,
  recallPlatform,
  rememberPlatform
} from '../src/lib/editor-context';

/**
 * 「记一笔」降认知摩擦的两条核心断言（2026-12-22 UX）：
 *  ① 首屏只露必填：可选取组默认**不渲染**（折叠时零高度，而非仅 aria-expanded=false 仍撑高）。
 *  ② 连记保留上下文：保存成功后同一分册再开一笔，平台 slug / 展示名照旧。
 *
 * 折叠行为用源码结构断言（本仓 vitest 是 node 环境，无 DOM，组件靠 readFileSync 读源码断言，
 * 与 tests/gates.test.ts 一致）；连记保留用纯函数真行为断言。
 */

describe('① 首屏只露必填：可选取组默认不占高度', () => {
  const src = readFileSync(new URL('../src/components/EggEditor.svelte', import.meta.url), 'utf8');

  it('新开一笔可选取组收进 {#if showMore} 条件渲染（收起零高度），首屏只剩 slug + 标题', () => {
    // 默认收起：编辑既有记录才展开（showMore = !isNew）。
    expect(src).toMatch(/let\s+showMore\s*=\s*!isNew/);

    // 条件渲染而非只把 aria-expanded 置 false：用一个 {#if showMore} 真正包裹可选区块。
    const open = src.indexOf('{#if showMore}');
    expect(open).toBeGreaterThan(-1);
    const body = src.indexOf('id="editor-more"');
    expect(body).toBeGreaterThan(open);

    // 折叠块的闭合紧随其后（{/if} 之后就是同级的 {#if error}）。
    const afterBlock = src.indexOf('{#if error}');
    expect(afterBlock).toBeGreaterThan(body);

    // 02–06 五个可选取组必须落在 {#if showMore} … {/if} 之内：收起时不渲染 → 不占高度。
    for (const no of ['02', '03', '04', '05', '06']) {
      const idx = src.indexOf(`<span class="no">${no}</span>`, body);
      expect(idx, `分组 ${no} 应在折叠块内`).toBeGreaterThan(body);
      expect(idx, `分组 ${no} 应在折叠块闭合前`).toBeLessThan(afterBlock);
    }

    // 首屏基本信息块只保留两个必填（平台 slug + 标题）：「平台展示名」等已移入折叠区。
    const basicStart = src.indexOf('<span class="t">基本信息</span>');
    const basicEnd = body;
    const basicBlock = src.slice(basicStart, basicEnd);
    expect(basicBlock).toContain('平台（slug）*');
    expect(basicBlock).toContain('标题 *');
    expect(basicBlock).not.toContain('平台展示名');
  });
});

describe('② 连记保留上下文：保存后同分册重开沿用平台', () => {
  beforeEach(() => _resetEditorContextForTest());

  it('保存后同分册重开保留 slug+展示名；切分册 / 取消 / 空 slug 均不保留', () => {
    // 保存成功 → 记住平台（viewKey 代表当前分册）。
    rememberPlatform('claude', 'Claude', '#f=abc');
    // 同分册再开一笔：完整沿用。
    expect(recallPlatform('#f=abc')).toEqual({ provider: 'claude', providerLabel: 'Claude' });

    // 取回的是副本：调用方乱改不污染内存上下文。
    const peek = recallPlatform('#f=abc');
    if (peek) peek.provider = 'hacked';
    expect(recallPlatform('#f=abc')?.provider).toBe('claude');

    // 切换分册（视图签名变化）→ 不保留，避免跨账本污染。
    expect(recallPlatform('#f=zzz')).toBeNull();

    // 取消 / 关闭（forgetPlatform）→ 不保留。
    forgetPlatform();
    expect(recallPlatform('#f=abc')).toBeNull();

    // 空 slug 不记：不会带出一个空平台。
    rememberPlatform('   ', 'X', '');
    expect(recallPlatform('')).toBeNull();
  });
});
