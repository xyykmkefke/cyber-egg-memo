import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import type { Plugin } from 'vite';

/** 构建后把 Service Worker 的缓存版本占位符替换成版本号 + 时间戳。 */
function stampServiceWorker(): Plugin {
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    closeBundle() {
      const file = resolve(process.cwd(), 'dist/sw.js');
      // 不吞错：占位符没替换时 sw.js 字节跨版本不变，浏览器不会重装、旧缓存永不轮换。
      const source = readFileSync(file, 'utf8');
      if (!source.includes('__CACHE_VERSION__')) {
        this.error('dist/sw.js 缺少 __CACHE_VERSION__ 占位符，拒绝发布未版本化的 Service Worker');
        return;
      }
      const pkg = JSON.parse(
        readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')
      ) as { version: string };
      const version = `${pkg.version}-${Date.now()}`;
      const stamped = source.replaceAll('__CACHE_VERSION__', version);
      if (stamped.includes('__CACHE_VERSION__')) {
        this.error('Service Worker 占位符未完全替换');
        return;
      }
      // 把构建产物（hashed JS/CSS）注入 SHELL：否则更新后离线首载只有 HTML，
      // 引用的 assets 未预缓存会走 offline() 返回 504。
      const shellMatch = stamped.match(/^const SHELL = \[(.*?)\];$/m);
      if (!shellMatch) {
        this.error('dist/sw.js 找不到 SHELL 列表');
        return;
      }
      const assets = readdirSync(resolve(process.cwd(), 'dist/assets'))
        .filter((name) => /\.(js|css)$/.test(name))
        .sort()
        .map((name) => `./assets/${name}`);
      if (assets.length === 0) {
        this.error('dist/assets 没有可注入的 JS/CSS');
        return;
      }
      const extra = assets.map((path) => `'${path}'`).join(', ');
      const withAssets = stamped.replace(
        shellMatch[0],
        `const SHELL = [${shellMatch[1]}, ${extra}];`
      );
      const missing = assets.filter((path) => !withAssets.includes(`'${path}'`));
      if (missing.length > 0) {
        this.error(`SHELL 未包含构建产物: ${missing.join(', ')}`);
        return;
      }
      writeFileSync(file, withAssets);
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [svelte(), stampServiceWorker()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
});
