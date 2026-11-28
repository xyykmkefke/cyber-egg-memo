# STATUS

- 状态：进行中
- 创建日期：2026-11-29
- 最后更新：2026-11-29
- 一句话说明：个人用的免费 AI 额度台账，本地优先 PWA，按结构化字段筛选。
- 归档原因（仅已归档时填）：

## 当前进度

- [x] 项目骨架、README、STATUS、.gitattributes
- [x] v2.2 数据模型、状态派生、筛选引擎
- [x] Dexie 本地存储与 op 日志（本地）
- [x] 列表 / 筛选条 / 编辑表单
- [ ] M1：保存视图、URL 状态、导入导出
- [ ] M2：GitHub 私有仓 append-only 同步
- [ ] M3：持久化校验与 5 个恢复演练

## 版本

- v0.1.0（2026-11-29）：M0 本地台账，v2.2 模型、筛选、Dexie 存储、PWA 壳。

## 验证记录（2026-11-29）

- `npm run check`：0 errors / 0 warnings
- `npm run test`：23 条通过（dates 4 / status 11 / filter 8）
- `npm run build`：成功；首屏 JS gzip 66.3 KB（预算 150 KB）

## 已知取舍

- 无提醒功能（用户明确不需要）。
- 不存 API key / 账号密码，只记录凭证类型。
- 远程同步尚未接入，当前数据仅在本机。
