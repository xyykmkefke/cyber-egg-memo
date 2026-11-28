import { describe, expect, it } from 'vitest';
import { addDays, diffDays, periodKey, todayISO } from '../src/lib/dates';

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
