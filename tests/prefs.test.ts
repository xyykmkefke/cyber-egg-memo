import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPrefs, loadPrefs, savePrefs, type Prefs } from '../src/lib/prefs';

/**
 * prefs 依赖 localStorage 与 document.documentElement（`dataset.font` 会写成 `data-font` 属性），
 * 测试环境是 node，这里用最小桩替代：attrs 存真实属性名，dataset 用 Proxy 做 camelCase 映射。
 */
const storage = new Map<string, string>();
const attrs: Record<string, string> = {};

const dataset = new Proxy({} as Record<string, string>, {
  get: (_target, prop: string) => attrs[`data-${prop}`],
  set: (_target, prop: string, value: string) => {
    attrs[`data-${prop}`] = value;
    return true;
  },
  deleteProperty: (_target, prop: string) => {
    delete attrs[`data-${prop}`];
    return true;
  }
});

function stubEnvironment(): void {
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, String(value)),
    removeItem: (key: string) => void storage.delete(key),
    clear: () => storage.clear(),
    key: (index: number) => Array.from(storage.keys())[index] ?? null,
    get length() {
      return storage.size;
    }
  } as Storage;
  (globalThis as unknown as { document: Document }).document = {
    documentElement: {
      dataset,
      removeAttribute: (name: string) => void delete attrs[name]
    }
  } as unknown as Document;
}

beforeEach(() => {
  storage.clear();
  for (const key of Object.keys(attrs)) delete attrs[key];
  stubEnvironment();
});

afterEach(() => {
  delete (globalThis as unknown as { document?: Document }).document;
  delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
});

/** 全套默认值：字号标准 / 密度标准 / 动效跟随系统 */
const DEFAULTS: Prefs = { font: 'standard', density: 'std', motion: 'auto' };

describe('偏好读取', () => {
  it('没有存储或损坏时回退默认值', () => {
    expect(loadPrefs()).toEqual(DEFAULTS);

    storage.set('cyber-egg-prefs', '{not json');
    expect(loadPrefs()).toEqual(DEFAULTS);
  });

  it('丢弃非法枚举值，保留合法项', () => {
    storage.set(
      'cyber-egg-prefs',
      JSON.stringify({ theme: 'neon', font: 'large', density: 'huge', motion: 'sometimes' })
    );
    expect(loadPrefs()).toEqual({ font: 'large', density: 'std', motion: 'auto' });
  });

  it('旧版本的 theme 字段被忽略（账簿主题不再有暗色）', () => {
    storage.set('cyber-egg-prefs', JSON.stringify({ theme: 'dark', font: 'small' }));
    const prefs = loadPrefs();
    expect(prefs).not.toHaveProperty('theme');
    expect(prefs.font).toBe('small');
  });
});

describe('偏好应用与保存', () => {
  it('应用字号写 data-font 属性', () => {
    applyPrefs({ font: 'small', density: 'std', motion: 'auto' });
    expect(attrs['data-font']).toBe('small');

    applyPrefs({ font: 'standard', density: 'std', motion: 'auto' });
    expect(attrs['data-font']).toBe('standard');
  });

  it('保存后能读回同一份偏好', () => {
    const prefs: Prefs = { font: 'large', density: 'compact', motion: 'reduce' };
    savePrefs(prefs);
    expect(JSON.parse(storage.get('cyber-egg-prefs') ?? '{}')).toEqual(prefs);
    expect(loadPrefs()).toEqual(prefs);
    expect(attrs['data-font']).toBe('large');
  });
});

/* —— 新增：密度 / 动效两条真断言（写入 data 属性即 CSS 生效开关；刷新重新 applyPrefs 后仍在）—— */

describe('密度设置', () => {
  it('紧凑写 data-density，模拟刷新重新应用后仍保留', () => {
    savePrefs({ font: 'standard', density: 'compact', motion: 'auto' });
    expect(attrs['data-density']).toBe('compact');

    // 模拟刷新：先清掉 DOM 上的属性，再从存储读回并重新 applyPrefs
    delete attrs['data-density'];
    const reloaded = loadPrefs();
    expect(reloaded.density).toBe('compact');
    applyPrefs(reloaded);
    expect(attrs['data-density']).toBe('compact');
  });
});

describe('动效设置', () => {
  it('减少写 data-motion，auto 交给系统；模拟刷新后仍保留', () => {
    savePrefs({ font: 'standard', density: 'std', motion: 'reduce' });
    expect(attrs['data-motion']).toBe('reduce');

    delete attrs['data-motion'];
    const reloaded = loadPrefs();
    expect(reloaded.motion).toBe('reduce');
    applyPrefs(reloaded);
    expect(attrs['data-motion']).toBe('reduce');

    // auto：属性写 auto（不强制 reduce），系统偏好照常生效
    savePrefs({ ...reloaded, motion: 'auto' });
    expect(attrs['data-motion']).toBe('auto');
  });
});
