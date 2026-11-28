# cyber-egg-memo

## 用途

个人用的「免费 AI 额度台账」：手动记录搜到的免费额度、代金券、学生权益、限时免费模型，按领取状态、持有状态、接入方式、时限等结构化字段筛选。不做聚合、不做提醒、不做代领。

- 显示名：赛博鸡蛋备忘录
- 形态：PWA（iOS 添加到主屏幕 / Windows 安装应用）
- 数据：本地优先 IndexedDB；远程副本为 GitHub 私有仓（M2 接入）

## 状态

进行中（v0.5.0，M0–M3 与统计建议完成）。详见 [STATUS.md](./STATUS.md)。

## 依赖与运行环境

- Node.js ≥ 20（当前开发环境 v24）
- npm ≥ 10
- 前端：Vite 6 + Svelte 5 + TypeScript
- 本地库：Dexie 4（IndexedDB）
- 测试：Vitest

## 运行方式

```bash
npm install
npm run dev        # 开发预览
npm run test       # 单元测试
npm run check      # svelte-check 类型检查
npm run build      # 产物输出到 dist/
npm run verify     # check + test + build
```

## 参考来源

本项目基于同主题 `参考/` 下的以下素材（永不提交 GitHub）：

- `../参考/最优方案-赛博鸡蛋备忘录.md`：数据模型 v2.2、筛选语义、持久性与同步设计。
- `../参考/赛博鸡蛋-含义与同类项目调研.md`：定位、同类项目与可学习项目。
- `../参考/相似项目调研-个人AI备忘录.md`：早期调研（方向已被上文修正）。

借鉴要点：Memos 的低成本记录、Wallos 的到期字段、Actual Budget 的本地优先思路；只借鉴交互与架构，不复制代码。

## 日期

- 创建：2026-11-29
- 最后更新：2026-11-29
