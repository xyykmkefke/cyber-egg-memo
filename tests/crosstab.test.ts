import { describe, expect, it } from 'vitest';
import { onExternalChange } from '../src/lib/crosstab';

describe('跨标签页消息', () => {
  it('只响应约定的 changed 消息', async () => {
    let calls = 0;
    const off = onExternalChange(() => {
      calls += 1;
    });
    const bus = new BroadcastChannel('cyber-egg-memo-tab');

    try {
      bus.postMessage({ type: 'other' });
      bus.postMessage('changed');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(calls).toBe(1);
    } finally {
      off();
      bus.close();
    }
  });
});