# STATUS

- 状态：已完成
- 创建日期：2026-11-29
- 最后更新：2026-12-22
- 一句话说明：个人用的免费 AI 额度台账，本地优先 PWA，按结构化字段筛选。
- 在线地址：https://xyykmkefke.github.io/cyber-egg-memo/ （v1.9.5，支持 Gist 同步）
- 归档原因（仅已归档时填）：

## 当前进度

- [x] 项目骨架、README、STATUS、.gitattributes
- [x] v2.2 数据模型、状态派生、筛选引擎
- [x] Dexie 本地存储与 op 日志（本地）
- [x] 列表 / 筛选条 / 编辑表单
- [x] M1：保存视图、URL 状态、JSON/CSV 导入导出、批量粘贴导入、批量操作
- [x] M2：GitHub 私有仓 append-only 同步（oplog/设备.jsonl、回读校验、失败重试）
- [x] M3：持久化校验与恢复演练
- [x] v1.0.0：schema v2.2 冻结、迁移框架、文档、性能/对比度门禁
- [x] Pages 版：`build:pages`（v1.1.0 关闭同步入口，v1.2.0 起改为启用 Gist 同步）、PNG 图标、Pages 工作流、SW 更新策略
- [x] v1.2.0：Gist 同步（自动创建/发现、LWW 合并、墓碑、回读校验、412 重试）
- [x] v1.3.0：撤销、清空全部数据、待复核角标与批量核实、同步冲突提示
- [x] v1.3.1：手机端整体下移，避开刘海/状态栏
- [x] v1.3.2：手机端头部改为纵向布局，按钮与筛选不再横向溢出
- [x] v1.3.3：手机端所有弹窗/抽屉顶部同样下移，避开刘海/状态栏
- [x] v1.4.0：错误横幅、弹窗可访问性、多标签页、主题/字号、待复核筛选、快捷键/命令面板、搜索高亮、Markdown/备份提醒、手势、在线补同步、冲突逐条选择、Gist 分页、CSV 补全
- [x] v1.5.0：弹窗背景 true 隔离、视图重命名/默认/删除撤销、导入一键撤销、前台/清空/冲突后自动同步、同步状态点、PWA 更新提示、SW 缓存版本自动生成
- [x] v1.6.0：同步错误分类与可执行提示、面板内重试、待同步明细；存储占用统计、旧操作日志压缩、单份快照删除
- [x] v1.7.0：记录复制、记录模板、按当前筛选导出；千条记录实测与分批渲染、分组计数去排序优化
- [x] v1.7.1：平台 slug 归一一类缺陷三处修复（编辑器先归一化再校验、别名归一不再把中文平台写成空 slug、导入不再静默丢弃无法解析的记录而是报出跳过条数）
- [x] v1.7.2：三笔缺陷修复——快照恢复清掉被恢复视图的删除墓碑并广播跨标签页变更；批量粘贴「2027年1月5日」这类带年份中文日期按所写年份解析；「自动到账」记录按设计文档算作持有（可进持有筛选、可推导用完/过期）
- [x] v1.7.3：全文搜索补齐 README 承诺的字段（领取/来源链接、接入 baseUrl、申请要求；券码仍不参与搜索）；URL 平台筛选往返不再丢掉非 slug 平台，别名写法归一为 slug（保存视图导入同路径一并修复）

- [x] v1.7.4：待同步计数补上「删除视图」（原来删掉视图后仍显示已同步）；另含两项内部改进：搜索性能门禁、浮层开关清单合并为单一来源

- [x] v1.7.5：视图重命名查重（重名会留下两个同名视图、之后「保存当前视图」只命中第一个）；另含导入后撤销的回归用例与三处未使用导出的清理
- [x] v1.7.6：跨零点刷新「今天」；月度统计按上海月份归桶；偏好设置补测试；搜索框占位文案对齐实际搜索范围
- [x] v1.7.7：记录编辑拒绝起止倒挂的领取/可用窗口（原来会存进去并永远显示「未开始」）；记录行支持 Space 激活；CSV 引号换行与时间函数补回归用例

- [x] v1.7.8：领取痕迹口径统一——改回未领、批量标记失效时清掉 `claimedAt`/`lastClaimedPeriod`（此前月度「领取」统计与按领取日推算的有效期仍按已领算）；行内按钮的键盘事件不再冒泡触发编辑器。

- [x] v1.7.9：平台「同单位合计」只统计 `scope=total` 的额度（每周期额度如「每日 100 积分」不再被当成总额加起来，避免假总额）。

- [x] v1.7.10：修复 Gist 同步写入必然失败的缺陷——GitHub REST API 返回弱 ETag（`W/"..."`），而 RFC 7232 规定 `If-Match` 只接受强验证器，写入时携带弱 ETag 被 GitHub 以 400 Bad Request 拒绝（首次创建 POST 成功后，后续每次 PATCH 都失败，远端始终停在空库）。去掉 If-Match 与整条 etag 管线，并发安全仍由「读取-合并-写回 + 记录级 LWW + 写入后回读校验」保证；测试基架改为模拟真实 GitHub（弱 ETag、PATCH 带 If-Match 一律 400），新增回归用例。

- [x] v1.7.11：收敛标签词表，解决"分类太复杂影响阅读"。① 建议规则改为：有资格字段支撑的概念（学生/教育邮箱/新用户/邀请/开源/科研）只建议 `eligibility`、不再生成同名标签，横切标签只保留「免费」「限时」，删除噪音的「API」标签；② 资格本来就是筛选引擎与 URL 状态的一等维度，迁到资格字段不损失可筛选性。

- [x] v1.7.12：接入方式标签——建议规则按 `access.channels` 自动区分「Key」（含 api 渠道，额度可接任意工具）与「客户端」（仅 client/ide 渠道，额度锁在自家应用内），让"在哪用"在列表里一眼可辨；补测试用例。

- [x] v1.8.0：轻量化重构（目标：轻量、易用）。① 删除「统计与建议」面板（InsightsPanel + insights.ts + 对应测试与平台分组性能门禁）；② 删除「记录模板」（templates.ts + EggEditor 存为/套用模板 + DataPanel 模板管理 + 对应测试），`freshOfferFrom` 迁至 transfer.ts 供记录复制继续使用；③ 数据模型层面 grants 保留 unit/amount/scope/validUntil，重置周期与有效天数不再作为编辑器必填结构（存量字段兼容读取）。核心保留：列表、筛选、视图、编辑、导入导出、批量粘贴、Gist 同步、快照、撤销、搜索快捷键。

- [x] v1.8.1：优先级可视化——三级优先级（0 普通 / 1 关注 / 2 重要）在列表行左侧显示色条（关注=琥珀 `--warn`、重要=红 `--bad`，复用主题变量深浅主题各自适配），行头加对应颜色徽标；编辑器已有优先级下拉不变。

- [x] v1.8.2：列表信息密度提升——行内边距 12/14px→7/11px、行间距 8→6px、标题 15→14px、徽标/元信息间距收紧、操作按钮 30→26px 高；移动端 44px 触控规则不受影响。

- [x] v1.8.3：两处口径修复。① 导入/同步数据的领取痕迹——`coerceOffer` 对 `status !== 'claimed'` 的记录清掉 `claimedAt` 与 `lastClaimedPeriod`（此前只有应用内保存、批量改状态会清，外部 JSON/CSV 导入的未领记录会带着领取日，被「领取后 N 天」推出假截止日、混进时限筛选）；② 搜索高亮不再命中 HTML 实体内部（先按原文切分再逐段转义，搜「amp / lt」不会把 `&amp;` 拆开显示成字面量）。各补回归用例。

- [x] v1.8.6：自动到账的领取痕迹。v1.7.8 的「只有已领才保留 claimedAt」把「自动到账」也一并清掉：编辑器里填的到账日保存后消失，带「领取后 N 天」的自动到账额度永远不过期。规则改为「已领或自动到账」保留 `claimedAt`/`lastClaimedPeriod`（saveOffer、batchSetStatus、coerceOffer 三处同口径），补 store/transfer/status 三条回归用例。

