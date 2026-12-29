// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

const broadcasts = new Map<string, (message: unknown) => void>();
vi.mock('postmessage-duplex', () => ({
  ServiceWorkerChannel: {
    createFromPage: async () => ({
      isReady: true,
      onBroadcast: (name: string, handler: (message: unknown) => void) => {
        broadcasts.set(name, handler);
      },
      destroy: () => broadcasts.clear(),
    }),
  },
}));

it('registers cache events without polling and handles a late SW connection', async () => {
  vi.useFakeTimers();
  try {
    const { swChannelClient } = await import('./sw-channel/client');
    const { unifiedCacheService } = await import('./unified-cache-service');
    expect(swChannelClient.isInitialized()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(vi.getTimerCount()).toBe(0);

    vi.stubGlobal('navigator', { serviceWorker: { controller: {} } });
    const changed = vi.fn();
    const unsubscribe = unifiedCacheService.subscribe(changed);
    try {
      swChannelClient.setEventHandlers({ onSWActivated: vi.fn() });
      expect(await swChannelClient.initialize()).toBe(true);
      broadcasts.get('cache:deleted')?.({ data: { url: '/test.png' } });
      expect(changed).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      swChannelClient.destroy();
    }
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
