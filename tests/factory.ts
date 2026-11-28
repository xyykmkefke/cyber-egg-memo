import type { Offer } from '../src/lib/types';

export function makeOffer(patch: Partial<Offer> = {}): Offer {
  const base: Offer = {
    id: 'offer-1',
    provider: 'wiro',
    title: '学生 $200 额度',
    assetType: 'token_quota',
    eligibility: ['student'],
    grants: [{ unit: 'usd', amount: 200, scope: 'total', validUntil: '2026-12-31' }],
    acquisition: { mode: 'manual', cadence: 'once' },
    claimWindow: { end: '2026-12-05' },
    availability: {},
    access: { channels: ['api'], credential: 'api_key', apiCompat: 'native' },
    status: 'unclaimed',
    tags: [],
    priority: 0,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    rev: 0,
    clientId: 'test'
  };
  return { ...base, ...patch };
}