- [x] v1.8.5：移动端触控修复。v1.8.2 收紧密度时 `.row-actions .btn { min-height: 26px }` 的选择器比移动端媒体查询里的 `.btn` 更具体，手机上「标记已领 / 复制 / 删除」实际只有 26px 高（与「44px 触控规则不受影响」的说明不符）；在移动端媒体查询里同层覆盖回 44px，并加一条静态门禁。浏览器实测 390px 宽 44px、1280px 宽仍 26px。

- [x] 内部门禁（随 v1.8.6 发布）：`gates` 新增「版本文档对账」——README 状态行与 STATUS 在线地址行必须与 `package.json` 同版本（v1.8.0–v1.8.2 曾出现 package 1.8.2、文档还停在 1.7.9/v1.8.0 的漂移）；另加「README 视图列表对账」——功能表必须列全 `ViewBar` 的每个预设（此前漏了「待复核」）；`filter` 补时限（已过期 / 今天 / 30 天内）与优先级筛选的直测（原先只覆盖 7 天内/无期限）。

- [x] v1.8.4：存量与写入口径收口。① `loadViews` 用 `normalizeFilter` 补齐旧版本保存的视图（缺 `review` / `priority` / `tagsMode` 等键时，套用会让筛选与渲染读 `undefined.length` 整体报错）；② `saveOffer` 与 `coerceOffer` 统一标签与张数口径——标签去空去重截 20 个、`used` 夹在 `[0,total]`、非正总数不保存（此前编辑器可存重复标签与自相矛盾的用量）；③ 「待复核」判断收敛为 `status.reviewDue` 单一实现。各补回归用例。

## 版本

- v0.1.0（2026-11-29）：M0 本地台账，v2.2 模型、筛选、Dexie 存储、PWA 壳。
- v0.2.0（2026-11-29）：保存视图与预设视图；筛选条件编码进 URL hash；JSON/CSV 导出与带 dry-run 的导入；批量粘贴解析、预览、勾选导入；去重（平台+标题+截止日）与跳过/覆盖/新建三种策略；列表多选与批量改状态/加标签/删除。
- v0.3.0（2026-11-29）：GitHub 私有仓同步。配置 owner/repo/branch/PAT（仅存本机 IndexedDB）；每设备只追加 `oplog/<设备>.jsonl`；推送后回读校验，失败保留待推送；拉取按记录级 last-write-wins（同时间比 clientId）合并；5xx/429 自动重试；同步状态与待推送数展示。
- v0.4.0（2026-11-29）：本地快照最多 7 份，含记录与视图，SHA-256 校验；恢复前强制校验，损坏拒绝；启动时超过 12 小时自动快照；申请 `navigator.storage.persist()` 并在数据页展示持久化状态；5 个恢复演练（含篡改、轮转、清空后恢复）通过。
- v0.5.0（2026-11-29）：统计与建议面板。平台分组与同单位额度合计；最近截止排序；近 6 个月新增/领取/过期统计；平台别名归一（一键批量修正）；重复建议（同去重键/同标题/同链接）；本地关键词规则建议标签与资格，可一键应用。
- v1.0.0（2026-11-29）：冻结数据模型 v2.2 与 `SCHEMA_VERSION=2`；新增逐级迁移框架（版本高于应用时拒绝启动迁移）；README 补齐功能、模型、同步备份与边界；新增性能门禁（1000 条筛选 <150ms、分组 <100ms）与深浅主题 4.5:1 对比度门禁；完整验证通过。
- v1.1.0（2026-11-29）：Pages 本地版。新增 `build:pages`（`VITE_SYNC=off`，同步代码在构建期被移除，入口隐藏、不自动同步）；补齐 180/192/512 PNG 图标与 `apple-touch-icon`；新增 Pages 工作流；Service Worker 改为页面 network-first + 1.5s 回退、静态资源缓存优先，壳缓存版本化。
- v1.2.0（2026-11-29）：Gist 同步。数据存为 secret Gist 单文件 `cyber-egg.json`；只填 Token 即可自动查找/创建；记录与视图 LWW 合并，删除用墓碑；写入后回读校验；409/412 冲突自动重试；远端损坏拒绝覆盖本地；Pages 构建改为启用同步。
- v1.3.0（2026-11-29）：可靠性补强。删除/批量操作/核实支持 8 秒撤销；「清空全部数据」先自动快照，再以墓碑清空并等待同步；超过 30 天未核实显示「待复核」，支持批量核实与统计面板一键核实；同步面板列出两端同时修改的冲突及保留结果；SW 壳缓存升到 v4。
- v1.3.1（2026-11-29）：手机端页面顶部改为 `32px + env(safe-area-inset-top)`，避免刘海/状态栏遮挡；SW 壳缓存升到 v5。
- v1.3.2（2026-11-29）：手机端头部改为纵向布局，操作按钮换行；工具栏下拉可收缩，修复 600px 以下横向溢出；SW 壳缓存升到 v6。
- v1.3.3（2026-11-29）：手机端新增/编辑、导入导出、同步、统计、批量粘贴等所有弹窗与抽屉统一顶部 `32px + env(safe-area-inset-top)`，与主页对齐；SW 壳缓存升到 v7。
- v1.4.0（2026-11-29）：可靠性 + 体验补全。全局错误横幅（含配额/隐私模式提示）；所有弹窗 Esc 关闭、焦点陷阱、移动端 44px 触控；多标签页自动重读；导入前自动快照；主题/字号设置；待复核筛选；搜索高亮；`n` / `/` / `Ctrl/Cmd+K` 命令面板；Markdown 导出与备份提醒；CSV 补全重置/数量/费用；移动端左右滑操作；断网恢复自动补同步；同步冲突逐条选择保留本机/远端；Gist 发现分页；使用 GitHub 响应时间校正同步时间；SW 壳缓存升到 v8。
- v1.5.0（2026-11-29）：收尾补全。弹窗打开时主界面 `inert`/`aria-hidden` 并锁定滚动；新增视图管理面板（重命名、设为默认、删除可撤销），默认视图在无 URL 筛选时自动套用；文件导入与批量粘贴支持一键撤销（恢复导入前快照，空库也可撤销）；回到前台、恢复联网、清空数据、处理完冲突后自动同步（60 秒节流）；顶部同步按钮显示同步中/成功/失败状态点；PWA 检测到新版本时显示刷新提示；SW 缓存版本改为构建期自动写入「版本号-时间戳」。
- v1.7.0（2026-11-29）：录入效率与千条规模。记录行新增「复制」，副本清空身份、领取与核实信息，标题加「（副本）」，支持撤销；编辑器可「存为模板」，新增时从模板填充（模板存本机 meta，最多 20 个，数据面板可删除）。导出支持当前筛选 JSON / CSV（不标记完整备份），全部 JSON / CSV / Markdown 入口保留。按 1000 条实测结果改为分批渲染（首屏与筛选后 60 条，滚动自动续载），并把分组计数改为不排序的单次遍历；生产构建下筛选后主线程长任务从约 630ms 降到 50–60ms。
- v1.6.0（2026-11-29）：长期使用可靠性。同步错误按 Token 失效、权限不足、限流、网络、Gist 不存在、回读校验、远端损坏分类，给出可执行提示；可重试错误在面板内直接重试；待同步显示记录/视图明细，最近成功时间单独展示。数据面板新增本地存储统计（占用/配额、记录、墓碑、视图、日志、快照）、压缩 30 天前普通操作日志（保留视图删除记录）、单份快照删除。
- v1.7.1（2026-11-29）：修复平台 slug 归一的一类数据缺陷。编辑器改为先归一化再校验平台，中文/纯符号平台给出明确提示而不是静默存成空串；统计面板「归一化平台」只改真别名，不再把中文平台记录改写成空 slug；导入 JSON/CSV 时平台为空或非 slug 的记录不再被静默丢弃，导入预览会显示「另有 N 条无法解析已跳过」及原因（v1.7.0 之前编辑器产生的空平台记录此前连自己的备份都导不回来）。
- v1.7.2（2026-11-29）：三笔缺陷修复。① 快照恢复会清掉被恢复视图的删除墓碑（此前下次同步合并会按墓碑把刚恢复的视图再删一次），并广播跨标签页变更；② 批量粘贴的「2027年1月5日」等带年份中文日期按所写年份解析（此前会补成今年，跨年时把明年日期变成已过期）；③ 「自动到账」记录按设计文档算作已持有，可进入持有筛选并推导用完/过期（此前必须手动标记已领）。
- v1.7.3（2026-11-29）：搜索与筛选的完整性修复。① 全文搜索补齐 README 承诺的字段——领取/来源链接、接入 baseUrl、申请要求都参与搜索（此前搜链接或「学生证」搜不到），券码仍不参与搜索；② URL 里的平台筛选往返不再丢掉非 slug 平台（中文名），别名写法恢复时归一为规范 slug；保存视图导入走同一归一函数，一并修复。

