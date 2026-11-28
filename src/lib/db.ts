import Dexie, { type Table } from 'dexie';
import type { Offer, OpLog, Snapshot } from './types';
import type { SavedView } from './filter';

export interface MetaRow {
  key: string;
  value: unknown;
}

class EggDB extends Dexie {
  offers!: Table<Offer, string>;
  ops!: Table<OpLog, string>;
  snapshots!: Table<Snapshot, string>;
  meta!: Table<MetaRow, string>;
  views!: Table<SavedView, string>;

  constructor() {
    super('cyber-egg-memo');
    this.version(1).stores({
      offers: 'id, provider, updatedAt, deletedAt',
      ops: 'opId, ts, recordId',
      snapshots: 'id, createdAt',
      meta: 'key'
    });
    this.version(2).stores({
      offers: 'id, provider, updatedAt, deletedAt',
      ops: 'opId, ts, recordId',
      snapshots: 'id, createdAt',
      meta: 'key',
      views: 'id, name, updatedAt'
    });
  }
}

export const db = new EggDB();
