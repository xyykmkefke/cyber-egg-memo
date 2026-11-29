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
      try {
        const source = readFileSync(file, 'utf8');
        if (!source.includes('__CACHE_VERSION__')) return;
        const pkg = JSON.parse(
          readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')
        ) as { version: string };
        const version = `${pkg.version}-${Date.now()}`;
        writeFileSync(file, source.replaceAll('__CACHE_VERSION__', version));
      } catch {
        // dist/sw.js 不存在时忽略，不影响构建结果
      }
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
