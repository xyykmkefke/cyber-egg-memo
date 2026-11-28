export type AssetType =
  | 'balance'
  | 'coupon'
  | 'token_quota'
  | 'credits'
  | 'membership'
  | 'trial'
  | 'api_access'
  | 'storage'
  | 'compute'
  | 'rate_limit'
  | 'other';

export type Unit =
  | 'usd'
  | 'cny'
  | 'tokens'
  | 'credits'
  | 'points'
  | 'requests'
  | 'messages'
  | 'hours'
  | 'days'
  | 'months'
  | 'gb'
  | 'seats'
  | 'count'
  | 'percent'
  | 'multiplier';

export type Eligibility =
  | 'student'
  | 'edu_email'
  | 'new_user'
  | 'general'
  | 'developer'
  | 'open_source'
  | 'research'
  | 'enterprise'
  | 'invite';

export type AcquisitionMode =
  | 'none'
  | 'auto'
  | 'manual'
  | 'code'
  | 'apply'
  | 'recharge'
  | 'invite';

export type Cadence = 'once' | 'daily' | 'weekly' | 'monthly';

export type AccessChannel = 'api' | 'client' | 'ide' | 'web' | 'cli' | 'cloud' | 'other';

export type ApiCompat = 'openai' | 'anthropic' | 'gemini' | 'native' | 'none';

export type Credential = 'api_key' | 'oauth' | 'account' | 'none';

export type ResetCycle = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export type OfferStatus = 'unclaimed' | 'claimed' | 'invalid' | 'available';

export interface Grant {
  unit: Unit;
  amount?: number;
  unlimited?: boolean;
  scope?: 'total' | 'per_cycle';
  remaining?: number;
  validFrom?: string;
  validUntil?: string;
  validDays?: number;
  reset?: { cycle: ResetCycle; anchor?: string };
}

export interface Acquisition {
  mode: AcquisitionMode;
  cadence?: Cadence;
  lastClaimedPeriod?: string;
  requirements?: string[];
  cost?: { amount: number; unit: 'usd' | 'cny' };
  code?: string;
}

export interface Access {
  channels: AccessChannel[];
  apiCompat: ApiCompat;
  baseUrl?: string;
  credential: Credential;
}

export interface Offer {
  id: string;
  provider: string;
  providerLabel?: string;
  title: string;
  assetType: AssetType;
  eligibility: Eligibility[];
  grants: Grant[];
  quantity?: { total: number; used: number };
  acquisition: Acquisition;
  claimWindow?: { start?: string; end?: string };
  availability?: { start?: string; end?: string };
  usageDeadline?: string;
  access: Access;
  status: OfferStatus;
  claimedAt?: string;
  tags: string[];
  notes?: string;
  claimUrl?: string;
  sourceUrl?: string;
  verifiedAt?: string;
  priority: 0 | 1 | 2;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  rev: number;
  clientId: string;
}

export type OpType = 'create' | 'update' | 'delete' | 'restore';

export interface OpLog {
  opId: string;
  clientId: string;
  ts: string;
  type: OpType;
  entity: 'offer' | 'view';
  recordId: string;
  patch?: unknown;
  /** 已推送到远端后置为 true；旧数据缺省视为待推送。 */
  synced?: boolean;
}

export interface Snapshot {
  id: string;
  createdAt: string;
  schemaVersion: number;
  payload: string;
  /** payload 的 SHA-256，用于回读校验。 */
  hash?: string;
  kind?: 'manual' | 'auto';
}

/**
 * 数据模型版本：v2.2 冻结。
 * Offer / Grant / Access / OpLog 的字段语义视为稳定；新增字段必须可缺省，
 * 破坏性变更须提升 SCHEMA_VERSION 并在 migrations.ts 增加迁移步骤。
 */
export const MODEL_VERSION = '2.2';

/** 本地存储 schema 版本（migrations.ts 负责逐级升级）。 */
export const SCHEMA_VERSION = 2;
