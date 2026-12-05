import { describe, expect, it } from 'vitest';
import { defaultFilter } from '../src/lib/filter';
import { decodeFilterHash, encodeFilterHash } from '../src/lib/urlstate';

describe('URL 筛选状态', () => {
  it('默认筛选不写入 hash', () => {
    expect(encodeFilterHash(defaultFilter())).toBe('');
  });

  it('编码后能无损还原', () => {
    const filter = {
      ...defaultFilter(),
      q: '学生',
      claim: ['open' as const],
      holding: ['held' as const],
      assetType: ['coupon' as const],
      unit: ['usd' as const],
      eligibility: ['student' as const],
      mode: ['apply' as const],
      access: ['api' as const],
      deadline: 'next7' as const,
      review: 'due' as const,
      tags: ['限时', '学生'],
      tagsMode: 'any' as const,
      priority: [1, 2],
      sort: 'urgency' as const
    };
    const hash = encodeFilterHash(filter);
    expect(hash.startsWith('f=')).toBe(true);
    expect(decodeFilterHash(`#${hash}`)).toEqual(filter);
  });

  it('无法识别的 hash 返回 null', () => {
    expect(decodeFilterHash('#f=%%%')).toBeNull();
    expect(decodeFilterHash('#other=1')).toBeNull();
    expect(decodeFilterHash('')).toBeNull();
  });

  it('超长查询编码时与解码同口径截断', () => {
    const filter = { ...defaultFilter(), q: 'x'.repeat(130) };
    const hash = encodeFilterHash(filter);
    expect(decodeFilterHash(`#${hash}`)?.q).toHaveLength(120);
    expect(hash).toBe(encodeFilterHash({ ...filter, q: 'x'.repeat(120) }));
  });

  it('丢弃非法枚举值', () => {
    const payload = encodeFilterHash({
      ...defaultFilter(),
      claim: ['nope' as never]
    });
    expect(decodeFilterHash(`#${payload}`)).toEqual(defaultFilter());
  });

  it('恢复时裁剪超长标签', () => {
    const raw = btoa(JSON.stringify({ t: ['x'.repeat(80), 'ok'] }));
    const decoded = decodeFilterHash(`#f=${raw.replace(/\+/g, '-').replace(/\//g, '_')}`);
    expect(decoded?.tags).toEqual(['ok']);
  });
});

describe('平台筛选的 URL 往返', () => {
  it('非 slug 平台（中文名）也能往返，不因归一为空被丢掉', () => {
    const filter = { ...defaultFilter(), provider: ['阿里云'] };
    const hash = encodeFilterHash(filter);
    expect(decodeFilterHash(`#${hash}`)).toEqual(filter);
  });

  it('别名写法恢复时归一为规范 slug', () => {
    const post = (data: unknown): string => {
      const raw = btoa(JSON.stringify(data));
      return `#f=${raw.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    };
    expect(decodeFilterHash(post({ p: ['ChatGPT'] }))?.provider).toEqual(['openai']);
  });
});
