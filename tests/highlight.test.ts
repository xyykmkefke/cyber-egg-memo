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

describe('高亮不碰 HTML 实体', () => {
  it('查询词命中实体名字时不拆开实体', () => {
    // 先把 "&" 转义成 "&amp;" 再匹配 "amp"，会让实体被 mark 拆开、页面显示成字面量。
    expect(highlight('a & b', 'amp')).toBe('a &amp; b');
    expect(highlight('a < b', 'lt')).toBe('a &lt; b');
  });

  it('匹配到特殊字符本身时整段高亮且已转义', () => {
    expect(highlight('a & b', '&')).toBe('a <mark>&amp;</mark> b');
    expect(highlight('<b>"x"</b>', 'x')).toBe('&lt;b&gt;&quot;<mark>x</mark>&quot;&lt;/b&gt;');
  });
});
