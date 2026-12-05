import { describe, expect, it, vi } from 'vitest';
import {
  debounce,
  parseAmount,
  parseDateLoose,
  parsePaste,
  providerFromUrl,
  rowToOffer
} from '../src/lib/paste';

const TODAY = '2026-11-29';

describe('批量粘贴解析', () => {
  it('解析竖线分隔的一行', () => {
    const [row] = parsePaste(
      'wiro | 学生 $200 额度 | $200 | 2026-12-05 | https://wiro.ai/student | 学生,限时',
      TODAY
    );
    expect(row.ok).toBe(true);
    expect(row.provider).toBe('wiro');
    expect(row.title).toBe('学生 $200 额度');
    expect(row.grant).toMatchObject({ unit: 'usd', amount: 200 });
    expect(row.deadline).toBe('2026-12-05');
    expect(row.url).toBe('https://wiro.ai/student');
    expect(row.tags).toEqual(['学生', '限时']);
  });

  it('支持中文表头映射', () => {
    const [row] = parsePaste(
      '平台|标题|额度|截止|链接\nqoder | 每日 100 credits | 100 credits | 12月5日 | https://qoder.com',
      TODAY
    );
    expect(row.ok).toBe(true);
    expect(row.provider).toBe('qoder');
    expect(row.grant).toMatchObject({ unit: 'credits', amount: 100 });
    expect(row.deadline).toBe('2026-12-05');
  });

  it('链接只允许 http(s)，危险协议整行报错', () => {
    const [row] = parsePaste('wiro | 标题 | $10 | | javascript:alert(1)', TODAY);
    expect(row.ok).toBe(false);
    expect(row.error).toContain('http');
  });

  it('支持 Tab 分隔并从链接推断平台', () => {
    const [row] = parsePaste('capy\t无限 DeepSeek\t无限\t\thttps://capy.ai', TODAY);
    expect(row.ok).toBe(true);
    expect(row.provider).toBe('capy');
    expect(row.grant).toMatchObject({ unit: 'tokens', unlimited: true });
    expect(row.url).toBe('https://capy.ai/');
  });

  it('无效行给出原因而不是静默丢弃', () => {
    const [row] = parsePaste('| 只有标题', TODAY);
    expect(row.ok).toBe(false);
    expect(row.error).toBeTruthy();

    const [badDate] = parsePaste('wiro | 标题 | $10 | 不知道哪天', TODAY);
    expect(badDate.ok).toBe(false);
    expect(badDate.error).toContain('日期');
  });

  it('跳过空行与注释', () => {
    expect(parsePaste('\n# 注释\n', TODAY)).toEqual([]);
  });
});

describe('数值与日期解析', () => {
  it('金额、单位与无限额度', () => {
    expect(parseAmount('$200')).toMatchObject({ unit: 'usd', amount: 200 });
    expect(parseAmount('100 credits')).toMatchObject({ unit: 'credits', amount: 100 });
    expect(parseAmount('1.5k tokens')).toMatchObject({ unit: 'tokens', amount: 1500 });
    expect(parseAmount('无限')).toMatchObject({ unit: 'tokens', unlimited: true });
    expect(parseAmount('')).toBeNull();
  });

  it('宽松日期', () => {
    expect(parseDateLoose('2026/12/5', TODAY)).toBe('2026-12-05');
    expect(parseDateLoose('12-05', TODAY)).toBe('2026-12-05');
    expect(parseDateLoose('12月5日', TODAY)).toBe('2026-12-05');
    expect(parseDateLoose('截止 2026-12-05', TODAY)).toBe('2026-12-05');
    expect(parseDateLoose('2026-02-30', TODAY)).toBeNull();
  });

  it('从链接推断平台 slug', () => {
    expect(providerFromUrl('https://www.wiro.ai/student')).toBe('wiro');
    expect(providerFromUrl('https://api.qoder.com/v1')).toBe('qoder');
    expect(providerFromUrl('not a url')).toBe('');
  });
});

describe('rowToOffer', () => {
  it('金额生成余额类型，无限生成限速类型', () => {
    const [money] = parsePaste('wiro | 学生额度 | $200', TODAY);
    expect(rowToOffer(money).assetType).toBe('balance');

    const [unlimited] = parsePaste('capy | 无限模型 | 无限', TODAY);
    expect(rowToOffer(unlimited).assetType).toBe('rate_limit');
  });

  it('截止日写入领取窗口', () => {
    const [row] = parsePaste('wiro | 学生额度 | $200 | 2026-12-05', TODAY);
    expect(rowToOffer(row).claimWindow?.end).toBe('2026-12-05');
  });
});

describe('中文日期带年份', () => {
  it('带年份的中文日期按写的年份解析，不退回今天所在年', () => {
    expect(parseDateLoose('2027年1月5日', TODAY)).toBe('2027-01-05');
    expect(parseDateLoose('2026年12月5日', TODAY)).toBe('2026-12-05');
    expect(parseDateLoose('2027年12月31日前', TODAY)).toBe('2027-12-31');
  });

  it('未写年份仍按今天所在年补，非法日期返回 null', () => {
    expect(parseDateLoose('12月5日', TODAY)).toBe('2026-12-05');
    expect(parseDateLoose('2027年2月30日', TODAY)).toBeNull();
  });
});

describe('debounce', () => {
  it('连续调用只执行最后一次，cancel 丢弃，flush 立即执行', () => {
    vi.useFakeTimers();
    try {
      const calls: number[] = [];
      const d = debounce((n: number) => calls.push(n), 200);

      d.run(1);
      d.run(2);
      d.run(3);
      expect(calls).toEqual([]);
      vi.advanceTimersByTime(199);
      expect(calls).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(calls).toEqual([3]);

      d.run(4);
      d.cancel();
      vi.advanceTimersByTime(500);
      expect(calls).toEqual([3]);

      d.run(5);
      d.flush();
      expect(calls).toEqual([3, 5]);
      vi.advanceTimersByTime(500);
      expect(calls).toEqual([3, 5]);
    } finally {
      vi.useRealTimers();
    }
  });
});
