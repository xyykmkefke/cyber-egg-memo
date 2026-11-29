import { writable } from 'svelte/store';

export const appError = writable('');

export function errorText(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
      return '本地存储已满，改动可能没有保存。请先导出 JSON 备份，再清理浏览器空间。';
    }
    if (error.name === 'SecurityError') {
      return '浏览器禁止了本地存储（可能处于隐私模式）。改动无法保存。';
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return message || '发生未知错误，改动可能没有保存。';
}

export function reportError(error: unknown): void {
  appError.set(errorText(error));
}

export function clearError(): void {
  appError.set('');
}
