const CHANNEL_NAME = 'cyber-egg-memo-tab';

let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) channel = new BroadcastChannel(CHANNEL_NAME);
  return channel;
}

/** 通知其他标签页：数据已变，请重新读取。 */
export function broadcastChange(): void {
  getChannel()?.postMessage('changed');
}

/** 订阅其他标签页的改动；返回取消订阅函数。 */
export function onExternalChange(callback: () => void): () => void {
  const bus = getChannel();
  if (!bus) return () => undefined;
  // 只响应约定的变更消息：同源任意消息不应触发全量重读数据库。
  const handler = (event: MessageEvent) => {
    if (event.data !== 'changed') return;
    callback();
  };
  bus.addEventListener('message', handler);
  return () => bus.removeEventListener('message', handler);
}
