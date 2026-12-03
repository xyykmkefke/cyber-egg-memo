import { readFileSync, writeFileSync } from 'node:fs';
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
      writeFileSync(file, stamped);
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
