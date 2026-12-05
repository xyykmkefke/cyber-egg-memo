import { describe, expect, it } from 'vitest';
import {
  ACQUISITION_LABELS,
  ACQUISITION_MODES,
  ACCESS_CHANNELS,
  API_COMPATS,
  ASSET_TYPES,
  CADENCES,
  CLAIM_LABELS,
  CREDENTIALS,
  ELIGIBILITIES,
  HOLDING_LABELS,
  LABELS,
  OFFER_STATUSES,
  RESET_CYCLES,
  UNITS,
  formatAmount,
  label
} from '../src/lib/labels';
import { CLAIM_STATES, HOLDING_STATES } from '../src/lib/status';

/**
 * 界面文案全部走 labels.ts 的查表；漏一个键会直接在列表/编辑器里露出英文字段值。
 * 这里把「枚举取值 → 中文标签」的完整性钉住，新增枚举而忘配文案时会变红。
 */
const ENUM_GROUPS: Array<[string, string[]]> = [
  ['资产类型 ASSET_TYPES', ASSET_TYPES],
  ['单位 UNITS', UNITS],
  ['资格 ELIGIBILITIES', ELIGIBILITIES],
  ['领取方式 ACQUISITION_MODES', ACQUISITION_MODES],
  ['周期 CADENCES', CADENCES],
  ['接入渠道 ACCESS_CHANNELS', ACCESS_CHANNELS],
  ['API 兼容 API_COMPATS', API_COMPATS],
  ['凭证 CREDENTIALS', CREDENTIALS],
  ['重置周期 RESET_CYCLES', RESET_CYCLES],
  ['记录状态 OFFER_STATUSES', OFFER_STATUSES]
];

describe('标签完整性', () => {
  for (const [name, values] of ENUM_GROUPS) {
    it(`${name} 每个取值都有中文标签`, () => {
      const missing = values.filter((value) => !LABELS[value]);
      expect(missing).toEqual([]);
    });

    it(`${name} 枚举列表无重复取值`, () => {
      expect(new Set(values).size).toBe(values.length);
    });
  }

  it('领取方式在 ACQUISITION_LABELS 中也齐全', () => {
    expect(ACQUISITION_MODES.filter((value) => !ACQUISITION_LABELS[value])).toEqual([]);
  });

  it('领取状态 CLAIM_STATES 全部有标签', () => {
    expect(CLAIM_STATES.filter((value) => !CLAIM_LABELS[value])).toEqual([]);
  });

  it('持有状态 HOLDING_STATES 全部有标签', () => {
    expect(HOLDING_STATES.filter((value) => !HOLDING_LABELS[value])).toEqual([]);
  });

  it('标签表里没有空串标签', () => {
    const blank = [LABELS, ACQUISITION_LABELS, CLAIM_LABELS, HOLDING_LABELS].flatMap((map) =>
      Object.entries(map)
        .filter(([, text]) => text.trim() === '')
        .map(([key]) => key)
    );
    expect(blank).toEqual([]);
  });

  it('none 在通用表里显示「无」，领取方式单独保留「无需领取」', () => {
    expect(label('none')).toBe('无');
    expect(ACQUISITION_LABELS.none).toBe('无需领取');
  });
});

describe('label / formatAmount', () => {
  it('已知取值返回中文，未知取值原样返回，空值返回空串', () => {
    expect(label('coupon')).toBe('代金券');
    expect(label('sms_quota')).toBe('sms_quota');
    expect(label(undefined)).toBe('');
    expect(label('')).toBe('');
  });

  it('金额按单位格式化，未知单位退回原始键', () => {
    expect(formatAmount({ unit: 'usd', amount: 12 })).toBe('$12');
    expect(formatAmount({ unit: 'cny', amount: 1500 })).toBe('¥1.5K');
    expect(formatAmount({ unit: 'tokens', amount: 2_000_000 })).toBe('2M tokens');
    expect(formatAmount({ unit: 'sms', amount: 3 })).toBe('3 sms');
  });

  it('无限额度与缺省数量只显示单位', () => {
    expect(formatAmount({ unit: 'requests', unlimited: true })).toBe('请求 ∞');
    expect(formatAmount({ unit: 'gb' })).toBe('GB');
  });

  it('存量数据里的 null / NaN 数量按未填处理，不显示字面量 null', () => {
    expect(formatAmount({ unit: 'usd', amount: null as never })).toBe('USD');
    expect(formatAmount({ unit: 'tokens', amount: Number.NaN })).toBe('tokens');
    expect(formatAmount({ unit: 'cny', amount: Number.POSITIVE_INFINITY })).toBe('CNY');
  });
});