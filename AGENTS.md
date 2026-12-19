# AGENTS.md

## 技术形态

- **Svelte 5 + Vite 6 + TypeScript**，纯前端 PWA；入口 `index.html` → `src/main.ts` → `src/App.svelte`。
- **组件**：`src/components/*.svelte`；**逻辑/纯函数**：`src/lib/*.ts`；**全局样式**：`src/app.css`。
- **字号缩放**：`app.css` 用 CSS 变量 `--fs`，偏好分 small / standard / large，存在 localStorage 的 `cyber-egg-prefs`。
- **数据**：业务记录在 IndexedDB（Dexie 4），可选同步到 GitHub secret Gist。
- **测试**：Vitest + fake-indexeddb，`tests/` 共 **342** 个用例（20 个测试文件）。

## 门禁

```bash
npm run check    # svelte-check --tsconfig ./tsconfig.json --fail-on-warnings
npm run test     # vitest run（342 通过）
npm run build    # vite build → dist/
npm run verify   # check + test + build（合并门禁）
```

## 坑

- **同步合并**：记录级 last-write-wins（`updatedAt`，相同再比 `clientId`）；写前 `no-store` 新鲜读、远端变化则重合并（≤2 次），`applyMerged` 在事务内比较基准。改同步逻辑务必保住这两条。
- **`.pwa-kit` 是 git submodule**：clone / CI 必须带 `--recursive`（`git submodule update --init --recursive`），否则缺 `.pwa-kit/bump.mjs` 导致 bump 失败。
- **版本 bump**：`npm run bump` → `node .pwa-kit/bump.mjs .`，按 `.pwabump.json` 规则同步改 `package.json` / `README.md` / `STATUS.md`。
- **本地数据别找错地方**：业务数据在 **IndexedDB**，只有 UI 偏好（字号）在 **localStorage**（key `cyber-egg-prefs`）。