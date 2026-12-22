import { describe, expect, it } from 'vitest';
import { makeOffer } from './factory';
import {
  canUseInCode,
  checkpointShortText,
  checkpointText,
  claimState,
  clientOnly,
  earliestDeadline,
  holdingState,
  isGrantExpired,
  ledgerDeadline,
  nextCheckpoint,
  reviewDue
} from '../src/lib/status';

const TODAY = '2026-11-29';

describe('claimState', () => {
  it('一次性手动领取：窗口内可领、窗口后截止', () => {
    expect(claimState(makeOffer(), TODAY)).toBe('open');
    expect(claimState(makeOffer(), '2026-12-06')).toBe('closed');
  });

  it('已标记领取则为 claimed', () => {
    expect(claimState(makeOffer({ status: 'claimed' }), TODAY)).toBe('claimed');
  });

  it('窗口未开始时为 not_started，开始当天视为可领', () => {
    expect(claimState(makeOffer({ claimWindow: { start: '2026-11-30' } }), TODAY)).toBe(
      'not_started'
    );
    expect(claimState(makeOffer({ claimWindow: { start: TODAY } }), TODAY)).toBe('open');
  });

  it('每月领取按周期复位', () => {
    const offer = makeOffer({
      acquisition: { mode: 'manual', cadence: 'monthly', lastClaimedPeriod: '2026-11' }
    });
    expect(claimState(offer, '2026-11-29')).toBe('claimed');
    expect(claimState(offer, '2026-12-01')).toBe('open');
  });

  it('无需领取与自动到账不走领取流程', () => {
    expect(claimState(makeOffer({ acquisition: { mode: 'none' } }), TODAY)).toBe('not_required');
    expect(claimState(makeOffer({ acquisition: { mode: 'auto' } }), TODAY)).toBe('auto');
  });
});

describe('holdingState', () => {
  it('未领时为 none', () => {
    expect(holdingState(makeOffer(), TODAY)).toBe('none');
  });

  it('使用截止已过则过期', () => {
    expect(
      holdingState(makeOffer({ status: 'claimed', usageDeadline: '2026-11-28' }), TODAY)
    ).toBe('expired');
  });

  it('券的部分使用', () => {
    expect(
      holdingState(makeOffer({ status: 'claimed', quantity: { total: 3, used: 1 } }), TODAY)
    ).toBe('partial');
  });

  it('无限额度且无日期时保持持有', () => {
    expect(
      holdingState(
        makeOffer({ status: 'claimed', grants: [{ unit: 'tokens', unlimited: true }] }),
        TODAY
      )
    ).toBe('held');
  });

  it('余量归零按用完，空 grants 不误判过期', () => {
    expect(
      holdingState(
        makeOffer({ status: 'claimed', grants: [{ unit: 'usd', amount: 1, remaining: 0 }] }),
        TODAY
      )
    ).toBe('used_up');
    expect(holdingState(makeOffer({ status: 'claimed', grants: [] }), TODAY)).toBe('held');
  });
});

