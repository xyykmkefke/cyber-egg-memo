import { describe, expect, it } from 'vitest';
import {
  addDays,
  diffDays,
  monthISO,
  msUntilNextDay,
  windowIssue,
  periodKey,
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

  it('diffDays 按日粒度', () => {
    expect(diffDays('2026-11-29', '2026-12-05')).toBe(6);
    expect(diffDays('2026-12-05', '2026-11-29')).toBe(-6);
  });

  it('periodKey 按节奏生成周期键', () => {
    expect(periodKey('2026-11-29', 'once')).toBe('once');
    expect(periodKey('2026-11-29', 'daily')).toBe('2026-11-29');
    expect(periodKey('2026-11-29', 'monthly')).toBe('2026-11');
    expect(periodKey('2026-11-29', 'weekly')).toMatch(/^2026-W\d{2}$/);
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

describe('月份归桶', () => {
  it('纯日期与月串直接取用', () => {
    expect(monthISO('2026-12-05')).toBe('2026-12');
    expect(monthISO('2026-12')).toBe('2026-12');
  });

  it('带时间的按上海月份折算', () => {
    // 上海 12-01 02:00 = UTC 11-30 18:00
    expect(monthISO('2026-11-30T18:00:00.000Z')).toBe('2026-12');
    // 上海 11-30 23:00 = UTC 11-30 15:00
    expect(monthISO('2026-11-30T15:00:00.000Z')).toBe('2026-11');
  });

  it('斜杠日期也能解析，无法解析时退回原串前缀', () => {
    expect(monthISO('2026/12/05')).toBe('2026-12');
    expect(monthISO('garbage')).toBe('garbage');
  });
});

describe('零点边界', () => {
  it('正好零点时返回整天的毫秒数', () => {
    // 2026-11-30T16:00:00Z = 上海 12-01 00:00:00
    expect(msUntilNextDay(new Date('2026-11-30T16:00:00.000Z'))).toBe(86_400_000);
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
