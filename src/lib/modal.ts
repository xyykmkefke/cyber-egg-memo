const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 给弹窗加焦点陷阱与 Esc 关闭：
 * - Tab / Shift+Tab 在弹窗内循环
 * - Esc 派发 `escape` 事件，由组件绑定 on:escape 关闭
 * - 关闭后把焦点还给打开前的元素
 */
export function focusTrap(
  node: HTMLElement,
  options: { onEscape?: () => void } = {}
) {
  const previous = document.activeElement as HTMLElement | null;

  const focusable = (): HTMLElement[] =>
    Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (element) => element.offsetParent !== null
    );

  const timer = setTimeout(() => {
    // data-autofocus 也可以落在 trap 节点自己身上（记账抽屉：初始焦点落对话框，
    // 读屏念「记账 对话框」，触屏也不会一进来就弹软键盘）。
    const preferred = node.hasAttribute('data-autofocus')
      ? node
      : node.querySelector<HTMLElement>('[data-autofocus]');
    const items = focusable();
    (preferred ?? items[0] ?? node).focus();
  }, 0);

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      options.onEscape?.();
      return;
    }
    if (event.key !== 'Tab') return;

    const items = focusable();
    if (items.length === 0) {
      event.preventDefault();
      node.focus();
      return;
    }

    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;

    if (!node.contains(active)) {
      event.preventDefault();
      first.focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  node.addEventListener('keydown', onKeydown);

  return {
    destroy() {
      clearTimeout(timer);
      node.removeEventListener('keydown', onKeydown);
      // 触发的节点可能已经不在文档里（例如凭证里删掉了那一行），此时不把焦点丢给 body。
      if (previous && previous !== document.body && document.contains(previous)) previous.focus?.();
    }
  };
}