describe('access 与时限', () => {
  it('API 与仅客户端判断', () => {
    expect(canUseInCode(makeOffer())).toBe(true);
    const client = makeOffer({ access: { channels: ['client'], credential: 'account', apiCompat: 'none' } });
    expect(canUseInCode(client)).toBe(false);
    expect(clientOnly(client)).toBe(true);
  });

  it('earliestDeadline 取所有时间点最早值', () => {
    const offer = makeOffer({
      claimWindow: { end: '2026-12-05' },
      usageDeadline: '2026-11-30',
      grants: [{ unit: 'usd', amount: 10, validUntil: '2026-12-20' }]
    });
    expect(earliestDeadline(offer)).toBe('2026-11-30');
  });

  it('availability.end 与 grant.validUntil 也参与最早值', () => {
    expect(
      earliestDeadline(
        makeOffer({
          claimWindow: {},
          availability: { end: '2026-11-24' },
          usageDeadline: undefined,
          grants: [{ unit: 'usd', amount: 1, validUntil: '2026-11-25' }]
        })
      )
    ).toBe('2026-11-24');
    expect(
      earliestDeadline(
        makeOffer({
          claimWindow: {},
          availability: {},
          usageDeadline: undefined,
          grants: [{ unit: 'usd', amount: 1, validUntil: '2026-11-25' }]
        })
      )
    ).toBe('2026-11-25');
  });

  it('领取后有效天数按 claimedAt 计算', () => {
    const grant = { unit: 'days' as const, amount: 7, validDays: 7 };
    const offer = makeOffer({ status: 'claimed', claimedAt: '2026-11-20' });
    expect(isGrantExpired(grant, offer, '2026-11-27')).toBe(false);
    expect(isGrantExpired(grant, offer, '2026-11-28')).toBe(true);
  });

  it('存量数据里的 validDays=null 不参与过期与截止日计算', () => {
    const offer = makeOffer({
      status: 'claimed',
      claimedAt: '2026-11-01',
      claimWindow: {},
      availability: {},
      usageDeadline: undefined,
      grants: [{ unit: 'usd', amount: 10, scope: 'total', validDays: null as never }]
    });
    // 修复前 validDays=null 被 addDays 当作 0 天，领取次日即判过期，截止日退化成领取日。
    expect(isGrantExpired(offer.grants[0], offer, '2026-11-02')).toBe(false);
    expect(earliestDeadline(offer)).toBeNull();
    // NaN 会让 addDays 产出 Invalid Date 并在 toISOString 抛 RangeError。
    expect(
      isGrantExpired({ ...offer.grants[0], validDays: Number.NaN }, offer, '2026-11-02')
    ).toBe(false);
  });

  it('推算结果超出可表示年份时不误判过期，也不进入最早截止', () => {
    const grant = { unit: 'usd' as const, amount: 1, validDays: 7 };
    const offer = makeOffer({
      status: 'claimed',
      claimedAt: '9999-12-31',
      claimWindow: {},
      availability: {},
      usageDeadline: undefined,
      grants: [grant]
    });
    // 修复前 addDays 产出 "+010000-01"，字典序小于 2026 → 被当成已过期。
    expect(isGrantExpired(grant, offer, '2026-12-06')).toBe(false);
    expect(earliestDeadline(offer)).toBeNull();

    const huge = { ...grant, validDays: 1e8 };
    expect(isGrantExpired(huge, offer, '2026-12-06')).toBe(false);
    expect(earliestDeadline({ ...offer, grants: [huge] })).toBeNull();
  });
});

describe('持有状态：自动到账', () => {
  it('自动到账记录无需手动标记已领也算持有', () => {
    expect(holdingState(makeOffer({ acquisition: { mode: 'auto', cadence: 'once' } }), TODAY)).toBe(
      'held'
    );
  });

  it('自动到账记录同样按日期推导过期与用完', () => {
    expect(
      holdingState(
        makeOffer({ acquisition: { mode: 'auto' }, usageDeadline: '2026-11-28' }),
        TODAY
      )
    ).toBe('expired');
    expect(
      holdingState(
        makeOffer({ acquisition: { mode: 'auto' }, quantity: { total: 2, used: 2 } }),
        TODAY
      )
    ).toBe('used_up');
    expect(
      holdingState(
        makeOffer({ acquisition: { mode: 'auto' }, quantity: { total: 2, used: 1 } }),
        TODAY
      )
    ).toBe('partial');
  });

  it('失效记录与无需领取记录仍为 none', () => {
    expect(
      holdingState(makeOffer({ acquisition: { mode: 'auto' }, status: 'invalid' }), TODAY)
    ).toBe('none');
    expect(holdingState(makeOffer({ acquisition: { mode: 'none' } }), TODAY)).toBe('none');
  });
});

describe('reviewDue', () => {
  it('从未核实提示；恰好 30 天不提示，超过 30 天提示', () => {
    expect(reviewDue(makeOffer(), TODAY)).toBe(true);
    expect(reviewDue(makeOffer({ verifiedAt: '2026-10-30' }), TODAY)).toBe(false);
    expect(reviewDue(makeOffer({ verifiedAt: '2026-10-29' }), TODAY)).toBe(true);
  });

  it('失效记录与未来核实时点不提示', () => {
    expect(reviewDue(makeOffer({ status: 'invalid' }), TODAY)).toBe(false);
    expect(reviewDue(makeOffer({ verifiedAt: '2026-12-01' }), TODAY)).toBe(false);
  });
});

