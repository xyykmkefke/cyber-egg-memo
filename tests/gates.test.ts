import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeOffer } from './factory';
import { applyFilter, defaultFilter, facetCount, facetCounts } from '../src/lib/filter';
import { ACCESS_CHANNELS, ASSET_TYPES } from '../src/lib/labels';
import { CLAIM_STATES, HOLDING_STATES } from '../src/lib/status';

const appCss = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');

const TODAY = '2026-11-29';

describe('性能门禁', () => {
  const offers = Array.from({ length: 1000 }, (_, index) =>
    makeOffer({
      id: `o${index}`,
      provider: `provider-${index % 25}`,
      title: `额度 ${index}`,
      tags: [`tag-${index % 10}`],
      eligibility: index % 2 === 0 ? ['student'] : ['general'],
      grants: [{ unit: 'usd', amount: index, scope: 'total' }],
      createdAt: `2026-11-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z`
    })
  );

  it('1000 条记录筛选 + 排序低于 150ms', () => {
    const filter = {
      ...defaultFilter(),
      claim: ['open' as const],
      deadline: 'next30' as const,
      sort: 'urgency' as const
    };
    const started = performance.now();
    const result = applyFilter(offers, filter, TODAY);
    const cost = performance.now() - started;

    expect(result.length).toBeGreaterThan(500);
    expect(cost).toBeLessThan(150);
  });

  it('并列键较多时 smart 排序仍在预算内', () => {
    const ties = Array.from({ length: 1000 }, (_, index) =>
      makeOffer({
        id: `t${index}`,
        provider: `p${index % 5}`,
        title: `同标题 ${index % 10}`,
        priority: (index % 3) as 0 | 1 | 2,
        claimWindow: { end: '2026-12-05' },
        grants: [{ unit: 'usd', amount: 1, scope: 'total' }]
      })
    );
    const filter = { ...defaultFilter(), sort: 'smart' as const };
    const started = performance.now();
    const result = applyFilter(ties, filter, TODAY);
    const cost = performance.now() - started;

    expect(result).toHaveLength(1000);
    expect(cost).toBeLessThan(150);
  });

  it('1000 条记录全部筛选分组计数低于 300ms', () => {
    const filter = { ...defaultFilter(), claim: ['open' as const], deadline: 'next30' as const };
    const started = performance.now();
    const counts = [
      ...CLAIM_STATES.map((value) => facetCount(offers, filter, 'claim', value, TODAY)),
      ...HOLDING_STATES.map((value) => facetCount(offers, filter, 'holding', value, TODAY)),
      ...ASSET_TYPES.map((value) => facetCount(offers, filter, 'assetType', value, TODAY)),
      ...ACCESS_CHANNELS.map((value) => facetCount(offers, filter, 'access', value, TODAY))
    ];
    const cost = performance.now() - started;

    expect(counts.length).toBeGreaterThan(20);
    expect(counts.some((count) => count > 0)).toBe(true);
    expect(cost).toBeLessThan(300);

    // 精确计数：只断言 some>0 时，分组实现算错也会通过。
    expect(facetCount(offers, filter, 'claim', 'open', TODAY)).toBe(1000);
    expect(facetCount(offers, filter, 'claim', 'closed', TODAY)).toBe(0);
    expect(facetCount(offers, filter, 'holding', 'none', TODAY)).toBe(1000);
    expect(facetCount(offers, filter, 'assetType', 'token_quota', TODAY)).toBe(1000);
    expect(facetCount(offers, filter, 'unit', 'usd', TODAY)).toBe(1000);
    expect(facetCount(offers, filter, 'eligibility', 'student', TODAY)).toBe(500);
    expect(facetCount(offers, filter, 'eligibility', 'general', TODAY)).toBe(500);
    expect(facetCount(offers, filter, 'provider', 'provider-0', TODAY)).toBe(40);
    expect(facetCount(offers, filter, 'mode', 'manual', TODAY)).toBe(1000);
    expect(facetCount(offers, filter, 'access', 'api', TODAY)).toBe(1000);

    // 批量计数：一次扫描 7 个 claim chip，应显著快于逐个调用。
    const batchStart = performance.now();
    const batch = facetCounts(offers, filter, 'claim', CLAIM_STATES, TODAY);
    const batchCost = performance.now() - batchStart;
    expect(batch.open).toBe(1000);
    expect(batchCost).toBeLessThan(100);
  });
});

/* ------------------------------------------------------------------ */
/* 对比度门禁（WCAG AA 正文 4.5:1）                                     */
/* ------------------------------------------------------------------ */

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16)
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function readVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const match of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) {
    vars[match[1]] = match[2];
  }
  return vars;
}

