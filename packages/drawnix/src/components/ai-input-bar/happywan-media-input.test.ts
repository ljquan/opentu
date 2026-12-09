import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getHappyWanAudioMime,
  readHappyWanAudioDuration,
} from './happywan-media-input';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('HappyWan local audio metadata', () => {
  it.each([
    ['clip.wav', '', 'audio/wav'],
    ['clip.MP3', 'application/octet-stream', 'audio/mpeg'],
    ['clip', 'audio/x-wav', 'audio/wav'],
    ['clip', 'audio/mp3', 'audio/mpeg'],
    ['clip.ogg', 'audio/ogg', undefined],
    ['clip.wav', 'video/mp4', undefined],
  ])('normalizes %s with MIME %s', (name, type, expected) => {
    expect(getHappyWanAudioMime({ name, type })).toBe(expected);
  });
  it('rejects oversized audio before allocating an object URL', async () => {
    const create = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: create });
    await expect(
      readHappyWanAudioDuration({ size: 15 * 1024 * 1024 + 1 } as Blob)
    ).rejects.toThrow('15 MiB');
    expect(create).not.toHaveBeenCalled();
  });
  it.each([2, 45, 1.9, 45.1, Infinity, NaN, 'error', 'timeout'])(
    'checks duration or failure %s and releases resources',
    async (duration) => {
      vi.useFakeTimers();
      const element = {
        duration,
        onloadedmetadata: null as null | (() => void),
        onerror: null as null | (() => void),
        removeAttribute: vi.fn(),
        load: vi.fn(),
        src: '',
        preload: '',
      };
      vi.spyOn(document, 'createElement').mockReturnValue(
        element as unknown as HTMLAudioElement
      );
      const revoke = vi.fn();
      vi.stubGlobal('URL', {
        createObjectURL: vi.fn(() => 'blob:audio'),
        revokeObjectURL: revoke,
      });
      const pending = readHappyWanAudioDuration(new Blob(['audio']));
      const checked =
        typeof duration === 'number' && duration >= 2 && duration <= 45
          ? expect(pending).resolves.toBe(duration)
          : expect(pending).rejects.toThrow();
      if (duration === 'timeout') await vi.advanceTimersByTimeAsync(10000);
      else if (duration === 'error') element.onerror?.();
      else element.onloadedmetadata?.();
      await checked;
      expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:audio');
      expect(element.removeAttribute).toHaveBeenCalledWith('src');
      expect(element.onloadedmetadata).toBeNull();
      expect(element.onerror).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    }
  );
});