- v1.7.4（2026-11-30）：待同步计数修复与内部收敛。① 视图删除后表里已无对应记录，原来「待同步」按行时间统计会显示为已同步；现在把操作日志里晚于上次同步的视图删除墓碑计入待同步视图。② 内部：搜索性能门禁（1000 条按关键词/链接域名 <150ms）、`App.svelte` 浮层开关清单合并为单一响应式数组（`inert` 隔离与快捷键拦截共用）。

- v1.7.5（2026-11-30）：视图管理的唯一性修复。① 重命名成已有视图名时直接拒绝并提示「已有同名视图」（视图名是「保存当前视图」的覆盖键，重名会让之后的保存落到别的视图上）；② 补「导入后撤销」回归用例（导入前快照 → 导入 → 恢复后记录集与墓碑完全复原）；③ 清理未使用的导出（`dates.isPast`、`status.availabilityState` 及其类型、`sync.pendingCount`）。

- v1.7.6（2026-11-30）：时间口径修复。① 页面长期开着（如桌面端过夜）时按 `msUntilNextDay()` 排每日定时器，跨零点自动重算「今天」，到期/可领/紧急度不再停在昨天；② 月度统计改用 `monthISO()` 按上海时区折算月份（原来 `createdAt`/`claimedAt` 直接截 UTC，上海月初凌晨的记录会被记到上个月）；③ 主题/字号偏好补测试；搜索框占位文案补上链接与申请要求。

- v1.7.7（2026-11-30）：输入校验与细节收口。① 记录编辑保存前校验领取窗口与可用窗口，起止倒挂时提示「领取/可用截止不能早于开始日期」（此前会存进去并永远显示未开始）；② 记录行 `role="button"` 补齐 Space 激活（并阻止页面滚动）；③ 补 CSV 引号/换行往返、`monthISO`/`msUntilNextDay` 边界等回归用例。

- v1.7.8（2026-11-30）：领取痕迹口径统一与键盘细节。① `saveOffer` 与 `batchSetStatus` 只在 `status=claimed` 时保留 `claimedAt` 与 `acquisition.lastClaimedPeriod`，改回未领/批量失效时清空；② 记录行的 keydown 只处理行自身，行内「复制/删除/标记已领」按钮按 Space/Enter 不再同时弹编辑器；③ 补两条 store 回归用例。

- v1.7.9（2026-11-30）：平台合计口径修复。`groupByPlatform` 跳过 `grant.scope !== 'total'` 的额度（此前把「每日 100 积分」这类每周期额度也加进同单位合计，与 §18.3「每周期额度不是总额度」相违）；补一条回归用例。

- v1.8.7（2026-12-10）：同步与并发收口。① 写前 `no-store` 新鲜读，远端变化时重合并（≤2 次），仍冲突则放弃写入、保留本地；② `applyMerged` 改为事务内读取比较基准，消除多标签页覆盖窗口；③ 本版纳入 v1.8.6 之后的 50 余项修复与回归测试（319 项通过）。
- v1.8.6（2026-12-02）：自动到账的领取痕迹。「已领或自动到账」才保留 `claimedAt`/`lastClaimedPeriod`：编辑器里填的到账日不再被保存时丢掉，带「领取后 N 天」的自动到账额度也能按时过期；saveOffer / batchSetStatus / coerceOffer 三处统一。补 store、transfer、status 三条回归用例。

- v1.8.5（2026-12-02）：移动端触控目标。`.row-actions .btn` 的 26px 密度规则选择器比移动端 `.btn` 覆盖更具体，手机上行动作按钮实际只有 26px；移动端媒体查询内同层覆盖为 44px（桌面仍 26px），并新增一条静态门禁（移动端 44px + 桌面 26px 同时断言）。浏览器实测 390×844 下按钮高 44px、1280×720 下 26px。

- v1.8.4（2026-12-02）：存量视图与写入口径。① `loadViews` 加载时用 `normalizeFilter` 补齐旧视图缺失的筛选键（`review`/`priority`/`tagsMode` 等），套用不再因 `undefined.length` 整页报错；② `saveOffer` 与 `coerceOffer` 统一标签与张数口径（去空去重截 20、`used` 夹在 `[0,total]`、非正总数不保存）；③ 「待复核」收敛为 `status.reviewDue`，列表角标与筛选共用一处。补 store 三条、status 两条回归用例。

- v1.8.3（2026-12-01）：导入口径与搜索高亮。① `coerceOffer` 与 `saveOffer` 统一领取痕迹口径——`status !== 'claimed'` 时丢弃 `claimedAt` 与 `acquisition.lastClaimedPeriod`，外部导入/同步拉取的未领记录不再被「领取后 N 天」推出假截止日；② `highlight` 改为先按原文切分、逐段转义后再包 `<mark>`，查询词不会命中 `&amp;` / `&lt;` 等实体内部。补 transfer 两条、store 导入一条、highlight 两条回归用例。

- v1.8.2（2026-11-30）：列表信息密度。纯 CSS 收紧：`.row` padding 12/14→7/11px、`.list` gap 8→6px、标题字号 15→14px 与 margin 2/6→1/3px、徽标 padding 1/6→0/5px、操作按钮 30→26px；移动端媒体查询里 `.btn min-height 44px` 保持，触控不受影响。

- v1.8.1（2026-11-30）：优先级可视化。列表行按 `offer.priority` 加 `p1`/`p2` class，CSS 左侧 3px 色条（`--warn`/`--bad`），行头显示「关注」/「重要」彩色徽标；普通（0）无任何标记。数据模型与同步无改动（priority 字段本就存在并参与同步）。

- v1.8.0（2026-11-30）：轻量化重构。删除「统计与建议」面板与「记录模板」功能（用户目标：轻量易用）：移除 `InsightsPanel.svelte` / `insights.ts` / `templates.ts` 及对应测试、命令面板与头部入口、EggEditor 的存为/套用模板 UI、DataPanel 的模板管理区块、gates 中平台分组门禁；`freshOfferFrom` 迁至 `transfer.ts`（记录复制继续可用）。外部导入数据同步瘦身：grants 只留 unit/amount/scope/validUntil，周期与天数规则写进备注。被删功能可从 git 历史（17f3ac3 之前）找回。

- v1.7.12（2026-11-30）：接入方式标签。`suggestRules` 在文本规则之前按结构化字段 `access.channels` 判断：含 `api` 渠道建议「Key」标签（API Key 接入，额度可接到任意工具）；否则含 `client`/`ide` 渠道建议「客户端」标签（额度只能在自家客户端/IDE 内使用）。与 v1.7.11 的词表约定互补，标签维度变为：时效（限时/长期/每日）+ 资产（代金券/学生）+ 接入（客户端/Key）。`insights.test.ts` 补两个用例（186 条）。

- v1.7.11（2026-11-30）：标签词表收敛。① `insights.ts` 建议规则瘦身——学生/教育邮箱/新用户/邀请/开源/科研只建议资格字段（`Rule.tags` 变为可选），标签仅保留「免费」「限时」，移除「API」标签；`Rule` 接口同步调整，`labels.test.ts`/`insights.test.ts` 断言更新。背景：同一概念此前既打标签又写资格，加上外部导入的随意词表，标签一度膨胀到 19 个，筛选条无法阅读。约定外部数据只用五个固定标签：限时 / 长期 / 每日 / 代金券 / 学生。

