import { db } from './db';
import { SCHEMA_VERSION } from './types';

export interface Migration {
  from: number;
  to: number;
  description: string;
  run: () => Promise<void>;
}

/**
 * 逐级迁移表。v1 → v2 只是冻结 v2.2 模型，没有结构变化；
 * 后续破坏性变更在此追加，禁止修改已发布的迁移。
 */
export const MIGRATIONS: Migration[] = [
  {
    from: 1,
    to: 2,
    description: '冻结 v2.2 数据模型（Offer/Grant/Access），无结构变更',
    run: async () => undefined
  }
];

export function pendingMigrations(current: number): Migration[] {
  const pending: Migration[] = [];
  let version = current;
  for (const migration of MIGRATIONS) {
    if (migration.from !== version) continue;
    pending.push(migration);
    version = migration.to;
  }
  return pending;
}

/** 读取 meta.schemaVersion 并逐级执行迁移，返回实际执行的步数。 */
export async function runMigrations(): Promise<number> {
  const row = await db.meta.get('schemaVersion');
  const current = typeof row?.value === 'number' ? row.value : 1;
  if (current >= SCHEMA_VERSION) {
    if (current > SCHEMA_VERSION) {
      throw new Error(`本地数据版本 ${current} 高于应用支持的 ${SCHEMA_VERSION}，请升级应用`);
    }
    return 0;
  }

  const steps = pendingMigrations(current);
  // 链断档（漏加迁移或版本号损坏）时不能静默把旧版本号写回并继续运行在旧 schema 上。
  if (steps.length === 0 || steps[steps.length - 1].to !== SCHEMA_VERSION) {
    throw new Error(`缺少从数据版本 ${current} 到 ${SCHEMA_VERSION} 的迁移步骤，请升级应用`);
  }
  // 迁移步骤与版本号写入放在同一事务：step 成功而 meta 写失败时整体回滚，
  // 避免下次启动重跑非幂等迁移。
  await db.transaction('rw', db.tables, async () => {
    for (const step of steps) await step.run();
    const version = steps.length > 0 ? steps[steps.length - 1].to : current;
    await db.meta.put({ key: 'schemaVersion', value: version });
  });
  return steps.length;
}