describe('nextCheckpoint', () => {
  it('已领记录忽略已过期的领取窗口，看未来的使用截止', () => {
    const offer = makeOffer({
      status: 'claimed',
      claimWindow: { end: '2026-11-20' },
      usageDeadline: '2026-12-15',
      grants: [{ unit: 'usd', amount: 10, validUntil: '2026-12-31' }]
    });
    const checkpoint = nextCheckpoint(offer, TODAY);
    expect(checkpoint).toEqual({ kind: 'usage', date: '2026-12-15' });
    expect(checkpointShortText(checkpoint, TODAY)).toBe('剩 16 天');
    expect(checkpointText(checkpoint, TODAY)).toBe('使用期限剩 16 天（2026-12-15）');
    // earliestDeadline 语义不变：仍取所有时间点最早值。
    expect(earliestDeadline(offer)).toBe('2026-11-20');
  });

  it('自动到账按使用截止 / 额度有效期推进，且支持 claimedAt + validDays', () => {
    const autoDeadline = makeOffer({
      acquisition: { mode: 'auto', cadence: 'once' },
      usageDeadline: '2026-12-08',
      grants: [{ unit: 'usd', amount: 10, validUntil: '2026-12-20' }]
    });
    expect(nextCheckpoint(autoDeadline, TODAY)).toEqual({ kind: 'usage', date: '2026-12-08' });

    const autoDays = makeOffer({
      acquisition: { mode: 'auto', cadence: 'once' },
      claimedAt: '2026-11-20',
      claimWindow: {},
      usageDeadline: undefined,
      grants: [{ unit: 'usd', amount: 10, validDays: 14 }]
    });
    expect(nextCheckpoint(autoDays, TODAY)).toEqual({ kind: 'grant', date: '2026-12-04' });
  });

  it('多个时限取最近节点：额度有效期早于使用截止时以前者为准', () => {
    const offer = makeOffer({
      status: 'claimed',
      claimWindow: {},
      usageDeadline: '2026-12-20',
      grants: [
        { unit: 'usd', amount: 5, validUntil: '2026-12-10' },
        { unit: 'usd', amount: 5, validDays: 5 }
      ],
      claimedAt: '2026-11-28'
    });
    expect(nextCheckpoint(offer, TODAY)).toEqual({ kind: 'grant', date: '2026-12-03' });
  });

  it('没有任何日期时：已核实不提示则无需处理，未核实则显示未核实', () => {
    const quiet = makeOffer({
      status: 'claimed',
      claimWindow: {},
      usageDeadline: undefined,
      grants: [],
      verifiedAt: '2026-11-20'
    });
    expect(nextCheckpoint(quiet, TODAY)).toEqual({ kind: 'none', date: null });
    expect(checkpointShortText(nextCheckpoint(quiet, TODAY), TODAY)).toBe('无需处理');

    const review = makeOffer({
      status: 'claimed',
      claimWindow: {},
      usageDeadline: undefined,
      grants: []
    });
    expect(nextCheckpoint(review, TODAY)).toEqual({ kind: 'review', date: null });
    expect(checkpointText(nextCheckpoint(review, TODAY), TODAY)).toBe('未核实');
  });

  it('已用完与失效记录进入无需处理', () => {
    const usedQuantity = makeOffer({
      status: 'claimed',
      usageDeadline: '2026-12-20',
      quantity: { total: 2, used: 2 }
    });
    expect(nextCheckpoint(usedQuantity, TODAY)).toEqual({ kind: 'none', date: null });

    const usedGrant = makeOffer({
      status: 'claimed',
      usageDeadline: '2026-12-20',
      grants: [{ unit: 'usd', amount: 10, remaining: 0, validUntil: '2026-12-31' }]
    });
    expect(nextCheckpoint(usedGrant, TODAY)).toEqual({ kind: 'none', date: null });

    const invalid = makeOffer({ status: 'invalid', usageDeadline: '2026-12-20' });
    expect(nextCheckpoint(invalid, TODAY)).toEqual({ kind: 'none', date: null });
  });

  it('可领 / 未开始：领取窗口优先于更早的使用截止', () => {
    const open = makeOffer({
      status: 'unclaimed',
      claimWindow: { end: '2026-12-05' },
      usageDeadline: '2026-11-30',
      grants: [{ unit: 'usd', amount: 10, validUntil: '2026-12-01' }]
    });
    expect(nextCheckpoint(open, TODAY)).toEqual({ kind: 'claim', date: '2026-12-05' });
    expect(checkpointText(nextCheckpoint(open, TODAY), TODAY)).toBe('领取窗口剩 6 天（2026-12-05）');

    const notStarted = makeOffer({
      status: 'unclaimed',
      claimWindow: { start: '2026-12-01', end: '2026-12-10' }
    });
    expect(nextCheckpoint(notStarted, TODAY)).toEqual({ kind: 'claim', date: '2026-12-10' });

    const noEnd = makeOffer({ status: 'unclaimed', claimWindow: {} });
    expect(nextCheckpoint(noEnd, TODAY)).toEqual({ kind: 'none', date: null });
  });

  it('领取窗口已关闭时明确提示领取已关闭', () => {
    const closed = makeOffer({ status: 'unclaimed', claimWindow: { end: '2026-11-20' } });
    expect(nextCheckpoint(closed, TODAY)).toEqual({ kind: 'closed', date: '2026-11-20' });
    expect(checkpointShortText(nextCheckpoint(closed, TODAY), TODAY)).toBe('领取已关闭');
  });

  it('无需领取记录也按使用期限推进', () => {
    const offer = makeOffer({
      acquisition: { mode: 'none' },
      claimWindow: { end: '2026-11-20' },
      usageDeadline: '2026-12-12',
      grants: [{ unit: 'usd', amount: 10, validUntil: '2026-12-20' }]
    });
    expect(nextCheckpoint(offer, TODAY)).toEqual({ kind: 'usage', date: '2026-12-12' });
  });
});