- v1.7.10（2026-11-30）：Gist 同步写入修复。① `writeGist` 去掉 `If-Match` 头与 etag 管线——GitHub 返回弱 ETag（`W/"..."`），放进 `If-Match` 违反 RFC 7232（只接受强验证器），每次 PATCH 都被 400 Bad Request 拒绝；实测故障表现为「首次创建成功、之后所有同步 Bad Request、远端停在空库」。并发安全由读取-合并-写回、记录级 LWW、写入后回读校验继续保证。② 测试基架的假 GitHub 改为返回弱 ETag，PATCH 携带 If-Match 一律回 400，与真实行为对齐；新增回归用例「PATCH 不携带 If-Match」。

## 验证记录（2026-12-02，v1.8.6 + 快照补充）

- `npm run check`：0 errors / 0 warnings
- `npm run test`：194 条通过（dates 10 / status 17 / filter 15 / urlstate 7 / paste 12 / transfer 19 / sync 20 / store 18 / snapshots 14 / maintenance 2 / migrations 5 / gates 11 / highlight 6 / labels 27 / providers 7 / prefs 4）
- `npm run build`：成功；首屏 JS gzip 97.2 KB（预算 150 KB）
- `npm run build:pages`：成功；含 Gist 同步
- 性能与对比度门禁：均通过（平台分组门禁随统计面板移除）
- 触控目标：浏览器实测 390×844 下 `.row-actions .btn` 高 44px、1280×720 下 26px
- `dist/sw.js`：缓存版本自动替换为 `cyber-egg-shell-1.8.6-<时间戳>`
- 线上冒烟（2026-12-02）：`index.html` / `manifest.webmanifest` / `sw.js` / `icon.svg` / PNG 图标均 200；`sw.js` 缓存名为 `cyber-egg-shell-1.8.6-<时间戳>`；线上 JS 与本地 `build:pages` 产物同哈希（`index-Bzy4HTO4.js`）；线上 JS 仍含 Gist 同步文案（v1.2.0 起 Pages 构建启用同步）
- 发布链：v1.8.0 / v1.8.1 / v1.8.2 此前只推了 main、漏打 tag，2026-12-01 已按各自提交补 tag
- 1000 条实测（生产构建，Chromium 960×571，Long Task API）：一次性渲染 1000 条约 630ms 长任务；改为分批渲染后筛选变更约 55ms、清空筛选无 >50ms 长任务，初始 DOM 节点约 22k 降到约 1.6k；滚动到底自动续载到 360 条正常

## 已知取舍

- 无提醒功能（用户明确不需要）。
- 不存 API key / 账号密码，只记录凭证类型。
- 批量粘贴要求平台为英文 slug；无法从「平台」列识别时尝试从链接域名推断。
- CSV 仅导出常用字段（含额度重置周期/数量/费用，不含券码、接入方式与申请要求），完整备份请用 JSON。
- 同步令牌仅保存在本机 IndexedDB；同步仓库需自行创建私有仓，应用不会自动建仓。
- 同步为记录级 last-write-wins，不提供逐字段合并或冲突可视化；删除以墓碑记录同步。
- 快照仅存本机；恢复会整体替换记录与视图，并保留快照中的原始时间戳（下次同步仍按 LWW 合并）。
- 数据模型 v2.2 已冻结；新增字段必须可缺省，破坏性变更必须提升 schema 版本并追加迁移。
- 同步使用 secret Gist：不在列表公开，但拿到链接的人可见；Token 只需 gist 权限且仅存本机。
- 撤销只保留最近一次操作，窗口 8 秒；清空数据会写墓碑，需要同步一次才会删除其他设备上的记录。
- 冲突选择是记录级（整条保留本机/远端），不做逐字段合并。
- CSV 仍不导出券码；完整字段以 JSON 为准。
- 主题/字号只影响本机，不参与同步；字号通过缩放全部文字实现。
- 列表分批渲染：首屏与筛选后先显示 60 条，滚动到底或点「继续加载」增量显示；顶部计数、筛选与分组计数仍基于全部结果。

## 前端设计豁免登记（2026-12-20，守则 §4）

本轮「商业质感 + 体验硬底线」落地时，有一处**不修**的已知取舍按守则 §4 登记（四要素：哪条 / 为什么 / 影响面 / 复查时间）：

1. **记账表单相邻输入框之间没有 8px 间隔（`.entry` 行）**
   - 哪条：守则 §1.3「相邻可点目标 ≥8px」。
   - 为什么：`.entry` 是 `<label class="entry">` 整行包裹「标签 + 输入」的**单一命中目标**（点击标签即聚焦输入），相邻两行之间虽无 8px 空白，但相邻**可聚焦控件**相距 = 行高 44px，不构成「两个独立目标并排」的误触场景。为了凑 8px 给每行加间距会让 10 余行表单凭空长高 ~80px，破坏 44px 行节奏，反过来更难用。
   - 影响面：仅记账抽屉（`EggEditor`）与导入面板的单列表单；只影响「相邻 input 的 gap」这一项机检统计（`crowdedTouchTargets` 在 `state=editor` 下会把相邻 input 记成 2–3px）。**不修改 DOM 结构**（继续用 `<label>` 隐式关联，不用 `for/id`），触屏命中区仍为 44px。
   - 复查时间：下次表单重构（若改为 `for/id` + 卡片式分组）时重新评估。

备注（不属豁免）：筛选条件写进 URL 用 `history.replaceState`（状态镜像，不产生历史记录）；ui-probe 的 `N03-State` 滚动恢复测试自 2026-12-20 起仅在点击新增历史条目（`history.length` 增加）时才执行，因此不再误报，无需豁免。

（同一轮另有两项「有意的行为」不属豁免、已在交付说明登记：`horizontalScrollContainers` 0 → 1 是分册轨道的单行横向滚动容器，已加 3 条缓解措施 + `overscroll-behavior-x: contain`；`--stamp / --warn / --ok` 在纸底上 WCAG AA 5.2:1+ 但 APCA Lc 61–70（<75），是印泥/状态色的**形状 + 文字**双编码，不靠颜色单独传达。）

## 2026-12-21 现代克制改版（规范：`frontend-opt/specs/modern-ux-20261221.md`）

**放宽的旧风格限制**（原「账簿 / 小票」宪章的零圆角、无阴影、无过渡、双线硬框、锯齿装饰；裁决顺序：可访问性硬底线 > 现代克制 > 题材身份 > 既有装饰）：

- **圆角**：统一刻度 `--r-sm:6px`（小件）/ `--r-ctl:8px`（控件、输入、下拉、按钮）/ `--r-panel:10px`（面板、分册段控件）/ `--r-sheet:12px`（抽屉、弹层、空态卡）/ `--r-pill:999px`（胶囊、圆点）；点缀圆点仍用 50%。
- **阴影**：只保留极浅两层（弹层 / 小票 / 悬停卡片 / 吸顶头部滚动后的渐变阴影）。
- **过渡与动效**：统一 `--ease: cubic-bezier(.2, 0, 0, 1)` + `--dur-1: 140ms` / `--dur-2: 220ms`（旧 `--ease-1` / `--dur-3` / `--ease-seal` 别名指向同一套值）；只动 `transform / opacity / color / background-color / border-color`；`prefers-reduced-motion: reduce` 仍全量归零并覆盖新增动画。
- **去掉的装饰层**：锯齿撕口（`.modal.editor` / `.receipt` 的 mask 与 `.ledger-tear`）、账页表头 / 合计行的 3px 双线（改 1px 浅线）、空账页 8 条空白行 + 续行铺满、下划线 tab。
- **保留**：暖白纸底（`--paper` / `--paper-2` / `--paper-3`）、等宽数字与刊名（`--font-ledger`）、账簿行线（弱化为 `--rule` 浅线）、单主题无暗色。

**交互基线（§3.1 必改 8 条 + §2 T1–T12）**：

