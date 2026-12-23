// 应用壳缓存。构建时由 Vite 插件把占位符替换成「版本号-时间戳」，激活阶段会清掉旧壳缓存。
const SHELL_CACHE = 'cyber-egg-shell-__CACHE_VERSION__';
const SHELL = ['./', './manifest.webmanifest', './icon.svg', './icons/icon-180.png'];

const offline = () => new Response('', { status: 504, statusText: 'Offline' });

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const results = await Promise.allSettled(
        SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })))
      );
      // 任一壳资源失败都不让新 SW 接管：否则 activate 会删掉唯一的旧缓存，
      // 之后离线导航直接落到 504，且浏览器不会再重试这次安装。
      if (results.some((result) => result.status === 'rejected')) {
        await caches.delete(SHELL_CACHE);
        throw new Error('shell precache failed');
      }
      // 不自动 skipWaiting：新版本停在 waiting，等页面点「刷新」再接管。
      // 记账表单正在输入时被换版，旧页面按旧 hash 请求的 chunk 已被 activate 清掉，会直接 404。
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (keys) => {
      // 删除旧壳前先确认新壳至少含入口页；不完整时保留上一版缓存作为离线回退。
      const current = await caches.open(SHELL_CACHE);
      if (!(await current.match('./', { ignoreSearch: true }))) return;
      await Promise.all(
        keys
          .filter((key) => key.startsWith('cyber-egg-') && key !== SHELL_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // 「检查更新」探测请求不进缓存
  if (url.searchParams.has('check')) return;

  // 页面：网络优先，1.5 秒没回来先展示缓存；成功后用无查询串的路径更新缓存
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              return caches
                .open(SHELL_CACHE)
                .then((cache) => cache.put(new Request(url.origin + url.pathname), copy))
                .catch(() => undefined)
                .then(() => response);
            }
            return cached || response;
          })
          .catch(() =>
            cached ||
            caches
              .match('./', { ignoreSearch: true })
              .then((root) => root || offline())
          );
        // 1.5 秒竞速可能让 respondWith 先结束；waitUntil 保活写入，避免 SW 被回收丢写。
        event.waitUntil(network.then(() => undefined).catch(() => undefined));

        if (!cached) return network;
        const timer = new Promise((resolve) => setTimeout(() => resolve(cached), 1500));
        return Promise.race([network, timer]);
      })
    );
    return;
  }

  // 静态资源：缓存优先，后台更新，下次请求用新版
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            return caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined)
              .then(() => response);
          }
          return cached || response;
        })
        .catch(() => cached || offline());
      event.waitUntil(network.then(() => undefined).catch(() => undefined));
      return cached || network;
    })
  );
});
