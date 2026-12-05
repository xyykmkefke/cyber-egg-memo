import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { applyPrefs, loadPrefs } from './lib/prefs';

applyPrefs(loadPrefs());

const app = mount(App, { target: document.getElementById('app')! });
export default app;

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error) => {
      // 离线能力是增强项，注册失败不影响主流程；但静默吞掉会让离线/更新失效无从排查。
      console.warn('[sw] 注册失败，离线与更新提示不可用', error);
    });
  });
}
