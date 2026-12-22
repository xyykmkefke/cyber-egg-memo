/**
 * 「记一笔」连记上下文（2026-12-22 UX 降摩擦）。
 *
 * 预算/额度类记账的高频场景是「同一平台连记多笔」。每次打开抽屉都重输同一平台 slug，
 * 是 65% 用户因「要手动录的太多」而流失的直接来源之一。这里在**内存层**记住上一次
 * 成功保存的平台（slug + 展示名），下一次新开一笔且**仍在同一分册（视图）**时回填。
 *
 * 设计约束（与团队约定对齐）：
 *  - 只在**保存成功后**记住；取消 / 关闭抽屉不保留（避免把半成品平台带进下一笔）。
 *  - 只在**同一分册**沿用：分册（视图）切换用 `location.hash` 的筛选签名做 key，
 *    不一致即判定「换了账本」，不沿用，避免跨视图污染。
 *  - 不落盘、不进导出 / 导入 schema：纯运行时便利，刷新即清空，不与数据结构耦合。
 */

export interface RetainedPlatform {
  /** 平台英文 slug（去重键的一半，必须英文）。 */
  provider: string;
  /** 平台展示名（可空）。 */
  providerLabel: string;
}

export interface RetainedContext {
  platform: RetainedPlatform;
  /** 保存该笔时所处的分册 / 视图签名（取 location.hash）。 */
  viewKey: string;
}

/** 模块级单例：跨抽屉多次挂载保持，刷新页面自然清空。 */
let retained: RetainedContext | null = null;

/**
 * 保存成功后记住平台，供「连记」下一笔沿用。
 * 空 slug 不记（否则会带出一个空平台，等于没带）。
 */
export function rememberPlatform(
  provider: string,
  providerLabel: string,
  viewKey: string
): void {
  retained = provider.trim()
    ? { platform: { provider: provider.trim(), providerLabel: providerLabel ?? '' }, viewKey }
    : null;
}

/**
 * 打开新一笔时取出可沿用的平台：
 *  - 没有记住过 → null；
 *  - 分册签名不一致（切换了分册）→ null，不沿用；
 *  - slug 为空 → null。
 * 命中则返回副本（调用方随便改，不污染内部状态）。
 */
export function recallPlatform(viewKey: string): RetainedPlatform | null {
  if (!retained) return null;
  if (retained.viewKey !== viewKey) return null;
  if (!retained.platform.provider) return null;
  return { ...retained.platform };
}

/** 取消 / 关闭抽屉时清空，避免半成品上下文污染下一笔。 */
export function forgetPlatform(): void {
  retained = null;
}

/** 测试辅助：每个用例之间重置模块级状态（不影响生产路径）。 */
export function _resetEditorContextForTest(): void {
  retained = null;
}
