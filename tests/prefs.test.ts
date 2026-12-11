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

describe('偏好读取', () => {
  it('没有存储或损坏时回退默认值', () => {
    expect(loadPrefs()).toEqual({ font: 'standard' });

    storage.set('cyber-egg-prefs', '{not json');
    expect(loadPrefs()).toEqual({ font: 'standard' });
  });

  it('丢弃非法枚举值，保留合法项', () => {
    storage.set('cyber-egg-prefs', JSON.stringify({ theme: 'neon', font: 'large' }));
    expect(loadPrefs()).toEqual({ font: 'large' });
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
    applyPrefs({ font: 'small' });
    expect(attrs['data-font']).toBe('small');

    applyPrefs({ font: 'standard' });
    expect(attrs['data-font']).toBe('standard');
  });

  it('保存后能读回同一份偏好', () => {
    const prefs: Prefs = { font: 'large' };
    savePrefs(prefs);
    expect(JSON.parse(storage.get('cyber-egg-prefs') ?? '{}')).toEqual(prefs);
    expect(loadPrefs()).toEqual(prefs);
    expect(attrs['data-font']).toBe('large');
  });
});