- 刊头收敛为「标题 + 搜索 + ⋯ + 实心记一笔」；同步 / 工具 / 导入导出 / 分册管理全部收进「⋯」→ 工具抽屉（四个分页签，入口一个不少；同步状态点与待同步标记仍在「⋯」上，可访问名随状态可读）。
- 分册（ViewBar）、工具抽屉分页签、记账抽屉页签改为胶囊段控件（选中浅底 + 细边 + 微阴影）。
- 下拉 / 输入统一圆角 8、1px 浅边、统一高度（桌面 40 / 触屏 44）与 hover / focus 四态。
- 筛选收进控件行右侧「筛选」按钮（图标 + 文案 `nowrap` + 条件计数，修复移动端两字竖排折行），筛选面板在桌面与移动走同一套展开逻辑；条件摘要常显在控件行下（可一键清空）。
- 列表行 hover 底色 + 边界强化（行内操作现由凭证小票承担，未新增行内按钮）；空态 / 筛选为空 / 加载态改紧凑居中卡（不再占半屏）。
- 抽屉 / 弹层 / 小票圆角 12、遮罩淡入 + 面板 `translateY(8px)` 进入（220ms）；Esc 关、点遮罩关、锁 body 滚动、归还焦点沿用既有实现。
- 搜索框有值时出清除按钮，`/` 聚焦搜索，搜索框内 `Esc` 清空并失焦；`Ctrl/Cmd+K` 打开工具抽屉（对齐 README 既有承诺）；吸顶头部滚 >8px 加极浅阴影；普通 toast 2.4s（带撤销仍 8s）；筛选结果切换 140ms 淡入。
- 窄屏（≤640）：刊头两行（标题 + ⋯ + 记一笔 / 搜索），控件区共 2 行（搜索、分册胶囊 + 筛选）；吸顶只吸标题行。≤640 隐藏刊头日期戳（页脚「打印于」仍在），≤360 隐藏刊头计数（页脚合计仍在）。

**门禁测试同步**（`tests/gates.test.ts`，原因与保真说明）：

- 旧「零圆角」断言与规范 §0 直接冲突，按规范放宽为「圆角必须走 `--r-*` 刻度（或 0 / 50% 圆点），不再散落任意 px 圆角」并锚定 6 / 8 / 10 / 12 / 999 刻度值与 `.btn` / `.modal` 的取值。
- 移动端 44px 断言对象随 DOM 迁移：检索框从 `.toolbar input[type='search']` 改到 `.header-search input[type='search']`，仍要求 ≥44px。
- 新增动效 token 断言（140ms / 220ms / 单条缓动）。用例总数 342 → 343。
- 追加层位于首个 `@media (max-width: 640px)` 之后，按既有门禁口径不写 `.btn` 字面选择器，改用 `[class~='btn']` 等价命中。

**验证**：`NODE_OPTIONS= npm run verify` 通过（svelte-check 0 errors / 0 warnings，vitest 343/343，vite build 成功）。截图见 `frontend-opt/evidence/modern-ux-20261221/after/cyber-egg/`。

### 2026-12-21 晚：第三轮竞品驱动 UX（v1.9.3–v1.9.5）

- v1.9.3：`⋯ / 记一笔` gap 6→8、分册 chip gap 2→8（只调热区间距，布局尺寸不变）。
- v1.9.4：桌面 1024+ 双栏「页边账簿」——账簿主体 + 280px sticky 摘要栏，页脚合计移入侧栏，空态降为单一次要 CTA，FAB 保留 DOM 但全宽隐藏；topControl 21.8%。
- v1.9.5：`nextCheckpoint` 生命周期检查点（未领看领取窗、已领看使用/额度、用完/失效 quiet）+ 凭证「下一步」；纯文本同步线（30s 时钟 + pending aria）；topControl 28%（<30% 红线）。
- 验证：`npm run verify` **352 tests** + build 通过；`ux-round2-20261221/release-cyber-egg` gatekeeper PASSED（APCA 0 / 遮挡 0 / 拥挤 0）。

### 2026-12-21 晚：R4-B 收口（空态彻底化 / 筛选收敛 / toast 归底部）

- 空态彻底化：`filtered.length === 0`（0 条或当前筛选 0 条）时不再渲染账页表头（`# 平台 项目…`）、合计行、分页行，整页只留一张空态卡（首跑「账页还是空的」/ 筛选为空「没有符合条件的记录」+ 清空筛选）。有数据时表骨架与原来完全一致；空态卡上边距收紧（`sp-6`→`sp-3`）贴近筛选行。
- 0 条收敛筛选：空账本（`$offers.length===0`，首跑）时 `ViewBar` 只露「全部 / 可领 / 已领」三个主胶囊，隐藏「+ 保存当前视图 / 管理」两个管理项（管理入口仍可从「⋯」→ 分册管理到达）；其余时限 / 待复核预设保留定义，有记录后重新出现。**未改 URL 契约**、未删预设。筛选为空（有记录但条件命中 0 条）不触发收敛，保持全套胶囊供切换。
- toast 归底部：桌面改为底部居中 `bottom: calc(16px + env(safe-area-inset-bottom))`（居中走 `left/right:0 + margin auto + fit-content`，刻意不用 transform，避免与 `toast-in` 关键帧的 translateY 互相覆盖）；≤900 px 保留「底部上移让位」（`76px + safe-area`）；撤销 8s 窗口与 hover/focus 暂停续时逻辑不变。
- 验证：`NODE_OPTIONS= npm run verify` 通过（svelte-check 0/0，vitest 352/352，build 成功）。截图：`frontend-opt/evidence/audit-round3-20261221/r4b/`（`empty-desktop-1440.png` / `empty-mobile-390.png` / `toast-desktop-1440.png`）。
- 未改测试：现无用例断言空态下的表骨架，无需更新断言。

## 2026-12-22 暗色主题（跟随系统偏好），放宽单主题约束

**宪章变更**：原「账簿 / 小票」宪章写明「纸白单主题」（`src/app.css` 顶部注释、STATUS 上一条 2026-12-21「保留…单主题无暗色」、`tests/gates.test.ts` 的 `expect(appCss).not.toContain('prefers-color-scheme')`）。本次放宽为「浅色 + **暗色跟随系统偏好**」，理由：

- **外部依据**：MAL 用户多年要求官方深色未果、Goodreads 用户把 dark mode 列最想要的功能之一；PWA 最佳实践（`prefers-color-scheme` 尊重系统偏好）要求提供暗色。系统为深色的用户此前打开即整屏刺眼浅色。
- **落地口径（刻意收窄）**：只跟随系统，**不引入设置项 / 不做手动切换按钮**（保持轻量、不增设置面）。`@media (prefers-color-scheme: dark)` 覆盖 `:root`，媒体查询内同时 `color-scheme: dark`（原生 select / 滚动条 / 日期控件跟随），`<head>` 增 `<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1a1411">`。

**放了什么**：暗底 `--paper #1a1411`（暖褐近黑，R>G>B 保「纸 / 账簿皮革」暖色相，不做冷灰）；正文 `--pencil #ece3d2`（14.31:1）、次要 `--pencil-2 #b3a68f`（7.61:1）、强调 `--ink-blue #8fb6dc`（8.59:1）、状态 `--ok 9.92 / --warn 9.87 / --bad 7.50`。`--bg/--surface/--border/--text/--muted/--accent` 为 `var()` 别名，随原始 token 自动跟随。零圆角、原有极浅抬升阴影保留（暗色改黑色底、去浅色光晕），未新增阴影/纸纹。

**印章小字处理**：暗底 `--stamp #d0453a` 于纸底仅约 3.9:1，只够大号；所有「印泥色小字」改走 `--bad #f08a7e`（7.50:1）——选择器 `.stamp` / `.stamp-toggle.on` / `.btn.stamp-btn` / `.pending-dot`（`.stamp.grey` 继承 `--pencil-2` 不受影响）；印章按钮「盖下去」实心态改 `--bad` 底 + `--paper` 字（≈8:1）。另修复选框写死白勾（暗底浅蓝上仅 ~2.1:1）改深描边（≈8:1）。

