import { describe, expect, it } from 'vitest';
import {
  addDays,
  diffDays,
  msUntilNextDay,
  windowIssue,
  periodKey,
  relativeMinutes,
  todayISO
} from '../src/lib/dates';

describe('dates', () => {
  it('todayISO 使用 Asia/Shanghai 时区', () => {
    expect(todayISO(new Date('2026-11-29T15:59:00Z'))).toBe('2026-11-29');
    expect(todayISO(new Date('2026-11-29T16:30:00Z'))).toBe('2026-11-30');
  });

  it('addDays 跨月与跨年', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('addDays 拒绝非法输入与超出可表示年份的结果', () => {
    expect(addDays('not-a-date', 1)).toBe('');
    expect(addDays('2026-01-01', 1e8)).toBe('');
    expect(addDays('9999-12-31', 7)).toBe('');
  });

  it('diffDays 按日粒度', () => {
    expect(diffDays('2026-11-29', '2026-12-05')).toBe(6);
    expect(diffDays('2026-12-05', '2026-11-29')).toBe(-6);
  });

  it('periodKey 按节奏生成周期键', () => {
    expect(periodKey('2026-11-29', 'once')).toBe('once');
    expect(periodKey('2026-11-29', 'daily')).toBe('2026-11-29');
    expect(periodKey('2026-11-29', 'monthly')).toBe('2026-11');
    expect(periodKey('2026-11-29', 'weekly')).toBe('2026-W48');
    // ISO 周跨年：2027-01-01 属于 2026 年第 53 周。
    expect(periodKey('2027-01-01', 'weekly')).toBe('2026-W53');
  });
});

describe('跨零点刷新', () => {
  it('msUntilNextDay 按上海时区算到下一个零点', () => {
    // 2026-11-30T00:00:00Z = 上海 08:00 → 距次日零点 16 小时
    expect(msUntilNextDay(new Date('2026-11-30T00:00:00.000Z'))).toBe(16 * 3_600_000);
    // 2026-11-30T15:59:59Z = 上海 23:59:59 → 还差 1 秒
    expect(msUntilNextDay(new Date('2026-11-30T15:59:59.000Z'))).toBe(1_000);
    // 带毫秒
    expect(msUntilNextDay(new Date('2026-11-30T15:59:59.500Z'))).toBe(500);
  });
});

describe('零点边界', () => {
  it('正好零点时返回整天的毫秒数', () => {
    // 2026-11-30T16:00:00Z = 上海 12-01 00:00:00
    expect(msUntilNextDay(new Date('2026-11-30T16:00:00.000Z'))).toBe(86_400_000);
  });
});

describe('相对分钟数', () => {
  it('relativeMinutes 向下取整，未来按 0，非法输入返回 null', () => {
    const now = Date.parse('2026-11-29T12:00:00.000Z');
    expect(relativeMinutes('2026-11-29T11:58:00.000Z', now)).toBe(2);
    expect(relativeMinutes('2026-11-29T11:59:01.000Z', now)).toBe(0);
    expect(relativeMinutes('2026-11-29T12:05:00.000Z', now)).toBe(0);
    expect(relativeMinutes('2026-11-29T10:00:00.000Z', new Date(now))).toBe(120);
    expect(relativeMinutes('', now)).toBeNull();
    expect(relativeMinutes('not-a-date', now)).toBeNull();
  });
});

describe('时间窗口校验', () => {
  it('起止倒挂时给出提示，缺一端或顺序正确时不报错', () => {
    expect(windowIssue('2026-12-31', '2026-12-01')).toBe('领取/可用截止不能早于开始日期');
    expect(windowIssue('2026-12-01', '2026-12-31')).toBeNull();
    expect(windowIssue('2026-12-01', undefined)).toBeNull();
    expect(windowIssue(undefined, undefined)).toBeNull();
  });
});
