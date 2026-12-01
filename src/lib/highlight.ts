export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 把查询词在纯文本里高亮；先按原文切分再逐段转义，避免 {@html} 注入。
 * 注意不能先转义再匹配：那样查询词会命中 `&amp;` 之类的实体内部（搜 "amp"
 * 会把实体拆开显示成 `&amp;`），也会让 `&lt;` 这类转义序列被部分包进 mark。
 */
export function highlight(text: string, query: string): string {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(escapeRegExp);
  if (tokens.length === 0) return escapeHtml(text);

  const pattern = new RegExp(`(${tokens.join('|')})`, 'gi');
  return text
    .split(pattern)
    .map((part, index) => (index % 2 === 1 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)))
    .join('');
}