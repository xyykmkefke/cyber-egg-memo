import { writable } from 'svelte/store';
import { db } from './db';
import { periodKey, todayISO } from './dates';
import { newId } from './id';
import type { Offer, OpLog } from './types';

export const offers = writable<Offer[]>([]);

let cachedClientId = '';

async function ensureClientId(): Promise<string> {
  if (cachedClientId) return cachedClientId;
  const row = await db.meta.get('clientId');
  if (row?.value) {
    cachedClientId = String(row.value);
  } else {
    cachedClientId = newId();
    await db.meta.put({ key: 'clientId', value: cachedClientId });
  }
  return cachedClientId;
}

export async function load(): Promise<void> {
  const rows = await db.offers.toArray();
  offers.set(rows.filter((o) => !o.deletedAt));
}

export async function saveOffer(input: Offer): Promise<Offer> {
  const clientId = await ensureClientId();
  const now = new Date().toISOString();
  const isNew = !input.createdAt;
  const record: Offer = {
    ...input,
    id: input.id || newId(),
    createdAt: input.createdAt || now,
    updatedAt: now,
    rev: input.rev + 1,
    clientId: input.clientId || clientId
  };

  const op: OpLog = {
    opId: newId(),
    clientId,
    ts: now,
    type: isNew ? 'create' : 'update',
    entity: 'offer',
    recordId: record.id,
    patch: record
  };

  await db.transaction('rw', db.offers, db.ops, async () => {
    await db.offers.put(record);
    await db.ops.put(op);
  });

  await load();
  return record;
}

export async function removeOffer(id: string): Promise<void> {
  const clientId = await ensureClientId();
  const current = await db.offers.get(id);
  if (!current) return;
  const now = new Date().toISOString();
  const record: Offer = { ...current, deletedAt: now, updatedAt: now, rev: current.rev + 1 };

  await db.transaction('rw', db.offers, db.ops, async () => {
    await db.offers.put(record);
    await db.ops.put({
      opId: newId(),
      clientId,
      ts: now,
      type: 'delete',
      entity: 'offer',
      recordId: id,
      patch: { deletedAt: now }
    });
  });

  await load();
}

export async function markClaimed(offer: Offer): Promise<void> {
  const today = todayISO();
  await saveOffer({
    ...offer,
    status: 'claimed',
    claimedAt: offer.claimedAt ?? today,
    acquisition: {
      ...offer.acquisition,
      lastClaimedPeriod: periodKey(today, offer.acquisition.cadence)
    }
  });
}

export function makeEmpty(): Offer {
  return {
    id: '',
    provider: '',
    title: '',
    assetType: 'token_quota',
    eligibility: ['general'],
    grants: [{ unit: 'usd', amount: 0, scope: 'total' }],
    acquisition: { mode: 'manual', cadence: 'once' },
    claimWindow: {},
    availability: {},
    access: { channels: [], apiCompat: 'none', credential: 'none' },
    status: 'unclaimed',
    tags: [],
    priority: 0,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    clientId: ''
  };
}