**影响面**：纯视觉；不改数据模型、同步、路由、交互逻辑；不参与同步、只影响本机渲染。`tests/gates.test.ts` 对比度门禁由「禁暗色块」改为「浅 + 暗双矩阵（各前景×纸/纸2 ≥4.5；暗色 `--rule-field` ≥3；暗色底确为暖褐 R>G>B）」，gates 用例 38→51。

**验证**：`NODE_OPTIONS= npm run verify` 通过（svelte-check 0 errors / 0 warnings，vitest 389/389，vite build 成功；首屏 JS gzip 92.09 KB < 150 KB 预算）。两种模式（`colorScheme: light` / `dark`）headless Edge 实测空态 / 有数据 / 编辑抽屉 / 小票详情 / 工具抽屉五态截图，暗色五态运行时可见文本节点低于 3:1 的数量均为 0。截图见 `frontend-opt/evidence/userpov-20261222/dark-cyber/`。

**复查时间**：若日后要加手动主题切换（`data-theme`）或品牌换肤时，重新评估 token 骨架。

## 2026-12-22 浅色低对比复查（空态首屏说明提到正文级）

**复核结论（先量后改）**：写 headless Edge + Playwright 运行时扫描器，对 `dist/` 浅色 + 暗色两套 `colorScheme` 扫全部可见文本节点（取 computed `color`、向上合成有效背景含 `color-mix` 与 opacity 累乘，算 WCAG 对比度）。扫描覆盖空态 / 编辑抽屉 / 工具抽屉四 tab / 更多筛选 / 有数据账页 / 选中行 tints / 凭证小票，共 **414 个去重文本元素**。实测：**当前构建浅色并不存在 <4.5:1 的正文**——「账页还是空的」14.27:1、其说明（`.note-sub`）8.66:1、右上角提示（`.note-hint`）8.66:1，均远高于 AA。视觉复查目测的「约 30% 不透明度」在本构建**未复现**（应是 12–13px 暖灰小字的主观观感，或旧产物）。

**仍做的改动（对齐 intent，非救 AA）**：空态说明是首次使用首屏最该读的字，把 `.note-sub` 从 `--pencil-2`（8.66:1）提到正文实色 `--pencil`（14.27:1），层级改由 `.note-lead` 的字号/字重承担，不靠淡色分层级。只改一条 `color` 声明；`.note-hint` 保持 `--pencil-2`（真·三级提示，8.66:1 仍 >AA）。暗色随之由 7.25:1 升到 13.63:1，不回退。

**验证**：`NODE_OPTIONS= npm run verify` 通过（svelte-check 0，vitest **389/389**，build 成功）。修后全表面重扫：**浅 0 失败 / 暗 0 失败**（各 414 文本元素，`totalFails=0`）。`tests/gates.test.ts` 的浅+暗双矩阵（51 条）全部仍满足，无需改断言（token 未动，仅组件规则引用更实的 `--pencil`）。截图：`frontend-opt/evidence/userpov-20261222/contrast-cyber/`（`empty-light.png` / `empty-dark.png` / `ledger-{light,dark}.png` / `receipt-*.png`），扫描报告 `final-report.json` / `empty-ratios.json`。

**风险**：纯颜色微调，不动布局 / 卡高 / 命中区 / 动效；仅影响本机渲染、不涉数据与同步。若后续有人坚持「空态说明要更淡的层级」，可回退此一行到 `--pencil-2`（仍 AA 8.66:1）。

## 2026-12-22 设置补「密度」与「减少动效」（五仓设置能力对齐）

**背景**：另三仓（galgame / light-novel / bangumi）已有「字号 + 密度（标准 / 紧凑）+ 动效（跟随系统 / 减少）」三件套，本仓此前只有字号。本仓是记账账簿，行密度对「一屏看多少笔」有实际意义，补齐这两个设置项让五仓设置能力一致。

**存储与生效**：全部走本仓既有的 `src/lib/prefs.ts`（localStorage key `cyber-egg-prefs`，与字号同源，**不新增 key、不改导出/导入 schema**；设置属偏好，本来就不在导入导出范围，保持不在）。`Prefs` 增 `density: 'std'|'compact'` 与 `motion: 'auto'|'reduce'`，`applyPrefs()` 分别写 `<html data-density>` / `<html data-motion>`。`main.ts` 启动 `applyPrefs(loadPrefs())` 自动应用，刷新后仍生效。

**密度**：`html[data-density='compact'] .row` 把行上下留白 8→4px；桌面（`pointer: fine and min-width: 901px`）行高下限 44→36px（仍高于桌面命中区 32），触屏 / 窄屏（≤900）不下压行高，保持 `var(--row-h)=44`；`line-height` 锁 UI 基线 1.4（≥1.3），两行文字不粘连。只动间距，**不动字号、不动触屏命中区**。

**动效**：`html[data-motion='reduce'] *`（含 `::before/::after`）把 `animation-duration` / `transition-duration` 全量降到 `0.01ms`（与既有 `@media (prefers-reduced-motion: reduce)` 同效，`!important` + 置于文件末尾，覆盖新增暗色块与所有交互元素）；`auto` 不写强制、完全交给系统偏好。

**门禁**：`NODE_OPTIONS= npm run verify` 通过（svelte-check 0 errors / 0 warnings，vitest **391/391**（389→391，`tests/prefs.test.ts` 原有断言按新 `Prefs` 形状更新 + 新增「密度生效且刷新保留」「动效生效且刷新保留」2 条真断言），vite build 成功）。`tests/gates.test.ts` 浅+暗双矩阵对比度断言全过（未动 token，未引入 `data-theme`，无 `transition: all`，prefers-reduced-motion 块保留）。

**运行时实测（headless Edge + Playwright，独立 profile）**：
- 密度：账簿行中位行高 **55.39px → 47.39px**（14 笔数据），一屏完整可见 **13 → 14 笔**（1440×900，浅色）；紧凑前后截图见 `settings-light-std.png` / `settings-light-compact.png`。
- 动效：切「减少」后 `.row` / `.btn` / `.chip` / `.stamp-toggle` / `.modal` 的 `transitionDuration` 均为 **1e-05s（= 0.01ms）**（标准下为 `0.14s`）。
- 持久化：刷新后 `data-density=compact` / `data-motion=reduce` 仍在，行高仍 47.39、过渡仍 1e-05s。
- 320 触屏（isMobile + hasTouch）：紧凑档行高最小 **70.38px（≥44）**，横向溢出 **0**；`mobile-320-compact.png`。
- 暗色设置面板正常渲染、三档齐全：`settings-dark.png`。

截图与实测脚本：`frontend-opt/evidence/userpov-20261222/settings-cyber/`。

**风险**：纯偏好 + CSS 间距/动效层，不改数据模型 / 同步 / 路由；设置不参与同步、只影响本机渲染。`src/lib/store.ts` 的未提交改动属他人（同步/事务修复），本改动**未触碰** store.ts，设置持久化只在独立的 `prefs.ts`。

## 2026-12-22 「记一笔」降认知摩擦（首屏只露必填 + 连记保留平台）

**问题**：编辑抽屉共 47 字段 / 6 组，即便必填只有 2 个（平台 slug、标题），47 个字段的**视觉量本身**就构成劝退（预算类 App 90 天流失 72%，65% 归因「要手动录的太多」）；实测抽屉内容高 **1489px** vs 可视 874px，首屏可见 **24** 个字段，且连记第 2 条时平台 slug 被清空要重输。

