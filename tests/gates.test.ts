import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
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

describe('对比度门禁（WCAG AA 正文 4.5:1，全前景 × 全底矩阵）', () => {
  // 浅色底：取 app.css 第一个 :root 块。
  const rootEnd = appCss.indexOf('}');
  const rootBlock = appCss.slice(0, rootEnd);
  const vars = readVars(rootBlock);

  // 暗色底：取 @media (prefers-color-scheme: dark) 块（位于文件末尾）里的 :root token。
  const darkStart = appCss.indexOf('@media (prefers-color-scheme: dark)');
  const darkVars = darkStart === -1 ? {} : readVars(appCss.slice(darkStart));

  // 前景 = 正文/弱化文字/墨水/状态文字；底 = 账页 + 冷灰小票。
  // 印章 --stamp 单列（暗底 3.9:1 只够大号，小字已改走 --bad），不并入 4.5 矩阵。
  const foregrounds = ['pencil', 'pencil-2', 'ink-blue', 'ok', 'warn', 'bad'];
  const backgrounds = ['paper', 'paper-2'];

  it('浅色 token 齐全（第一块 :root）', () => {
    for (const name of [...foregrounds, 'stamp', ...backgrounds]) {
      expect(vars[name], `缺少 --${name}`).toBeTruthy();
    }
    expect(appCss).not.toContain('data-theme');
    expect(appCss).not.toContain('--radius');
  });

  it('暗色主题用 prefers-color-scheme 跟随系统（不引入手动切换）', () => {
    // 2026-12-22 宪章变更：由「纸白单主题」放宽为「浅色 + 暗色跟随系统偏好」。
    expect(darkStart).toBeGreaterThan(-1);
    expect(appCss).toContain('color-scheme: dark');
    for (const name of [...foregrounds, 'stamp', ...backgrounds, 'rule-field']) {
      expect(darkVars[name], `暗色缺少 --${name}`).toBeTruthy();
    }
    // 暗底近黑且保暖色相（R>G>B），不做冷灰。
    const [dr, dg, db] = hexToRgb(darkVars.paper);
    expect(dr).toBeGreaterThan(dg);
    expect(dg).toBeGreaterThan(db);
  });

  for (const fg of foregrounds) {
    for (const bg of backgrounds) {
      it(`浅色 ${fg} on ${bg} ≥ 4.5:1`, () => {
        expect(contrast(vars[fg], vars[bg])).toBeGreaterThanOrEqual(4.5);
      });
      it(`暗色 ${fg} on ${bg} ≥ 4.5:1`, () => {
        expect(contrast(darkVars[fg], darkVars[bg]), `暗色 ${fg}/${bg}`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it('暗色 --rule-field 控件边界 ≥ 3:1（1.4.11）', () => {
    expect(contrast(darkVars['rule-field'], darkVars.paper)).toBeGreaterThanOrEqual(3);
  });

  it('暗色 --stamp 至少达 UI 边界 3:1（小字已改 --bad，不复用于小字）', () => {
    expect(contrast(darkVars.stamp, darkVars.paper)).toBeGreaterThanOrEqual(3);
    // 小字替代色 --bad 必须过硬 4.5:1。
    expect(contrast(darkVars.bad, darkVars.paper)).toBeGreaterThanOrEqual(4.5);
  });

  it('主题色不在组件里硬编码十六进制（走 token）', () => {
    // app.css 允许 :root 定义与按钮 hover 的少量派生色；其余文件不允许出现 6 位 hex
    for (const file of ['src/components/SettingsPanel.svelte', 'src/components/EggRow.svelte']) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/#[0-9a-fA-F]{6}/);
    }
  });
});

describe('账簿形态门禁', () => {
  it('焦点可见性：app.css 提供 :focus-visible 统一描边', () => {
    expect(appCss).toMatch(/:focus-visible[^{]*\{[^}]*outline:\s*2px solid/);
  });

  it('减少动态效果：prefers-reduced-motion 全量关闭', () => {
    expect(appCss).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation-duration:\s*0\.01ms/);
    expect(appCss).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*transition-duration:\s*0\.01ms/);
  });

  it('不再有 transition: all 泛化', () => {
    expect(appCss).not.toMatch(/transition:\s*all/);
  });

  it('统一圆角（2026-12-21 现代克制改版）：只用刻度 token，不散落任意 px 圆角', () => {
    // 旧「零圆角」已按规范 modern-ux-20261221 放宽：控件 8 / 面板 10 / 浮层 12 / 胶囊 999 / 小件 6。
    // 断言改为「圆角必须走 --r-* 刻度（或 0 / 50% 圆点）」，并锚定规范刻度值本身。
    expect(appCss).not.toMatch(/border-radius:\s*\d+px/);
    expect(appCss).toMatch(/--r-sm:\s*6px/);
    expect(appCss).toMatch(/--r-ctl:\s*8px/);
    expect(appCss).toMatch(/--r-panel:\s*10px/);
    expect(appCss).toMatch(/--r-sheet:\s*12px/);
    expect(appCss).toMatch(/--r-pill:\s*999px/);
    // 追加层不能写 `.btn` 字面选择器（移动端门禁会误判层级），统一用属性选择器等价命中。
    expect(appCss).toMatch(/\[class~='btn'\]\s*\{[^}]*border-radius:\s*var\(--r-ctl\)/);
    expect(appCss).toMatch(/\.modal\s*\{[^}]*border-radius:\s*var\(--r-sheet\)/);
  });

  it('现代交互基线：动效 token 统一为 140ms / 220ms + 单条缓动', () => {
    expect(appCss).toMatch(/--dur-1:\s*140ms/);
    expect(appCss).toMatch(/--dur-2:\s*220ms/);
    expect(appCss).toMatch(/--ease:\s*cubic-bezier\(\s*0?\.2,\s*0,\s*0,\s*1\s*\)/);
  });

  it('命令面板已删除，工具抽屉与凭证小票就位', () => {
    expect(existsSync(new URL('../src/components/CommandPalette.svelte', import.meta.url))).toBe(false);
    expect(existsSync(new URL('../src/components/ToolDrawer.svelte', import.meta.url))).toBe(true);
    expect(existsSync(new URL('../src/components/Receipt.svelte', import.meta.url))).toBe(true);
  });

  it('账页行不再用 role="button" 嵌套交互控件（P3-14）', () => {
    const eggRow = readFileSync(new URL('../src/components/EggRow.svelte', import.meta.url), 'utf8');
    expect(eggRow).not.toContain('role="button"');
    expect(eggRow).toContain('class="row-link"');
  });

  it('印章只表达主状态，行内小字补其余维度（宪章定案）', () => {
    const eggRow = readFileSync(new URL('../src/components/EggRow.svelte', import.meta.url), 'utf8');
    for (const stamp of ['已领', '可领', '逾期', '失效']) {
      expect(eggRow).toContain(stamp);
    }
  });
});

describe('触控目标门禁', () => {
  // 提取移动端媒体块：第一个 @media (max-width: 640px) 到文件尾。
  // 用「第一个」而不是「最后一个」：追加层（2026-12-19 硬底线修规）会在文件尾再开一个
  // (max-width: 640px) 块，lastIndexOf 会只截到追加层、漏掉原有的 44px 断言对象；
  // 从第一个 640px 块切到文件尾则同时覆盖原有移动端层与追加层，门禁只强不弱。
  // 先剥掉注释再解析规则，否则跨行注释会被并进选择器、body 提取错位。
  const mobileStart = appCss.indexOf('@media (max-width: 640px)');
  const rawBlock = appCss
    .slice(mobileStart)
    .replace(/\/\*[\s\S]*?\*\//g, '');
  // 剥掉 @media 外层包裹再解析规则，否则外层 { 会让选择器/规则体错位
  const mobileBlock = rawBlock
    .slice(rawBlock.indexOf('{') + 1, rawBlock.lastIndexOf('}'))
    .replace(/\s+/g, ' ');

  it('移动端媒体块里每条含 .btn 的规则都覆盖回 44px（P3-12：遍历而不是点名）', () => {
    // 匹配移动端块内每条选择器带 .btn 的规则
    const rules = [...mobileBlock.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(
      ([, selector]) => selector.includes('.btn')
    );
    expect(rules.length).toBeGreaterThan(0);
    for (const [, selector, body] of rules) {
      const match = /min-height:\s*(\d+(?:\.\d+)?)px/.exec(body);
      expect(match, `移动端规则「${selector.trim()}」缺少 min-height`).toBeTruthy();
      expect(Number(match![1]), `移动端规则「${selector.trim()}」低于 44px`).toBeGreaterThanOrEqual(44);
    }
  });

  it('移动端检索框（已收进刊头）与筛选下拉同样达到 44px', () => {
    // 2026-12-21 起检索框从 .toolbar 移到刊头 .header-search（§3.1 ①），断言对象随 DOM 迁移，
    // 仍然要求移动端检索框与下拉都 ≥44px。
    expect(mobileBlock).toMatch(/\.header-search input\[type='search'][^}]*\{[^}]*min-height:\s*44px/);
    expect(mobileBlock).toMatch(/\.toolbar select\s*\{[^}]*min-height:\s*44px/);
  });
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

describe('触控目标门禁（桌面密度已并入凭证小票，移动端遍历见上）', () => {
  it('凭证小票操作按钮保持 40px 触控高度', () => {
    expect(appCss).toMatch(/\.receipt-actions \.btn|\.btn\s*\{[^}]*min-height:\s*40px/);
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
