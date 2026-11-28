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
- [x] M1：保存视图、URL 状态、JSON/CSV 导入导出、批量粘贴导入、批量操作
- [x] M2：GitHub 私有仓 append-only 同步（oplog/设备.jsonl、回读校验、失败重试）
- [ ] M3：持久化校验与恢复演练

## 版本

- v0.1.0（2026-11-29）：M0 本地台账，v2.2 模型、筛选、Dexie 存储、PWA 壳。
- v0.2.0（2026-11-29）：保存视图与预设视图；筛选条件编码进 URL hash；JSON/CSV 导出与带 dry-run 的导入；批量粘贴解析、预览、勾选导入；去重（平台+标题+截止日）与跳过/覆盖/新建三种策略；列表多选与批量改状态/加标签/删除。
- v0.3.0（2026-11-29）：GitHub 私有仓同步。配置 owner/repo/branch/PAT（仅存本机 IndexedDB）；每设备只追加 `oplog/<设备>.jsonl`；推送后回读校验，失败保留待推送；拉取按记录级 last-write-wins（同时间比 clientId）合并；5xx/429 自动重试；同步状态与待推送数展示。

## 验证记录（2026-11-29）

- `npm run check`：0 errors / 0 warnings
- `npm run test`：55 条通过（dates 4 / status 11 / filter 8 / urlstate 5 / paste 10 / transfer 9 / sync 8）
- `npm run build`：成功；首屏 JS gzip 81.9 KB（预算 150 KB）

## 已知取舍

- 无提醒功能（用户明确不需要）。
- 不存 API key / 账号密码，只记录凭证类型。
- 批量粘贴要求平台为英文 slug；无法从「平台」列识别时尝试从链接域名推断。
- CSV 仅导出常用字段（不含券码、重置周期），完整备份请用 JSON。
- 同步令牌仅保存在本机 IndexedDB；同步仓库需自行创建私有仓，应用不会自动建仓。
- 同步为记录级 last-write-wins，不提供逐字段合并或冲突可视化；删除以墓碑记录同步。
