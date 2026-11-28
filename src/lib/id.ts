/** 时间前缀 + 随机段，便于按创建时间粗略排序。 */
export function newId(): string {
  const ts = Date.now().toString(36).padStart(9, '0');
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);
  return `${ts}-${rand}`;
}
