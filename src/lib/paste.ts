import { canonicalProvider } from './providers';
import type { AssetType, Grant, Offer, Unit } from './types';

export interface PasteRow {
  line: number;
  raw: string;
  provider: string;
  title: string;
  grant: Grant | null;
  deadline: string | null;
  url: string;
  tags: string[];
  notes: string;
  ok: boolean;
  error?: string;
}

const HEADER_ALIASES: Record<string, string> = {
  平台: 'provider',
  provider: 'provider',
  厂商: 'provider',
  站点: 'provider',
  标题: 'title',
  title: 'title',
  名称: 'title',
  额度: 'amount',
  金额: 'amount',
  amount: 'amount',
  quota: 'amount',
  单位: 'unit',
  unit: 'unit',
  截止: 'deadline',
  截止日: 'deadline',
  截止日期: 'deadline',
  到期: 'deadline',
  有效期: 'deadline',
  deadline: 'deadline',
  链接: 'url',
  领取链接: 'url',
  url: 'url',
  标签: 'tags',
  tags: 'tags',
  备注: 'notes',
  notes: 'notes'
};

const UNIT_HINTS: Array<[RegExp, Unit]> = [
  [/\$|usd|美元|美金/i, 'usd'],
  [/¥|rmb|cny|人民币|元/i, 'cny'],
  [/token|词元/i, 'tokens'],
  [/credit|授信/i, 'credits'],
  [/积分|point/i, 'points'],
  [/request|请求|次/i, 'requests'],
  [/message|消息/i, 'messages'],
  [/hour|小时/i, 'hours'],
  [/day|天/i, 'days'],
  [/month|月/i, 'months'],
  [/gb/i, 'gb'],
  [/seat|席位/i, 'seats'],
  [/%|percent/i, 'percent'],
  [/倍|multiplier/i, 'multiplier']
];

function splitLine(line: string): string[] {
  if (line.includes('\t')) return line.split('\t').map((cell) => cell.trim());
  if (line.includes('|')) {
    const cells = line.split('|').map((cell) => cell.trim());
    while (cells.length > 0 && cells[0] === '') cells.shift();
    while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
    return cells;
  }
  if (line.includes('，') && !line.includes(',')) return line.split('，').map((cell) => cell.trim());
  if (line.includes(',')) return line.split(',').map((cell) => cell.trim());
  return [line.trim()];
}

function mapHeader(cells: string[]): Record<string, number> | null {
  const columns: Record<string, number> = {};
  cells.forEach((cell, index) => {
    const key = HEADER_ALIASES[cell.trim().toLowerCase().replace(/\s+/g, '')];
    if (key && columns[key] === undefined) columns[key] = index;
  });
  return columns.provider !== undefined && columns.title !== undefined ? columns : null;
}

export function providerFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const skip = new Set(['www', 'api', 'app', 'docs', 'm', 'labs', 'platform', 'console', 'cloud']);
    const label = host.split('.').find((part) => part && !skip.has(part)) ?? '';
    return canonicalProvider(label);
  } catch {
    return '';
  }
}

export function parseAmount(
  text: string,
  unitHint = ''
): { unit: Unit; amount?: number; unlimited?: boolean } | null {
  const raw = `${text} ${unitHint}`.trim();
  if (!raw) return null;

  const unlimited = /无限|unlimited|∞|inf/i.test(raw);
  const match = /(\d+(?:[.,]\d+)?)\s*([kKmM]?)/.exec(raw);
  let amount: number | undefined;
  if (match) {
    amount = Number(match[1].replace(',', ''));
    const suffix = (match[2] ?? '').toLowerCase();
    if (suffix === 'k') amount *= 1_000;
    if (suffix === 'm') amount *= 1_000_000;
  }
  if (amount === undefined && !unlimited) return null;

  let unit: Unit = unlimited && amount === undefined ? 'tokens' : 'usd';
  for (const [pattern, candidate] of UNIT_HINTS) {
    if (pattern.test(raw)) {
      unit = candidate;
      break;
    }
  }
  return { unit, amount, unlimited: unlimited || undefined };
}

function buildDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

/** 宽松日期解析：2026-12-05 / 2026/12/5 / 12-05 / 12月5日；缺年份按今天所在年补。 */
export function parseDateLoose(text: string, today: string): string | null {
  const cleaned = text
    .replace(/^(截止|到期|有效期至|until|by|deadline)[:：\s]*/i, '')
    .trim();
  if (!cleaned) return null;

  const full = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(cleaned);
  if (full) return buildDate(Number(full[1]), Number(full[2]), Number(full[3]));

  // 「2027年1月5日」这类带年份的中文写法必须先于「12月5日」匹配，
  // 否则会被补成今天所在年，把明年的日期悄悄解析成已过期的今年日期。
  const chineseFull = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/.exec(cleaned);
  if (chineseFull) {
    return buildDate(Number(chineseFull[1]), Number(chineseFull[2]), Number(chineseFull[3]));
  }

  const year = Number(today.slice(0, 4));
  const monthDay = /(\d{1,2})[-/.](\d{1,2})/.exec(cleaned);
  if (monthDay) return buildDate(year, Number(monthDay[1]), Number(monthDay[2]));

  const chinese = /(\d{1,2})\s*月\s*(\d{1,2})\s*日?/.exec(cleaned);
  if (chinese) return buildDate(year, Number(chinese[1]), Number(chinese[2]));

  return null;
}

