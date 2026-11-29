# cyber-egg-memo

在线使用：<https://xyykmkefke.github.io/cyber-egg-memo/>（GitHub Pages，可选 Gist 同步）

## 用途

个人用的「免费 AI 额度台账」：手动记录搜到的免费额度、代金券、学生权益、限时免费模型，按领取状态、持有状态、接入方式、时限等结构化字段筛选。本地优先，可离线使用；同步与备份都是可选增强。

- 显示名：赛博鸡蛋备忘录
- 形态：PWA（iOS 添加到主屏幕 / Windows 安装应用）
- 数据：本地 IndexedDB 为主；可选同步到自己的 GitHub secret Gist

## 状态

已完成（v1.4.0，2026-11-29）。详见 [STATUS.md](./STATUS.md)。线上为 GitHub Pages 构建，支持 Gist 同步。

## 功能

- **记录与编辑**：平台、标题、类型、资格、多份额度（单位/数量/是否无限/有效期/重置）、领取方式、领取窗口、可用窗口、使用截止、接入方式、标签、备注、链接。
- **状态派生**：领取状态（可领 / 未开始 / 已截止 / 已领 / 自动到账 / 无需领取 / 失效）与持有状态（持有 / 部分用完 / 用完 / 过期）都由日期实时推导，不依赖手动维护。
- **筛选**：组内 OR、组间 AND；每个 chip 带命中数（排除自身分组统计）；时限筛选（已过期 / 今天 / 7 天 / 30 天 / 无期限）；本地全文搜索；五种排序，含按紧急度。
- **视图**：全部 / 可领 / 已领 / 7 天内截止 / 已过期 / 无期限；可保存自定义视图并删除。
- **URL 状态**：筛选条件编码进 `#f=...`，刷新、书签、跨设备粘贴都能还原；非法 hash 回退默认。
- **导入导出**：JSON 全量备份（含视图）、CSV 导出（带 BOM，Excel 直接打开）、Markdown 表格导出；导入前自动快照，dry-run 预览新增 / 覆盖 / 跳过；去重键为「平台 + 标题 + 截止日」。
- **搜索与快捷键**：本地全文搜索并高亮命中；`n` 新增、`/` 聚焦搜索、`Ctrl/Cmd+K` 命令面板、`Esc` 关闭弹窗。
- **设置**：跟随系统 / 浅色 / 深色主题，小 / 标准 / 大字号，只影响本机。
- **多标签页**：一个标签页改动后，其他标签页自动重读数据。
- **批量粘贴**：每行一条，Tab / 竖线 / 逗号分隔，支持中文表头；解析后逐行勾选，只导入需要的 1–2 条；无法识别时给出原因。
- **批量操作**：多选后标记已领 / 标记核实 / 标记失效 / 追加标签 / 删除；删除与批量操作支持撤销。
- **移动端**：顶部与弹窗避开刘海/状态栏；左滑行标记已领、右滑删除（删除仍二次确认）。
- **待复核**：超过 30 天未核实或从未核实显示「待复核」，列表可批量核实，统计面板可一键全部核实。
- **同步**：GitHub Gist（secret）单文件 `cyber-egg.json`；只填 Token 即可自动查找/创建 Gist；拉取合并按记录级 last-write-wins，视图删除用墓碑；写入后回读校验，409/412 冲突重试；两端同时修改会在同步面板列出冲突及保留结果。
- **快照**：本地最多 7 份，SHA-256 校验；恢复前强制校验，损坏拒绝；超过 12 小时自动快照；申请持久化存储。
- **统计与建议**：平台分组与同单位合计、最近截止、近 6 个月新增/领取/过期、平台别名归一、重复建议、本地关键词规则建议标签与资格。

## 数据模型（v2.2 冻结）

核心类型见 [src/lib/types.ts](./src/lib/types.ts)：

- `Offer`：一条额度记录，包含 `provider`、`title`、`assetType`、`eligibility[]`、`grants[]`、`acquisition`、`claimWindow`、`availability`、`usageDeadline`、`access`、`status`、`tags[]`、`priority`，以及同步所需的 `createdAt` / `updatedAt` / `deletedAt` / `rev` / `clientId`。
- `Grant`：一份额度，单位、数量或无限、作用域、生效/失效日期、领取后有效天数、重置周期、剩余量。
- 三种时间严格分开：**领取截止**（`claimWindow.end`）、**额度有效期**（`grants[].validUntil` / `validDays`）、**重置周期**（`grants[].reset`）；不合并成单一过期日。
- `expired` 是派生状态，不写入数据库；筛选、排序、统计都基于同一套派生函数。