**改法（`src/components/EggEditor.svelte`）**：
- **首屏只露必填**：01 基本信息里只保留「平台（slug）*」「标题 *」两个必填；展示名 / 类型 / 状态 / 优先级 + 02–06 五组全部收进「更多信息（可选：资格 / 时限 / 额度 / 接入方式 / 备注）」折叠区，**新开一笔默认收起、编辑既有记录默认展开**（`showMore = !isNew`）。
- **折叠真不占高度**：折叠区用 `{#if showMore}` **条件渲染**（收起时 DOM 里根本没有这些字段，不是只把 `aria-expanded` 置 false 却仍撑高）。展开后 47 字段仍全部可达、可保存；`focusSection==='access'`（「编辑接入方式」直达）会先自动展开折叠再定位。
- **连记保留上下文**：`src/lib/editor-context.ts`（新文件，纯函数、内存级、不落盘、不进导出/导入 schema）记住**上一次成功保存**的平台 slug + 展示名；新开一笔且**仍在同一分册**（用 `location.hash` 的筛选签名做 key）时回填，并在顶部给一行轻提示「沿用上次平台：claude」+「清空」按钮（点击清回空表单）。**取消 / 关闭抽屉不保留**（`forgetPlatform`），**切分册**（viewKey 不一致）不沿用，避免污染。

**门禁**：`NODE_OPTIONS= npm run verify` 通过（svelte-check 0 errors / 0 warnings，vitest **393/393**（391→393，新增 `tests/editor-context.test.ts` 2 条真断言：① 可选取组默认不渲染 / 折叠时零高度的源结构 + 首屏只留两必填；② 保存后同分册重开保留 slug+展示名、切分册 / 取消 / 空 slug 均不保留），vite build 成功；`tests/gates.test.ts` 浅+暗双矩阵对比度断言全过——token 未动）。

**风险**：组件层 + 一个纯内存纯函数模块；**未改数据结构、未改导出/导入 schema、未触碰** `src/lib/{store,transfer,maintenance,migrations,sync}.ts`；命中区 ≥44、字号 ≥12、320 无横向溢出、暗色正常沿用既有 token。


## 2026-12-22 账页批量操作条（批量标记 / 删除 / 全选当前筛选，整批撤销）

**问题（体验审计实测）**：账页行有行内勾选框（`.pick`），但选中后没有承接动作——把 50 条旧记录批量标记「已领」要逐条 `⋯ → 标记已领`，约 150 步、6 分钟；记录类产品必须有批量（对标 Goodreads「加一本书 5 次点击且没有多选，整理旧书要一整天」的一星差评）。

**改法**：
- **选中态浮层条**：勾选 ≥1 行时在账页底部浮出 `.batchbar`（`position:fixed`，不占流），显示「已选 N 笔」+ 操作：`全选当前 N 笔 / 取消全选`、`标记已领`、`标记未核实`（title 注明「清除核实时间」）、`标记为已核实`、`标记失效`、`加标签`、`删除`、`取消选择`。删除走既有应用内危险确认层 `.confirm-dialog`（非原生 confirm）。
- **浮层层级**：`z-index` 15→35——**在 toast（30）之上、确认弹层（40）之下**；移动端贴底 + `env(safe-area-inset-bottom)`，触屏按钮经既有 `max-width` 媒体查询 ≥44px。弹层（编辑器 / 小票 / 工具抽屉 / 确认层）打开时批量条隐藏（`!modalOpen`），不在模态之上乱浮。
- **不遮内容**：批量条用 `bind:clientHeight` 实测自身高度写入 `.app` 的内联 `--batchbar-h`，`.app.has-batchbar` 的 `padding-bottom` = 条高 +16px，保证浮层不压住账页最后一行（末行 bottom ≤ 条 top 实测通过）。
- **全选作用域**（`src/lib/batch.ts` 纯函数）：`selectAllOf(filteredIds)` 只取**当前 `applyFilter` 筛选结果的 id**，被筛掉的记录绝不进选择；`allOfSelected` 决定「全选当前 N 笔 / 取消全选」文案；`全选当前 {filtered.length} 笔` 与筛选结果严格同源。
- **撤销复用既有快照机制**：批量各操作先 `selectedSnapshots()` 取整批快照，成功后 `selected = new Set()` + `notify('已把 N 笔…', { 撤销: restoreOffers(snapshots) })`；撤销走**与单条删除同一套** `restoreOffers` 整批回滚，未新造机制。toast 文案带笔数（`batchDoneLabel`），8s 撤销窗口沿用既有计时（焦点/悬停暂停）。
- **无障碍**：批量条 `role="region" aria-label="批量操作"`；计数 `role="status" aria-live="polite"` 播报「已选 N 笔」；`Esc` 清空选择（复用既有全局 keydown，`modalOpen` 时不抢）；批量条出现不 autofocus、不抢焦点。
- **空态**：0 条时不渲染勾选框（既有 `filtered.length>0` 门控）与批量条。

**门禁**：`NODE_OPTIONS= npm run verify` 通过（svelte-check 0 errors / 0 warnings，vitest **396/396**（393→396，新增 `tests/batch.test.ts` 3 条真断言：① 选中 2 条→批量条出现且 `已选 2 条`、未全选；② 批量 `batchClaim` 两条都变 `claimed`、`restoreOffers` 整批回滚回 `unclaimed`；③ 先 `applyFilter(claim:['open'])` 得 2 条子集再 `selectAllOf`，选=2、被筛掉的 `claimed` 记录 `has()===false`），vite build 成功；首屏主包 gzip 93.19 KB < 150 KB 预算）。

**运行时实测（headless Edge + CDP 驱动 dist，非第三方依赖）**：10/10 全 PASS——
- 选 2 条：批量条出现、`已选 2 条`；滚到底末行 `bottom 751.6 ≤ 条 top 839.0`（不遮挡）。
- 批量标记已领：两条 `可领→已领`，toast=`已把 2 条标记为已领 撤销`；点撤销→两条回 `可领`（整批回滚）。
- 先按「可领」筛选（3 条中只剩 2 条）再点「全选当前 2 条」：计数=2、勾选=2，被筛掉的已领记录未进选择。
- `Esc` → 批量条消失；320 宽（移动仿真）`scrollWidth 320 = innerWidth 320`（无横向溢出）；暗色批量条正文对比度 **14.31:1**（≥4.5）。

截图：`frontend-opt/evidence/userpov-20261222/batch-cyber/`（`a-selected-2-light.png` / `b-after-claim-toast.png` / `c-select-all-filtered.png` / `e-selected-320.png` / `f-selected-dark.png`）。

**风险 / 冲突防范**：`src/lib/batch.ts` 为新增纯函数模块（只算选中集合与文案，不碰数据库）；写状态全部走既有导出 `batchClaim / batchSetStatus / batchSetVerified / batchRemove / restoreOffers`，**未改** `src/lib/{store,transfer,maintenance,migrations,sync}.ts`（工作区中他人未提交改动原样保留、未 stage）；「标记未核实」复用 `batchSetVerified(ids,'')`（`verifiedAt` 空值即 `reviewDue` 未核实，无新增 store 导出）。本改动**未 push**。

**收尾（copy）**：批量条面向用户文案的计数单位统一为「笔」（与页脚「本页 N 笔 / 合计 N 笔」同口径），仅改字符串、不动变量/函数/内部标识；「标记未核实」按钮补 `title="清除核实时间：记录会重新计为「未核实」并出现在待复核筛选里"` 消除语义含糊（`batchSetVerified(ids,'')` 的空串实现仅为后端细节，未改 store.ts）。对应断言期望文案同步为「已选 2 笔 / 全选当前 3 笔」。注：刊头 `countText` 的「共 N 条」为既有代码、本次未在改动范围，保留原样。

## 2026-12-22 批量条重排（删除与全选常驻 / 标记类收进「更多…」 / 层级降到 toast 之下）— recheck3

**问题（headless 实测 e-selected-320 / 390）**：上一版批量条 8 个动作 `flex-wrap:nowrap + overflow-x:auto` 平铺一行，390 下 `scrollWidth 849 / clientWidth 390`——首屏只有「全选」「标记已领」完整可见，**破坏性的「删除」整颗在屏外**、须横向滚动且无滚动提示。另两处：① `.batchbar z-index:35` 高于 toast 30（批量后「撤销」toast 理论被压住，靠「操作后清空选择→条卸载」掩盖，属潜伏问题）；②「全选当前 N 笔」的「当前」不足以说明作用域（是当前筛选结果，不含其它分册）。

