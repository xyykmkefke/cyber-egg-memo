import { db } from './db';
import { newId } from './id';
import type { Offer } from './types';

export interface OfferTemplate {
  id: string;
  name: string;
  createdAt: string;
  offer: Offer;
}

const TEMPLATE_KEY = 'offerTemplates';
const MAX_TEMPLATES = 20;

/**
 * 从已有记录生成一条待保存的新记录：
 * 清空身份字段、领取状态与核实信息，保留平台、额度、标签等可复用内容。
 */
export function freshOfferFrom(source: Offer, titleSuffix = ''): Offer {
  const copy = structuredClone(source);
  return {
    ...copy,
    id: '',
    title: titleSuffix ? `${copy.title}${titleSuffix}` : copy.title,
    status: 'unclaimed',
    claimedAt: undefined,
    verifiedAt: undefined,
    createdAt: '',
    updatedAt: '',
    deletedAt: undefined,
    rev: 0,
    clientId: '',
    acquisition: {
      ...copy.acquisition,
      lastClaimedPeriod: undefined,
      code: undefined
    },
    quantity: copy.quantity ? { total: copy.quantity.total, used: 0 } : undefined,
    grants: copy.grants.map((grant) => ({ ...grant, remaining: undefined }))
  };
}

/** 用模板生成一条可编辑的新记录。 */
export function offerFromTemplate(template: OfferTemplate): Offer {
  return freshOfferFrom(template.offer);
}

/** 模板只存本机 meta，不参与同步；损坏或被清空时返回空列表。 */
export async function listTemplates(): Promise<OfferTemplate[]> {
  const row = await db.meta.get(TEMPLATE_KEY);
  if (!Array.isArray(row?.value)) return [];
  return (row.value as unknown[]).filter((item): item is OfferTemplate => {
    if (!item || typeof item !== 'object') return false;
    const record = item as Record<string, unknown>;
    return (
      typeof record.id === 'string' &&
      typeof record.name === 'string' &&
      !!record.offer &&
      typeof record.offer === 'object'
    );
  });
}

export async function saveTemplate(name: string, offer: Offer): Promise<OfferTemplate> {
  const trimmed = name.trim().slice(0, 40) || offer.title.slice(0, 40) || '未命名模板';
  const current = await listTemplates();
  const template: OfferTemplate = {
    id: newId(),
    name: trimmed,
    createdAt: new Date().toISOString(),
    offer: structuredClone(offer)
  };
  const next = [template, ...current.filter((item) => item.name !== trimmed)].slice(
    0,
    MAX_TEMPLATES
  );
  await db.meta.put({ key: TEMPLATE_KEY, value: next });
  return template;
}

export async function deleteTemplate(id: string): Promise<void> {
  const current = await listTemplates();
  const next = current.filter((item) => item.id !== id);
  if (next.length === current.length) return;
  await db.meta.put({ key: TEMPLATE_KEY, value: next });
}