describe('自动到账的有效期', () => {
  it('按到账日推算「领取后 N 天」到期', () => {
    const offer = makeOffer({
      status: 'unclaimed',
      acquisition: { mode: 'auto', cadence: 'once' },
      claimedAt: '2026-11-01',
      grants: [{ unit: 'usd', amount: 10, scope: 'total', validDays: 10 }]
    });
    expect(holdingState(offer, '2026-11-05')).toBe('held');
    expect(holdingState(offer, '2026-11-20')).toBe('expired');
  });
});

describe('ledgerDeadline（账页「截止」列取值）', () => {
  it('有到期日时优先显示到期日（即使未领取、领取截止更早）', () => {
    // 走查问题：未领取、只填「到期日」时，旧实现会显示「无需处理」。
    const offer = makeOffer({
      status: 'unclaimed',
      claimWindow: {},
      usageDeadline: undefined,
      grants: [{ unit: 'usd', amount: 10, validUntil: '2026-12-31' }]
    });
    const deadline = ledgerDeadline(offer, TODAY);
    expect(deadline.kind).toBe('expiry');
    expect(deadline.date).toBe('2026-12-31');
    expect(deadline.text).toBe('剩 32 天');
    expect(deadline.title).toContain('到期日 2026-12-31');
  });

  it('没有到期日但有领取截止时显示领取截止', () => {
    const offer = makeOffer({
      status: 'unclaimed',
      claimWindow: { end: '2026-12-05' },
      usageDeadline: undefined,
      grants: [{ unit: 'usd', amount: 10 }]
    });
    const deadline = ledgerDeadline(offer, TODAY);
    expect(deadline.kind).toBe('claim');
    expect(deadline.date).toBe('2026-12-05');
    expect(deadline.text).toBe('剩 6 天');
    expect(deadline.title).toContain('领取截止 2026-12-05');
  });

  it('两者都没有才显示「无需处理」，且不回退成「未核实」', () => {
    const offer = makeOffer({
      status: 'claimed',
      claimWindow: {},
      usageDeadline: undefined,
      grants: [],
      verifiedAt: undefined // 即便未核实，截止列也不该显示未核实
    });
    const deadline = ledgerDeadline(offer, TODAY);
    expect(deadline.kind).toBe('none');
    expect(deadline.date).toBeNull();
    expect(deadline.text).toBe('无需处理');
  });

  it('已领且无到期日时保留原领取截止，标注领取日，不再回退成待复核', () => {
    const offer = makeOffer({
      status: 'claimed',
      claimedAt: '2026-11-20',
      claimWindow: { end: '2026-12-05' },
      usageDeadline: undefined,
      grants: [{ unit: 'usd', amount: 10 }]
    });
    const deadline = ledgerDeadline(offer, TODAY);
    expect(deadline.kind).toBe('claimed');
    expect(deadline.text).toBe('原截止 12-05');
    expect(deadline.title).toContain('已于 2026-11-20 领取');
  });

  it('已领且有到期日时显示到期日并注明领取日', () => {
    const offer = makeOffer({
      status: 'claimed',
      claimedAt: '2026-11-20',
      claimWindow: { end: '2026-12-05' },
      grants: [{ unit: 'usd', amount: 10, validUntil: '2026-12-31' }]
    });
    const deadline = ledgerDeadline(offer, TODAY);
    expect(deadline.kind).toBe('expiry');
    expect(deadline.date).toBe('2026-12-31');
    expect(deadline.title).toContain('已于 2026-11-20 领取');
  });
});
