import { Blob as NativeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskStatus, TaskType, type Task } from '../types/task.types';
import { galleryResultUrls, readGalleryWork } from './tuzi-gallery-media';

vi.mock('./unified-cache-service', () => ({
  unifiedCacheService: { getCachedBlob: vi.fn().mockResolvedValue(null) },
}));

const task = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1', type: TaskType.IMAGE, status: TaskStatus.COMPLETED,
  params: { model: 'model', prompt: 'prompt' }, result: { url: 'first', urls: ['first', 'second'] },
  createdAt: 1, updatedAt: 1, ...overrides,
});

function png() {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...new Array(32).fill(0),
  ]);
}

describe('Tuzi gallery media', () => {
  beforeEach(() => { vi.stubGlobal('Blob', NativeBlob); });
  afterEach(() => vi.unstubAllGlobals());

  it('offers every completed public output and rejects internal, incomplete, and lyric tasks', () => {
    expect(galleryResultUrls(task())).toEqual(['first', 'second']);
    expect(galleryResultUrls(task({ params: { model: 'model', prompt: 'prompt', resultVisibility: 'internal' } }))).toEqual([]);
    expect(galleryResultUrls(task({ status: TaskStatus.PROCESSING }))).toEqual([]);
    expect(galleryResultUrls(task({ type: TaskType.AUDIO, result: { lyrics: 'text' } as Task['result'] }))).toEqual([]);
  });

  it('sniffs and converts local content to an MP4 file', async () => {
    const bytes = new Uint8Array(32);
    bytes.set([0, 0, 0, 24]);
    bytes.set([0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 4);
    bytes.set([0x6d, 0x70, 0x34, 0x32], 16);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes)));
    const file = await readGalleryWork(TaskType.VIDEO, 'blob:local-media', new AbortController().signal);
    expect(file.type).toBe('video/mp4');
    expect(file.name).toBe('work.mp4');
  });

  it.each([
    [TaskType.IMAGE, png(), 'image/png'],
    [TaskType.AUDIO, new Uint8Array([73, 68, 51, ...new Array(32).fill(0)]), 'audio/mpeg'],
  ] as const)('recognizes %s data from its bytes', async (kind, bytes, mime) => {
    const fetcher = vi.fn(async () => new Response(bytes));
    vi.stubGlobal('fetch', fetcher);
    const file = await readGalleryWork(kind, 'https://example.com/result', new AbortController().signal);
    expect(file.type).toBe(mime);
    expect(fetcher).toHaveBeenCalledWith('https://example.com/result', expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  });

  it('rejects mismatched and unsupported bytes instead of guessing a file type', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png())));
    await expect(readGalleryWork(TaskType.VIDEO, 'blob:local-image', new AbortController().signal))
      .rejects.toThrow('不支持此作品格式');
  });

  it('rejects unsupported local URLs rather than fetching arbitrary hosts', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(readGalleryWork(TaskType.VIDEO, 'http://127.0.0.1/private', new AbortController().signal))
      .rejects.toThrow('无法读取作品');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects URL credentials and private hosts before fetching media', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(readGalleryWork(TaskType.VIDEO, 'http://user:pass@example.com/work.mp4', new AbortController().signal))
      .rejects.toThrow('无法读取作品');
    await expect(readGalleryWork(TaskType.VIDEO, 'http://192.168.1.20/work.mp4', new AbortController().signal))
      .rejects.toThrow('无法读取作品');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('allows public HTTP media while refusing embedded URL credentials', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png())));
    await expect(readGalleryWork(TaskType.IMAGE, 'http://example.com/work.png', new AbortController().signal))
      .resolves.toMatchObject({ type: 'image/png' });
  });

  it('enforces image size and aborts an in-flight read', async () => {
    const tooLarge = new Uint8Array(16 * 1024 * 1024 + 1);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(tooLarge)));
    await expect(readGalleryWork(TaskType.IMAGE, 'blob:large', new AbortController().signal))
      .rejects.toThrow('16 MiB');
    const controller = new AbortController();
    controller.abort();
    await expect(readGalleryWork(TaskType.IMAGE, 'blob:large', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
