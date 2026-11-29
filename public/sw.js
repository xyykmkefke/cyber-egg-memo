// 应用壳缓存。构建时由 Vite 插件把占位符替换成「版本号-时间戳」，激活阶段会清掉旧壳缓存。
const SHELL_CACHE = 'cyber-egg-shell-__CACHE_VERSION__';
const SHELL = ['./', './manifest.webmanifest', './icon.svg', './icons/icon-180.png'];

const offline = () => new Response('', { status: 504, statusText: 'Offline' });

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        // 逐项写入：任一文件失败不应让整次更新失败
        Promise.all(
          SHELL.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('cyber-egg-') && key !== SHELL_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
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
              caches
                .open(SHELL_CACHE)
                .then((cache) => cache.put(new Request(url.origin + url.pathname), copy))
                .catch(() => undefined);
              return response;
            }
            return cached || response;
          })
          .catch(() =>
            cached ||
            caches
              .match('./', { ignoreSearch: true })
              .then((root) => root || offline())
          );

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
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
            return response;
          }
          return cached || response;
        })
        .catch(() => cached || offline());
      return cached || network;
    })
  );
});