**冻结规则**：新增字段必须可缺省；破坏性变更必须提升 `SCHEMA_VERSION` 并在 [src/lib/migrations.ts](./src/lib/migrations.ts) 追加迁移，已发布的迁移不得修改。

## 同步与备份

1. **本地优先**：所有读写先落 IndexedDB；无网可用。
2. **同步**：在「同步」面板填写 GitHub Token（只需 `gist` 读写权限）。首次同步会自动创建 secret Gist（或按描述自动查找已有 Gist）；Gist ID 可留空。Token 只存本机 IndexedDB，不写入任何仓库。
3. **合并**：记录级 last-write-wins，`updatedAt` 相同则比较 `clientId`；删除用墓碑（记录 `deletedAt`、视图 `viewDeletes`）。两端自上次同步后都改过同一条时会列出冲突，可逐条选择保留本机或远端。
4. **校验**：写入后立即回读，内容不一致则报错且不记录同步时间；远端 JSON 损坏时拒绝覆盖本地；断网恢复后自动补同步。
5. **备份**：JSON 全量导出；本地快照带 SHA-256；恢复会整体替换记录与视图；累计改动会提示备份。
6. **撤销与清空**：删除、批量状态/标签/核实都可撤销（8 秒内）；「数据」面板的「清空全部数据」会先自动快照，再以墓碑清空并等待同步。

> secret Gist 只是「不在列表公开」，拿到链接的人仍可查看。本项目不存 API Key/密码，但额度清单本身请自行判断是否适合放 Gist。

## 边界（明确不做）

- 不抓取、不聚合、不提供「全网鸡蛋列表」。
- 不代领、不登录第三方账号、不多账号薅羊毛。
- 不做多人协作、权限、分享、国际化。
- **不做任何提醒**（应用内提醒条、.ics 订阅、Web Push、定时 Actions 均不包含）。
- 不存第三方 API Key / 账号密码，只记录凭证类型。
- 同步只创建一个自用的 secret Gist，不创建 GitHub 仓库，也不会推送工作区里的 `参考/` 目录。

## 依赖与运行环境

- Node.js ≥ 20（当前开发环境 v24）
- npm ≥ 10
- 前端：Vite 6 + Svelte 5 + TypeScript
- 本地库：Dexie 4（IndexedDB）
- 测试：Vitest + fake-indexeddb

## 运行方式

```bash
npm install
npm run dev        # 开发预览
npm run test       # 单元测试
npm run check      # svelte-check 类型检查
npm run build      # 产物输出到 dist/
npm run build:pages# Pages 构建（启用 Gist 同步）
npm run verify     # check + test + build（提交前必跑）
```

### GitHub Pages 构建

线上地址：<https://xyykmkefke.github.io/cyber-egg-memo/>

`npm run build:pages` 使用 `.env.pages`（`VITE_SYNC=on`）构建 Pages 版本；同步入口可见，可在面板里填 Token 连接 Gist。

- GitHub Pages 工作流：`.github/workflows/pages.yml`（push main 后自动 build + 部署）。
- 仓库只托管静态文件；个人记录不会进入仓库。
- 数据按 origin 隔离：`localhost` 与 Pages 域名是两套数据，切换前先导出 JSON 或同步。
- Service Worker 壳缓存版本写在 `public/sw.js`（`cyber-egg-shell-v8`），每次发版递增。

## 门禁

- `npm run check`：0 errors / 0 warnings。
- 单元测试覆盖日期、状态派生、筛选、URL 状态、导入导出、粘贴解析、同步合并、快照恢复、迁移、统计建议。
- 性能：1000 条记录筛选 < 150ms、平台分组 < 100ms。
- 对比度：深浅两套主题的正文与弱化文字 ≥ 4.5:1。
- 包体预算：首屏 JS gzip < 150 KB。

## 参考来源

本项目基于同主题 `参考/` 下的以下素材（永不提交 GitHub）：

- `../参考/最优方案-赛博鸡蛋备忘录.md`：数据模型 v2.2、筛选语义、持久性与同步设计。
- `../参考/赛博鸡蛋-含义与同类项目调研.md`：定位、同类项目与可学习项目。
- `../参考/相似项目调研-个人AI备忘录.md`：早期调研（方向已被上文修正）。

借鉴要点：Memos 的低成本记录、Wallos 的到期字段、Actual Budget 的本地优先思路；只借鉴交互与架构，不复制代码。

## 日期

- 创建：2026-11-29
- 最后更新：2026-11-29（v1.4.0）
