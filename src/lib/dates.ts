import type { Cadence } from './types';

const SHANGHAI = 'Asia/Shanghai';

/** 统一时区下的「今天」，业务代码禁止自行 new Date() 取日期。 */
export function todayISO(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
  return parts;
}

/**
 * 距「业务时区（默认上海）下一个零点」的毫秒数，用于跨零点刷新「今天」。
 * 页面长期开着不动时，`today` 不刷新会让到期/可领状态停在昨天。
 */
export function msUntilNextDay(now: Date = new Date(), timeZone = SHANGHAI): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(now);
  const at = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const elapsed =
    ((at('hour') % 24) * 3_600 + at('minute') * 60 + at('second')) * 1_000 +
    now.getMilliseconds();
  return 86_400_000 - elapsed;
}

/** 起止日期倒挂时返回提示；缺一端或顺序正常返回 null。 */
export function windowIssue(start?: string, end?: string): string | null {
  if (!start || !end) return null;
  return start > end ? '领取/可用截止不能早于开始日期' : null;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + days);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.toISOString().slice(0, 10);
  // 年份超过 9999 时 toISOString 给出 +010000-01-01，slice 后不是合法日期串，必须丢弃。
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '';
}

/** ISO 时间戳距 now 的整分钟数（向下取整，未来时间按 0 计）；空串或非法时间返回 null。 */
export function relativeMinutes(iso: string, now: number | Date = Date.now()): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  const nowMs = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(ms) || !Number.isFinite(nowMs)) return null;
  return Math.max(0, Math.floor((nowMs - ms) / 60_000));
}

export function diffDays(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** daily → 日期；weekly → ISO 周；monthly → 年月；once → once。 */
export function periodKey(today: string, cadence: Cadence | undefined): string {
  const c = cadence ?? 'once';
  if (c === 'once') return 'once';
  if (c === 'daily') return today;
  if (c === 'monthly') return today.slice(0, 7);
  if (c === 'weekly') return isoWeekKey(today);
  return today;
}

export function isoWeekKey(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const year = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}
