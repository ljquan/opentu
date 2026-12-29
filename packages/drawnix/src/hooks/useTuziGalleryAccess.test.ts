import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTuziGalleryAccess } from './useTuziGalleryAccess';

const session = vi.hoisted(() => ({ user: '1', categories: vi.fn() }));
vi.mock('../services/tuzi-embedded-config', () => ({ tuziEmbeddedConfig: { enabled: true } }));
vi.mock('../services/tuzi-postmessage-bridge', () => ({ TUZI_BRIDGE_EVENT: 'bridge-change' }));
vi.mock('../services/tuzi-token-auth', () => ({
  getTuziSystemUserId: () => session.user,
  hasTuziSystemToken: () => Boolean(session.user),
}));
vi.mock('../services/tuzi-session-api', () => ({
  TuziSessionApiClient: class {
    user = session.user;
    isCurrentGalleryAccount = () => this.user === session.user;
    getGalleryCategories = session.categories;
  },
}));

const categories = [{ slug: 'art', name: '视觉艺术' }];
const refresh = async () => {
  await act(async () => { window.dispatchEvent(new Event('focus')); });
};

describe('useTuziGalleryAccess', () => {
  beforeEach(() => {
    session.user = '1';
    session.categories.mockReset().mockResolvedValue(categories);
  });
  afterEach(cleanup);

  it('reloads categories after signing back in with the same account', async () => {
    const { result } = renderHook(() => useTuziGalleryAccess(true));
    await waitFor(() => expect(result.current?.categories).toEqual(categories));
    session.user = '';
    await refresh();
    expect(result.current).toBeNull();
    session.user = '1';
    await refresh();
    await waitFor(() => expect(result.current?.categories).toEqual(categories));
    expect(session.categories).toHaveBeenCalledTimes(2);
  });

  it('discards queued refreshes when the queue closes', async () => {
    let finish!: (value: typeof categories) => void;
    session.categories.mockReturnValueOnce(new Promise<typeof categories>((resolve) => { finish = resolve; }));
    const { result, rerender } = renderHook((expanded) => useTuziGalleryAccess(expanded), {
      initialProps: true,
    });
    await waitFor(() => expect(session.categories).toHaveBeenCalledTimes(1));
    session.user = '2';
    await refresh();
    rerender(false);
    await act(async () => finish(categories));
    expect(session.categories).toHaveBeenCalledTimes(1);
    expect(result.current).toBeNull();
  });

  it('recovers on focus when the gallery becomes ready without reopening the queue', async () => {
    session.categories.mockResolvedValueOnce([]);
    const { result } = renderHook(() => useTuziGalleryAccess(true));
    await waitFor(() => expect(session.categories).toHaveBeenCalledTimes(1));
    expect(result.current).toBeNull();
    await refresh();
    await waitFor(() => expect(result.current?.categories).toEqual(categories));
    await refresh();
    expect(session.categories).toHaveBeenCalledTimes(2);
  });

  it('queues an account refresh while the previous request is still pending', async () => {
    let finish!: (value: typeof categories) => void;
    session.categories.mockReturnValueOnce(new Promise<typeof categories>((resolve) => { finish = resolve; }));
    const { result } = renderHook(() => useTuziGalleryAccess(true));
    await waitFor(() => expect(session.categories).toHaveBeenCalledTimes(1));
    await refresh();
    expect(session.categories).toHaveBeenCalledTimes(1);
    session.user = '2';
    await refresh();
    await act(async () => finish(categories));
    await waitFor(() => expect(result.current?.categories).toEqual(categories));
    expect(session.categories).toHaveBeenCalledTimes(2);
  });
});