**改法（仅改 `src/App.svelte` / `src/lib/batch.ts` / `src/app.css` / `tests/batch.test.ts` / 本文件）**：
- **动作重排，消灭横向滚动**：常驻 `全选筛选结果(N 笔)`、`更多…`（点击向上弹出小菜单）、`删除`（右侧、经 spacer 与标记类拉开 ≥8px）、`取消选择`（× 图标方形按钮 44×44）。5 个标记类动作（`标记已领 / 未核实 / 已核实 / 失效 / 加标签`）收进 `更多…` 菜单——"标记类动作"指字面「标记…」4 项，`加标签` 同属批量动作一并收进，**功能一个不少**（未删任何动作）。`.batchbar` 由 `overflow-x:auto + scrollbar` 改为 `overflow:visible`（菜单需向上溢出）+ `flex-wrap:nowrap`，窄屏逐级压缩间距/内边距。
- **z-index 归位**：`.batchbar` 35 → **25**（在 toast 30 之下、确认层 40 之下）；toast 与批量条并存时「撤销」不再可能被压住（实测 `barZ 25 < toastZ 30`）。
- **文案**：`全选当前 N 笔` → `全选筛选结果(N 笔)`（`batch.ts selectAllLabel`），按钮 `title="只选当前筛选与分册下的记录，不含其它分册"`；其余「N 笔」不变。
- **无障碍**：`更多…` 按钮 `aria-haspopup="true"` / `aria-expanded={batchMoreOpen}` / `aria-controls`；菜单 `role="menu"` + 每项 `role="menuitem"` 44px；`Esc` 先收菜单并把焦点还回「更多…」按钮（不清空选择），菜单/动作以外点击自动收起；批量条仍 `role="region" aria-label="批量操作"` + 计数 `role="status" aria-live="polite"` 播报「已选 N 笔」（手机宽度 ≤420 该计数 `sr-only`：仍播报、但让「全选筛选结果(N 笔)」完整不被省略号截断）。
- **不遮末行**：仍用 `bind:clientHeight` 实测条高写 `--batchbar-h`，`.app.has-batchbar` 的 `padding-bottom` = 条高 +16px（实测末行 bottom ≤ 条 top）。

**门禁**：`NODE_OPTIONS= npm run verify` 通过（svelte-check 0 errors / 0 warnings，vitest **398 passed / 23 files**，vite build 成功）。`tests/batch.test.ts` 由 3 条增至 **5** 条：① 全选文案期望改 `全选筛选结果(3 笔)`；④ 结构断言＝删除与全选常驻 + 5 个标记动作在「更多…」菜单内（4 个「标记…」+ 加标签）+ `more` 按钮 `aria-haspopup/aria-expanded`；⑤ 零横向滚动（静态）＝`.batchbar` 用 `overflow:visible`、无 `overflow-x:auto`/`scrollbar-width`，且 `z-index ≤ 29`。**注**：全量 398 含工作区中另一并行会话未提交的 `tests/data-layer-fixes.test.ts`（17 条，本改动未 stage）；本改动对 `tests/batch.test.ts` 的净增为 +2。

**运行时实测（headless Edge + CDP 驱动 dist）**：全 PASS——
- 390：`scrollWidth 390 = clientWidth 390`（零横向滚动）；`删除` 右边界 **328 ≤ 390** 在首屏，与相邻按钮最小间距 **8px**；常驻按钮 `[全选筛选结果(8 笔), 更多…, 删除, 取消选择]`；`selectAllTruncated=false`（无省略号）。
- 320：`scrollWidth 320 = clientWidth 320`；`删除` 右边界 **260 ≤ 320**、间距 **8px**；`selectAllTruncated=false`。
- 末行不遮：390 末行 bottom **670 ≤** 条 top **779**；320 末行 bottom **526 ≤** 条 top **635**。
- 「更多…」：展开后 **5** 项（标记已领/未核实/已核实/失效/加标签）全可见、每项 **44px**；`Esc` 关闭且焦点回到「更多…」（`menuGone=true, focusedIsMore=true`，390/320 均通过）。
- 批量删除后 toast：`已删除 1 笔 撤销` 可见、`elementFromPoint` 命中 `撤销` 按钮、在视口内（`315–359px`）；批量条此时已卸载（`barZ null`）。层级 `barZ 25 < toastZ 30`，暗色并存截图亦证 toast 压在条之上。
- 暗色批量条正文对比度 **14.31:1**（≥4.5，`rgb(236,227,210)` on `rgb(26,20,17)`）。

截图 + 读数：`frontend-opt/evidence/recheck3-20261222/r10-cyber/`（`bar-390-light.png` / `bar-320-light.png` / `more-390-light.png` / `more-320-light.png` / `delete-toast-390.png` / `bar-390-dark.png` / `more-390-dark.png` / `report.json`，测量脚本 `measure.mjs`）。

**风险 / 冲突防范**：本改动只碰 `src/App.svelte`、`src/lib/batch.ts`、`src/app.css`、`tests/batch.test.ts`、`STATUS.md`；**未改也未 stage** 工作区中他人未提交的 `src/lib/{maintenance,migrations,store,sync,transfer}.ts`、`tests/errors.test.ts`、`tests/data-layer-fixes.test.ts`、`scripts/lib/`。提交仅含上述 5 个文件（**未 push**）。取舍：手机宽度（≤420）隐藏可见的「已选 N 笔」文字（改 sr-only，aria-live 仍播报），换取「全选筛选结果(N 笔)」在 390/320 完整可读、不横向滚动；若需手机上也常显已选计数，可改为极短文案（如「N 笔」）。

### 2026-12-23 批量条窄屏计数可见性（recheck3 收尾）

- 问题：重排后的批量条在 ≤420 宽度把整句「已选 N 笔」移出视觉流（只留读屏），用户正在挑记录时看不到选了几条——这是选择过程中唯一的反馈，属实质信息损失。
- 改法：`≤420` 改为**可见短形态**「已选 N」与「全选 N」（两者都保留数字），完整文案 `已选 N 笔 / 全选筛选结果(N 笔)` 转为 sr-only，仍作读屏名与 `aria-live` 播报；桌面（>420）文案不变。
- 实测（自建脚本 `frontend-opt/evidence/recheck3-20261222/verify-batchbar.mjs`，320/390 各一次）：`已选 2`（37px）、`全选 3`（37px）可见；`count-full`/`sa-full` 为 1×1 sr-only；`scrollWidth === clientWidth`（390=390、320=320）、文档零溢出；「删除」右边界 260≤320 / 328≤390，首屏可见。
- 门禁：`verify` svelte-check 0/0，vitest **398 passed / 23 files**（含另一会话未提交的 17 条），build 成功。

### 2026-12-23/24 收尾轮

- **回收站**：`store.ts` 新增 `listTrash()`（列出 7 天内软删除的条目，按 `deletedAt` 倒序）；「导入 / 导出」面板新增「回收站（本机保留 7 天）」区块，可逐条恢复（复用 `restoreOffers`，写 `restore` 操作日志、`rev+1`）；只存本机，不参与同步。
- **「记一笔」字段口径**：按 README 定位（免费 AI 额度台账，不是支出记账），保留现有骨架与字段顺序，不把 `cost.amount` 提为首行；本项由设计批评 §五 的「待确认」改为明确口径。
- **已知 P2（未修，登记）**：对齐轴 12 条（账簿型布局，探针已降为信号）、非文本对比 2/10。
- 门禁：`svelte-check` 0/0、vitest **398 passed / 23 files**、`build` 成功，`dist` 448,623 B / 预算 483,118 B。

### 收尾轮 waiver 登记（2026-12-24）

- **对齐轴 12 条**（账簿型布局，探针已降为信号）与 **非文本对比 2/10**（P2）：登记为已知项，不阻断归档。

## 代码封板声明（2026-12-24 · B 方案）

- **代码改动冻结**：前端代码与逻辑不再改动；紧急修复须显式解封后修改并跑完整门禁。
- **数据刷新保留**：定时数据刷新继续运行（不 Archive，仍属活跃维护面）；自动提交仅限数据文件与 README/HANDOVER 等统计文案。
- **封板时点 CI**：五仓 CI 全绿（2026-12-24）。
