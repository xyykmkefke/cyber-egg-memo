import { describe, expect, it } from 'vitest';
import { escapeHtml, highlight } from '../src/lib/highlight';

describe('搜索高亮', () => {
  it('大小写不敏感并包裹 mark', () => {
    expect(highlight('Wiro 学生额度', 'wiro')).toBe('<mark>Wiro</mark> 学生额度');
  });

  it('多关键词分别高亮', () => {
    expect(highlight('学生 免费 API', '学生 API')).toBe(
      '<mark>学生</mark> 免费 <mark>API</mark>'
    );
  });

  it('先转义 HTML，避免注入', () => {
    expect(escapeHtml('<b>"x"</b>')).toBe('&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
    expect(highlight('<script>alert(1)</script>', 'script')).not.toContain('<script>');
  });

  it('空查询原样返回（已转义）', () => {
    expect(highlight('a & b', '   ')).toBe('a &amp; b');
  });
});
