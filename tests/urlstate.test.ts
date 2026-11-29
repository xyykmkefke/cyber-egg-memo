import { describe, expect, it } from 'vitest';
import { defaultFilter } from '../src/lib/filter';
import { decodeFilterHash, encodeFilterHash, isDefaultFilter } from '../src/lib/urlstate';

describe('URL 筛选状态', () => {
  it('默认筛选不写入 hash', () => {
    expect(encodeFilterHash(defaultFilter())).toBe('');
    expect(isDefaultFilter(defaultFilter())).toBe(true);
  });

  it('编码后能无损还原', () => {
    const filter = {
      ...defaultFilter(),
      q: '学生',
      claim: ['open' as const],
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
