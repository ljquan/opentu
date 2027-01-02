import { StrictMode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_INPUT_PREFILL_EVENT, AI_INPUT_REROLL_EVENT } from '../services/ai-input-ui-events';
import { useTuziGalleryImport } from './useTuziGalleryImport';

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  getGalleryCase: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('../services/tuzi-postmessage-bridge', () => ({ requestTuziParentContext: mocks.context }));
vi.mock('tdesign-react', () => ({ MessagePlugin: { warning: mocks.warning } }));
vi.mock('../services/tuzi-session-api', () => ({
  TuziSessionApiClient: class { getGalleryCase = mocks.getGalleryCase; },
}));
vi.mock('../services/tuzi-token-auth', () => ({
  getTuziSystemToken: () => 'system-token',
  getTuziSystemUserId: () => '40832',
}));

const setUrl = (value: string) => window.history.replaceState({}, '', value);

describe('useTuziGalleryImport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    mocks.context.mockReset();
    vi.restoreAllMocks();
    setUrl('/');
    mocks.getGalleryCase.mockReset();
    mocks.warning.mockReset();
  });

  it('waits for embedded account resolution before reading a case', async () => {
    setUrl('/?tuzi_gallery_case=73');
    vi.stubGlobal('parent', {});
    let ready!: () => void;
    mocks.context.mockReturnValue(new Promise<void>((resolve) => { ready = resolve; }));
    mocks.getGalleryCase.mockResolvedValue({ prompt: 'ready' });
    renderHook(() => useTuziGalleryImport('board-1'));
    await waitFor(() => expect(mocks.context).toHaveBeenCalled());
    expect(mocks.getGalleryCase).not.toHaveBeenCalled();
    await act(async () => ready());
    await waitFor(() => expect(mocks.getGalleryCase).toHaveBeenCalledWith(73));
  });

  it('prefills only a published case and cleans the parameter without auto-generation', async () => {
    setUrl('/?keep=1&tuzi_gallery_case=73#canvas');
    mocks.getGalleryCase.mockResolvedValue({ generationType: 'image', model: 'model', prompt: 'Imported prompt' });
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    const { rerender } = renderHook((board: string | null) => useTuziGalleryImport(board), {
      initialProps: null as string | null, wrapper: StrictMode,
    });
    expect(mocks.getGalleryCase).not.toHaveBeenCalled();
    rerender('board-1');
    await waitFor(() => expect(window.location.search).not.toContain('tuzi_gallery_case'));
    const events = dispatch.mock.calls.map(([event]) => event).filter((event) => event.type === AI_INPUT_PREFILL_EVENT);
    expect(dispatch.mock.calls.some(([event]) => event.type === AI_INPUT_REROLL_EVENT)).toBe(false);
    expect(mocks.getGalleryCase).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    expect((events[0] as CustomEvent).detail).toMatchObject({ prompt: 'Imported prompt', intent: 'restore', source: 'tuzi-gallery', boardId: 'board-1' });
    expect(window.location.href).toContain('keep=1');
    expect(window.location.href).toContain('#canvas');
    expect(window.location.search).not.toContain('tuzi_gallery_case');
  });

  it('discards a late response after the board changes', async () => {
    setUrl('/?tuzi_gallery_case=73');
    let resolve!: (value: unknown) => void;
    mocks.getGalleryCase.mockReturnValue(new Promise((done) => { resolve = done; }));
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    const { rerender } = renderHook((board: string) => useTuziGalleryImport(board), { initialProps: 'first' });
    await waitFor(() => expect(mocks.getGalleryCase).toHaveBeenCalled());
    rerender('second');
    await act(async () => resolve({ prompt: 'stale' }));
    expect(dispatch.mock.calls.some(([event]) => event.type === AI_INPUT_PREFILL_EVENT)).toBe(false);
    expect(mocks.getGalleryCase).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('');
  });

  it.each(['0', '01', '73&tuzi_gallery_case=74'])('removes malformed gallery query %s without requesting it', async (id) => {
    setUrl(`/?tuzi_gallery_case=${id}`);
    renderHook(() => useTuziGalleryImport('board-1'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(mocks.getGalleryCase).not.toHaveBeenCalled();
    expect(window.location.search).not.toContain('tuzi_gallery_case');
  });

  it('keeps the case query after a transient network failure for refresh retry', async () => {
    setUrl('/?tuzi_gallery_case=73');
    mocks.getGalleryCase.mockRejectedValue(new Error('offline'));
    renderHook(() => useTuziGalleryImport('board-1'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(window.location.search).toContain('tuzi_gallery_case=73');
    expect(mocks.warning).toHaveBeenCalled();
  });
});
