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

/** 把查询词在纯文本里高亮；先转义 HTML，避免 {@html} 注入。 */
export function highlight(text: string, query: string): string {
  const safe = escapeHtml(text);
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => escapeRegExp(escapeHtml(token)));
  if (tokens.length === 0) return safe;
  const pattern = new RegExp(`(${tokens.join('|')})`, 'gi');
  return safe.replace(pattern, '<mark>$1</mark>');
}