describe('对比度门禁', () => {
  const lightStart = appCss.indexOf('@media (prefers-color-scheme: light)');
  const themes: Array<[string, Record<string, string>]> = [
    ['dark', readVars(appCss.slice(0, lightStart))],
    ['light', readVars(appCss.slice(lightStart))]
  ];

  for (const [name, theme] of themes) {
    it(`${name} 主题正文与弱化文字达到 4.5:1`, () => {
      expect(theme.text).toBeTruthy();
      expect(theme.muted).toBeTruthy();
      expect(contrast(theme.text, theme.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.muted, theme.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.text, theme.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.muted, theme.surface)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('搜索性能门禁', () => {
  const offers = Array.from({ length: 1000 }, (_, index) =>
    makeOffer({
      id: `s${index}`,
      provider: `provider-${index % 25}`,
      title: `额度 ${index}`,
      tags: [`tag-${index % 10}`],
      notes: index % 7 === 0 ? '学生认证后可领，附赠教育邮箱权益' : '',
      claimUrl: `https://provider-${index % 25}.example.com/claim/${index}`,
      acquisition: {
        mode: 'apply',
        cadence: 'once',
        requirements: index % 3 === 0 ? ['学生证', '教育邮箱'] : []
      }
    })
  );

  it('1000 条记录带关键词（含链接/申请要求字段）筛选低于 150ms', () => {
    const filter = { ...defaultFilter(), q: '学生证' };
    const started = performance.now();
    const result = applyFilter(offers, filter, TODAY);
    const cost = performance.now() - started;

    expect(result.length).toBeGreaterThan(200);
    expect(cost).toBeLessThan(150);
  });

  it('1000 条记录按链接域名搜索低于 150ms', () => {
    const filter = { ...defaultFilter(), q: 'provider-7.example.com' };
    const started = performance.now();
    const result = applyFilter(offers, filter, TODAY);
    const cost = performance.now() - started;

    expect(result.length).toBe(40);
    expect(cost).toBeLessThan(150);
  });
});

describe('触控目标门禁', () => {
  it('移动端行内操作按钮覆盖回 44px 触控高度', () => {
    // 密度规则 `.row-actions .btn` 选择器比 `.btn` 更具体，只写移动端 `.btn` 覆盖不住，
    // 结果手机上「标记已领/复制/删除」仍是 26px 高。
    expect(appCss).toMatch(/@media \(max-width: 640px\)[\s\S]*?\.row-actions \.btn[^{]*\{[^}]*min-height:\s*44px/);
  });

  it('桌面仍保留 26px 密度规则', () => {
    expect(appCss).toMatch(/\.row-actions \.btn\s*\{[^}]*min-height:\s*26px/);
  });
});

describe('版本文档对账门禁', () => {
  // v1.8.0–v1.8.2 曾出现 package.json 已是 1.8.2、README/STATUS 还写 1.7.9/v1.8.0 的漂移，
  // 发布链补 tag 时才发现。这里把两处对外版本点钉到 package.json 上。
  const pkgVersion = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  ).version as string;
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  const lock = JSON.parse(
    readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')
  ) as { version?: string; lockfileVersion?: number; packages?: Record<string, { version?: string }> };
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const status = readFileSync(new URL('../STATUS.md', import.meta.url), 'utf8');

  it('check 脚本对 warning 也失败', () => {
    expect(pkg.scripts?.check).toContain('--fail-on-warnings');
  });

  it('package-lock 根版本与 package.json 一致', () => {
    expect(lock.version).toBe(pkgVersion);
    expect(lock.packages?.['']?.version).toBe(pkgVersion);
    expect(lock.lockfileVersion).toBe(3);
  });

  it('README 最后更新行与 package.json 同版本', () => {
    const match = /最后更新：[^\n]*（v(\d+\.\d+\.\d+)）/.exec(readme);
    expect(match?.[1]).toBe(pkgVersion);
  });

  it('README 状态行与 package.json 同版本', () => {
    const match = /## 状态\s*\n+\s*已完成（v(\d+\.\d+\.\d+)，/.exec(readme);
    expect(match?.[1]).toBe(pkgVersion);
  });

  it('STATUS 在线地址行与 package.json 同版本', () => {
    const match = /在线地址：\S+\s*（v(\d+\.\d+\.\d+)，支持 Gist 同步）/.exec(status);
    expect(match?.[1]).toBe(pkgVersion);
  });
});

describe('README 视图列表对账', () => {
  const viewBar = readFileSync(new URL('../src/components/ViewBar.svelte', import.meta.url), 'utf8');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const presetNames = [...viewBar.matchAll(/name: '([^']+)'/g)].map((match) => match[1]);

  it('README 功能表列全 ViewBar 的每个预设视图', () => {
    const list = /-\s*\*\*视图\*\*：([^；]+)；/.exec(readme)?.[1] ?? '';
    expect(presetNames.length).toBeGreaterThan(3);
    for (const name of presetNames) expect(list).toContain(name);
  });
});
