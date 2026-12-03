import type {
  AccessChannel,
  AcquisitionMode,
  ApiCompat,
  AssetType,
  Cadence,
  Credential,
  Eligibility,
  OfferStatus,
  ResetCycle,
  Unit
} from './types';

export const ASSET_TYPES: AssetType[] = [
  'balance',
  'coupon',
  'token_quota',
  'credits',
  'membership',
  'trial',
  'api_access',
  'storage',
  'compute',
  'rate_limit',
  'other'
];

export const UNITS: Unit[] = [
  'usd',
  'cny',
  'tokens',
  'credits',
  'points',
  'requests',
  'messages',
  'hours',
  'days',
  'months',
  'gb',
  'seats',
  'count',
  'percent',
  'multiplier'
];

export const ELIGIBILITIES: Eligibility[] = [
  'student',
  'edu_email',
  'new_user',
  'general',
  'developer',
  'open_source',
  'research',
  'enterprise',
  'invite'
];

export const ACQUISITION_MODES: AcquisitionMode[] = [
  'none',
  'auto',
  'manual',
  'code',
  'apply',
  'recharge',
  'invite'
];

export const CADENCES: Cadence[] = ['once', 'daily', 'weekly', 'monthly'];

export const ACCESS_CHANNELS: AccessChannel[] = ['api', 'client', 'ide', 'web', 'cli', 'cloud', 'other'];

export const API_COMPATS: ApiCompat[] = ['openai', 'anthropic', 'gemini', 'native', 'none'];

export const CREDENTIALS: Credential[] = ['api_key', 'oauth', 'account', 'none'];

export const RESET_CYCLES: ResetCycle[] = ['none', 'daily', 'weekly', 'monthly', 'yearly'];

export const OFFER_STATUSES: OfferStatus[] = ['unclaimed', 'claimed', 'available', 'invalid'];

export const LABELS: Record<string, string> = {
  balance: '余额',
  coupon: '代金券',
  token_quota: 'Token 额度',
  credits: '积分',
  membership: '会员权益',
  trial: '试用',
  api_access: '限免 API',
  storage: '存储',
  compute: '算力',
  rate_limit: '限速/无限',
  other: '其它',

  usd: 'USD',
  cny: 'CNY',
  tokens: 'tokens',
  points: '积分',
  requests: '请求',
  messages: '消息',
  hours: '小时',
  days: '天',
  months: '月',
  gb: 'GB',
  seats: '席位',
  count: '个',
  percent: '%',
  multiplier: '倍',

  student: '学生',
  edu_email: '教育邮箱',
  new_user: '新用户',
  general: '所有人',
  developer: '开发者',
  open_source: '开源项目',
  research: '科研',
  enterprise: '企业',
  invite: '邀请制',

  none: '无需领取',
  auto: '自动到账',
  manual: '手动领取',
  code: '兑换码',
  apply: '申请/认证',
  recharge: '充值触发',

  once: '一次性',
  daily: '每日',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',

  api: 'API',
  client: '客户端',
  ide: 'IDE',
  web: '网页',
  cli: 'CLI',
  cloud: '云控制台',

  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  native: '厂商原生',

  api_key: 'API Key',
  oauth: 'OAuth',
  account: '账号登录',

  unclaimed: '未领',
  claimed: '已领',
  available: '可用',
  invalid: '已失效'
};

export function label(value: string | undefined): string {
  if (!value) return '';
  return LABELS[value] ?? value;
}

export const ACQUISITION_LABELS: Record<string, string> = {
  none: '无需领取',
  auto: '自动到账',
  manual: '手动领取',
  code: '兑换码',
  apply: '申请/认证',
  recharge: '充值触发',
  invite: '邀请'
};

export const CLAIM_LABELS: Record<string, string> = {
  not_started: '未开始',
  open: '可领',
  closed: '已截止',
  claimed: '已领',
  auto: '自动到账',
  not_required: '无需领取',
  invalid: '已失效'
};

export const HOLDING_LABELS: Record<string, string> = {
  none: '无',
  held: '持有',
  partial: '部分用完',
  used_up: '已用完',
  expired: '已过期'
};

export function formatAmount(grant: { unit: string; amount?: number; unlimited?: boolean }): string {
  const unit = LABELS[grant.unit] ?? grant.unit;
  if (grant.unlimited) return `${unit} ∞`;
  // 旧版本清空数字框会落库 null/NaN；按「未填」只显示单位，而不是字面量「$null」。
  if (typeof grant.amount !== 'number' || !Number.isFinite(grant.amount)) return unit;
  const n = grant.amount;
  const compact =
    Math.abs(n) >= 1_000_000
      ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
      : Math.abs(n) >= 1_000
        ? `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
        : String(n);
  if (grant.unit === 'usd') return `$${compact}`;
  if (grant.unit === 'cny') return `¥${compact}`;
  return `${compact} ${unit}`;
}

