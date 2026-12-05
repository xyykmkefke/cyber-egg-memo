import { describe, expect, it } from 'vitest';
import {
  PROVIDER_ALIASES,
  canonicalProvider,
  normalizeProvider,
  providerAliasTarget
} from '../src/lib/providers';
import { dedupeKey } from '../src/lib/transfer';
import { makeOffer } from './factory';

describe('平台归一', () => {
  it('小写、空白与下划线转连字符、去掉非法字符与首尾连字符', () => {
    expect(normalizeProvider('  Open AI ')).toBe('open-ai');
    expect(normalizeProvider('silicon_flow')).toBe('silicon-flow');
    expect(normalizeProvider('--Together--AI--')).toBe('together-ai');
    expect(normalizeProvider('GitHub   Copilot')).toBe('github-copilot');
  });

  it('中文或纯符号输入归一为空串（调用方必须校验后再入库）', () => {
    expect(normalizeProvider('阿里云')).toBe('');
    expect(normalizeProvider('★')).toBe('');
    expect(canonicalProvider('讯飞')).toBe('');
  });

  it('常见别名映射到规范 slug', () => {
    expect(canonicalProvider('ChatGPT')).toBe('openai');
    expect(canonicalProvider('GLM')).toBe('zhipu');
    expect(canonicalProvider('Kimi')).toBe('moonshot');
  });

  it('原型链上的键按普通平台名处理，不返回函数', () => {
    expect(canonicalProvider('constructor')).toBe('constructor');
    expect(typeof canonicalProvider('constructor')).toBe('string');
    expect(providerAliasTarget('constructor')).toBeNull();
  });

  it('别名表的目标值本身已是规范 slug，归一幂等', () => {
    for (const target of Object.values(PROVIDER_ALIASES)) {
      expect(normalizeProvider(target)).toBe(target);
      expect(canonicalProvider(target)).toBe(target);
    }
    expect(canonicalProvider(canonicalProvider('claude'))).toBe('anthropic');
  });
});

describe('去重键依赖平台 slug', () => {
  it('标题与截止日相同、平台不同时不是重复项', () => {
    const a = makeOffer({ id: 'a', provider: 'aliyun', title: '新用户额度' });
    const b = makeOffer({ id: 'b', provider: 'baidu', title: '新用户额度' });
    expect(dedupeKey(a)).not.toBe(dedupeKey(b));
  });

  it('别名写法与规范 slug 视为同一条', () => {
    const a = makeOffer({ id: 'a', provider: 'ChatGPT', title: '免费额度' });
    const b = makeOffer({ id: 'b', provider: 'openai', title: '免费额度' });
    expect(dedupeKey(a)).toBe(dedupeKey(b));
  });
});
describe('providerAliasTarget', () => {
  it('别名返回目标 slug，规范写法与非 slug 原文返回 null', () => {
    expect(providerAliasTarget('ChatGPT')).toBe('openai');
    expect(providerAliasTarget('deep-seek')).toBe('deepseek');
    expect(providerAliasTarget('openai')).toBeNull();
    expect(providerAliasTarget('阿里云')).toBeNull();
    expect(providerAliasTarget('')).toBeNull();
  });
});