function parseTags(text: string): string[] {
  return text
    .split(/[,，;；\s]+/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .filter((tag, index, arr) => arr.indexOf(tag) === index)
    .slice(0, 10);
}

function parseLine(
  line: number,
  raw: string,
  columns: Record<string, number> | null,
  today: string
): PasteRow {
  const cells = splitLine(raw);
  const get = (key: string, fallback: number): string => {
    if (columns) {
      const index = columns[key];
      return index === undefined ? '' : (cells[index] ?? '').trim();
    }
    return (cells[fallback] ?? '').trim();
  };

  const urlText = get('url', 4);
  const provider = canonicalProvider(get('provider', 0)) || providerFromUrl(urlText);
  const title = get('title', 1).slice(0, 120);
  const amountText = get('amount', 2);
  const unitText = get('unit', -1);
  const deadlineText = get('deadline', 3);
  const tagsText = get('tags', 5);
  const notes = get('notes', 6);

  let error = '';
  if (!title) error = '缺少标题';
  else if (!provider) error = '缺少平台（需英文 slug）';

  let grant: Grant | null = null;
  if (!error && amountText) {
    const parsed = parseAmount(amountText, unitText);
    if (!parsed) {
      error = `无法识别额度：${amountText}`;
    } else {
      grant = { unit: parsed.unit, scope: 'total' };
      if (parsed.amount !== undefined) grant.amount = parsed.amount;
      if (parsed.unlimited) grant.unlimited = true;
    }
  }

  let deadline: string | null = null;
  if (!error && deadlineText) {
    deadline = parseDateLoose(deadlineText, today);
    if (!deadline) error = `无法识别日期：${deadlineText}`;
  }

  let url = '';
  if (!error && urlText) {
    try {
      const parsed = new URL(urlText);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') url = parsed.toString();
      else error = '链接必须是 http(s)';
    } catch {
      error = `无法识别链接：${urlText}`;
    }
  }

  return {
    line,
    raw,
    provider,
    title,
    grant,
    deadline,
    url,
    tags: parseTags(tagsText),
    notes,
    ok: !error,
    error: error || undefined
  };
}

/**
 * 批量粘贴解析。每行一条，字段用 Tab / `|` / 逗号分隔。
 * 默认列序：平台 | 标题 | 额度 | 截止日 | 链接 | 标签 | 备注；首行含表头时按表头映射。
 */
export function parsePaste(text: string, today: string): PasteRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((value, index) => ({ value: value.trim(), line: index + 1 }))
    .filter((entry) => entry.value !== '' && !entry.value.startsWith('#'));

  if (lines.length === 0) return [];

  const columns = mapHeader(splitLine(lines[0].value));
  const body = columns ? lines.slice(1) : lines;

  return body.map((entry) => parseLine(entry.line, entry.value, columns, today));
}

export function rowToOffer(row: PasteRow, now: string = new Date().toISOString()): Offer {
  const unlimited = row.grant?.unlimited === true;
  const money = row.grant?.unit === 'usd' || row.grant?.unit === 'cny';
  const assetType: AssetType = unlimited ? 'rate_limit' : money ? 'balance' : 'token_quota';

  return {
    id: '',
    provider: row.provider,
    title: row.title,
    assetType,
    eligibility: ['general'],
    grants: row.grant ? [row.grant] : [],
    acquisition: { mode: 'manual', cadence: 'once' },
    claimWindow: { end: row.deadline ?? undefined },
    availability: {},
    access: { channels: [], apiCompat: 'none', credential: 'none' },
    status: 'unclaimed',
    tags: row.tags,
    notes: row.notes || undefined,
    claimUrl: row.url || undefined,
    sourceUrl: row.url || undefined,
    priority: 0,
    createdAt: now,
    updatedAt: now,
    rev: 0,
    clientId: ''
  };
}

export interface Debounced<A extends unknown[]> {
  run(...args: A): void;
  flush(): void;
  cancel(): void;
}

/** 轻量防抖：粘贴框逐键输入时避免每次都全量解析。 */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): Debounced<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastArgs: A | null = null;

  return {
    run(...args: A) {
      lastArgs = args;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        if (!lastArgs) return;
        const pending = lastArgs;
        lastArgs = null;
        fn(...pending);
      }, ms);
    },
    flush() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (!lastArgs) return;
      const pending = lastArgs;
      lastArgs = null;
      fn(...pending);
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      lastArgs = null;
    }
  };
}
