import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { applyPrefs, loadPrefs } from './lib/prefs';

applyPrefs(loadPrefs());

const app = mount(App, { target: document.getElementById('app')! });
export default app;

// 仅生产构建注册：dev 下注册会命中上一次的预缓存，HMR 拿到旧 chunk 且改动不生效。
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
      .then((registration) => {
        // SW 不自动 skipWaiting，新版本停在 waiting：在这里探到并通知界面出「新版本已就绪」。
        const announce = (): void => {
          if (navigator.serviceWorker.controller) window.dispatchEvent(new Event('pwa:update-ready'));
        };
        if (registration.waiting && navigator.serviceWorker.controller) announce();
        registration.addEventListener('updatefound', () => {
          const next = registration.installing;
          if (!next) return;
          next.addEventListener('statechange', () => {
            if (next.state === 'installed' && navigator.serviceWorker.controller) announce();
          });
        });
        // 长驻标签页：回到前台且联网时查一次更新，否则可能整周都停在旧版本。
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState !== 'visible' || navigator.onLine === false) return;
          registration.update().catch(() => undefined);
        });
      })
      .catch((error) => {
        // 离线能力是增强项，注册失败不影响主流程；但静默吞掉会让离线/更新失效无从排查。
        console.warn('[sw] 注册失败，离线与更新提示不可用', error);
      });
  });
}
