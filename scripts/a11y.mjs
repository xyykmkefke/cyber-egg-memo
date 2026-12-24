// 无障碍（a11y）扫描：服务 dist 静态资源 + 无头浏览器，
// 经 CDP 注入 axe-core 扫描 WCAG 2 A/AA。
// 用法：node scripts/a11y.mjs [--check] [--keep]
//   默认「报告模式」：仅打印 violations，即使有严重问题也不以非零退出。
//   --check           存在 serious / critical 级 violations 时以 1 退出（可选门禁）。
//   --keep            保留临时浏览器 profile，便于排查。
//
// 前置：需先 `npm run build` 生成 dist（本脚本只服务 dist，不触发构建）。
// axe-core 是纯前端库，读 node_modules/axe-core/axe.min.js 源码经 CDP
// Runtime.evaluate 注入页面（不走 <script> 标签，故不受页面 CSP 限制），
// 再跑 axe.run(document, wcag2a/aa)。
// cyber-egg-memo 是 Svelte SPA，无 hash 路由：首页与台账同屏，
// 设置通过右上角「工具」按钮打开抽屉。
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const CHECK = process.argv.includes('--check');
const KEEP = process.argv.includes('--keep');

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const AXE_PATH = path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
].filter(Boolean);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findBrowser() {
  const found = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('未找到 Edge/Chrome，可执行文件不存在（可用 CHROME_PATH 指定）');
  return found;
}

function pickFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// 服务 dist；SPA 回退：路径不存在时返回 index.html（前端路由/刷新可用）。
function startServer(root) {
  return http.createServer(async (req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = path.join(root, urlPath === '/' ? 'index.html' : urlPath);
    let rel = path.relative(root, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      res.writeHead(403); res.end('Forbidden'); return;
    }
    if (!existsSync(file)) file = path.join(root, 'index.html');
    try {
      const data = await readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
  });
}

async function getDebugPage(cdpPort, targetPort) {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json`);
      const pages = await res.json();
      const page = pages.find(
        (t) => t.type === 'page' && String(t.url).includes(`:${targetPort}`),
      );
      if (page && page.webSocketDebuggerUrl) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error('无法连接到浏览器调试端口');
}

function createCdp(ws) {
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.result?.exceptionDetails) {
      const detail = res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text;
      throw new Error('页面脚本异常：' + JSON.stringify(detail));
    }
    return res.result?.result?.value;
  };
  return { send, evaluate };
}

async function waitFor(cdp, expr, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.evaluate(expr)) return true;
    } catch {}
    await sleep(200);
  }
  return false;
}

const AXE_SRC = await readFile(AXE_PATH, 'utf8');

async function ensureAxe(cdp) {
  const t = await cdp.evaluate('typeof window.axe');
  if (t === 'object' || t === 'function') return;
  await cdp.evaluate(AXE_SRC);
  const t2 = await cdp.evaluate('typeof window.axe');
  if (t2 !== 'object' && t2 !== 'function') throw new Error('axe 注入失败（typeof window.axe=' + t2 + '）');
}

async function scan(cdp) {
  return cdp.evaluate(`(async () => {
    const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } });
    return r.violations.map((v) => ({
      id: v.id,
      impact: v.impact || 'unknown',
      help: v.help,
      helpUrl: v.helpUrl,
      count: v.nodes.length,
      targets: v.nodes.slice(0, 3).map((n) => Array.isArray(n.target) ? n.target.join(' ') : String(n.target)),
      sampleHtml: v.nodes[0] ? String(v.nodes[0].html).slice(0, 160) : '',
    }));
  })()`);
}

const IMPACT_ORDER = ['critical', 'serious', 'moderate', 'minor'];

function killBrowserTree(child, profileDir) {
  if (!child) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch {}
  void profileDir;
}

async function main() {
  if (!existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('dist/index.html 不存在，请先执行 `npm run build`');
  }
  if (!existsSync(AXE_PATH)) {
    throw new Error('未找到 axe-core，请先执行 `npm i -D axe-core`');
  }

  const browser = findBrowser();
  const profileDir = path.join(os.tmpdir(), 'cyber-a11y-profile-' + process.pid + '-' + Date.now());
  const server = startServer(DIST);
  const PORT = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  const CDP_PORT = await pickFreePort();
  console.log(`静态服务 dist：http://127.0.0.1:${PORT}/  | CDP 端口 ${CDP_PORT}`);

  const child = spawn(browser, [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-extensions',
    `http://127.0.0.1:${PORT}/`,
  ], { stdio: 'ignore' });

  let ws = null;
  try {
    const page = await getDebugPage(CDP_PORT, PORT);
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const cdp = createCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // SPA 就绪：Svelte 挂载后应用骨架出现。
    // 注意：`.ledger-head` 只在有记录（filtered.length > 0）时渲染，空库/新 profile 下永远不出现（R4-B 去空骨架），
    // 所以就绪判据不能依赖它，否则空库扫描会稳定超时。
    const readyOk = await waitFor(cdp, `(() => {
      const app = document.querySelector('.app');
      return !!app && !!document.querySelector('.app-header');
    })()`, 30000);
    if (!readyOk) throw new Error('等待 SPA 渲染超时（.app / .app-header 未出现）');
    await sleep(500);

    await ensureAxe(cdp);

    const views = [
      {
        name: '首页 / 台账（#/）',
        go: async () => {
          await waitFor(cdp, `!!document.querySelector('.app-header') && !!document.querySelector('.ledger')`);
          await sleep(400);
        },
      },
      {
        name: '设置抽屉（工具 → 设置）',
        go: async () => {
          const opened = await cdp.evaluate(`(() => {
            const btns = Array.from(document.querySelectorAll('.app-header button'));
            // 入口已收进「⋯」更多按钮（aria-label 以「更多操作」开头），不再有文字为「工具」的按钮
            const target = btns.find((b) => /更多操作/.test(b.getAttribute('aria-label') || b.title || ''))
              || btns.find((b) => b.textContent.trim() === '工具' || b.textContent.trim() === '⋯');
            if (!target) return false;
            target.click();
            return true;
          })()`);
          if (!opened) throw new Error('未找到「工具」入口按钮（更多操作 ⋯）');
          const ok = await waitFor(cdp,
            `!!document.querySelector('[role="dialog"][aria-label="工具抽屉"]')`);
          if (!ok) throw new Error('设置抽屉未打开');
          await sleep(600);
        },
      },
    ];

    const perView = [];
    for (const v of views) {
      await v.go();
      perView.push({ name: v.name, violations: await scan(cdp) });
    }

    const tally = { critical: 0, serious: 0, moderate: 0, minor: 0, unknown: 0 };
    for (const { name, violations } of perView) {
      console.log(`\n== ${name}：${violations.length} 类 violation`);
      const sorted = [...violations].sort(
        (a, b) => IMPACT_ORDER.indexOf(a.impact) - IMPACT_ORDER.indexOf(b.impact),
      );
      for (const v of sorted) {
        tally[v.impact] = (tally[v.impact] || 0) + 1;
        console.log(`  [${v.impact}] ${v.id} ×${v.count} —— ${v.help}`);
        for (const t of v.targets) console.log(`      选择器：${t}`);
        console.log(`      参考：${v.helpUrl}`);
      }
      if (!violations.length) console.log('  （无）');
    }

    const total = perView.reduce((n, v) => n + v.violations.length, 0);
    console.log(
      `\n汇总：${total} 类 violation —— critical ${tally.critical} / serious ${tally.serious} / `
      + `moderate ${tally.moderate} / minor ${tally.minor}`,
    );

    const blocking = tally.critical + tally.serious;
    if (CHECK && blocking > 0) {
      console.error(`\nFAIL：存在 ${blocking} 类 critical/serious violation（--check 门禁不通过）`);
      process.exitCode = 1;
    } else {
      const msg = CHECK ? '\nPASS：无 critical/serious violation'
        : '\n（报告模式：未启用 --check，仅报告）';
      console.log(msg);
    }
  } finally {
    try { ws?.close(); } catch {}
    killBrowserTree(child, profileDir);
    await new Promise((resolve) => server.close(resolve));
    if (!KEEP) {
      await sleep(600);
      try { await rm(profileDir, { recursive: true, force: true }); }
      catch (err) {
        console.log(`提示：profile 清理失败（可忽略）: ${err && err.code ? err.code : err}`);
      }
    }
  }
  process.exit(process.exitCode || 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});