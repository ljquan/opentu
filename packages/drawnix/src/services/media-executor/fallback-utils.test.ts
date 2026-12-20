import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IMAGE_CACHE_TIMEOUT_MS,
  IMAGE_DOWNLOAD_TIMEOUT_MS,
} from '../../utils/image-operation-timeout';

const cacheMediaFromBlob = vi.fn();
const cacheLocalMediaByContent = vi.fn();
const getCachedBlob = vi.fn();
const getImageForAI = vi.fn();
const getCachedImageBlobWithThumbnailFallback = vi.fn();
const cachedUrls = new Set<string>();
const isCached = vi.fn(async (url: string) => cachedUrls.has(url));
const calculateBlobChecksum = vi.fn(async () => 'a'.repeat(64));
const fidelityMocks = vi.hoisted(() => ({
  readKeepOriginalImageEnabled: vi.fn(() => false),
  compressImageBlob: vi.fn(),
}));
const providerSend = vi.fn();
const blobLike = expect.objectContaining({
  size: expect.any(Number),
  type: expect.any(String),
});
const PNG_SIGNATURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const JPEG_SIGNATURE = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const WEBP_SIGNATURE = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const MP4_SIGNATURE = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
]);

function mediaBlob(signature: Uint8Array, type: string): Blob {
  return new Blob([signature], { type });
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function mediaResponse(
  signature: Uint8Array,
  type: string,
  init: ResponseInit = {}
): Response {
  return new Response(signature, {
    ...init,
    headers: { 'Content-Type': type, ...init.headers },
  });
}

vi.mock('@aitu/utils', async () => {
  const actual = await vi.importActual<typeof import('@aitu/utils')>(
    '@aitu/utils'
  );
  return {
    ...actual,
    calculateBlobChecksum,
    compressImageBlob: fidelityMocks.compressImageBlob,
  };
});

vi.mock('../reference-image-settings', () => ({
  readKeepOriginalImageEnabled: fidelityMocks.readKeepOriginalImageEnabled,
}));

vi.mock('../unified-cache-service', () => ({
  unifiedCacheService: {
    cacheMediaFromBlob,
    cacheLocalMediaByContent,
    getCachedBlob,
    getImageForAI,
    getCachedImageBlobWithThumbnailFallback,
    isCached,
  },
}));

vi.mock('../provider-routing/provider-transport', () => ({
  providerTransport: { send: providerSend },
}));

describe('materializeReferenceImagesSequentially', () => {
  beforeEach(() => {
    getImageForAI.mockReset();
    fidelityMocks.readKeepOriginalImageEnabled.mockReturnValue(false);
  });

  it('materializes local references one at a time while preserving order and remote URLs', async () => {
    let activeReads = 0;
    let maxActiveReads = 0;
    const first = '/__aitu_cache__/image/first.png';
    const remote = 'https://cdn.example.com/reference.png';
    const second = '/asset-library/second.png';

    getImageForAI.mockImplementation(async (url: string) => {
      activeReads += 1;
      maxActiveReads = Math.max(maxActiveReads, activeReads);
      await Promise.resolve();
      activeReads -= 1;
      return {
        type: 'base64',
        value: `data:image/png;base64,${
          url === first ? 'RklSU1Q=' : 'U0VDT05E'
        }`,
      };
    });

    const { materializeReferenceImagesSequentially } = await import(
      './fallback-utils'
    );
    const result = await materializeReferenceImagesSequentially(
      [first, remote, second],
      { preserveUrl: (url) => /^https?:\/\//i.test(url) }
    );

    expect(maxActiveReads).toBe(1);
    expect(getImageForAI).toHaveBeenCalledTimes(2);
    expect(getImageForAI).toHaveBeenNthCalledWith(1, first, { keepOriginal: false });
    expect(getImageForAI).toHaveBeenNthCalledWith(2, second, { keepOriginal: false });
    expect(result).toEqual([
      'data:image/png;base64,RklSU1Q=',
      remote,
      'data:image/png;base64,U0VDT05E',
    ]);
  });

  it('stops before reading the next reference after abort', async () => {
    const controller = new AbortController();
    getImageForAI.mockImplementationOnce(async () => {
      controller.abort();
      return { type: 'base64', value: 'data:image/png;base64,RklSU1Q=' };
    });

    const { materializeReferenceImagesSequentially } = await import(
      './fallback-utils'
    );
    await expect(
      materializeReferenceImagesSequentially(['first', 'second'], {
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(getImageForAI).toHaveBeenCalledOnce();
  });

  it('captures fidelity for the whole request even if it changes during cache reads', async () => {
    fidelityMocks.readKeepOriginalImageEnabled.mockReturnValue(true);
    getImageForAI.mockImplementation(async () => {
      fidelityMocks.readKeepOriginalImageEnabled.mockReturnValue(false);
      return { type: 'base64', value: 'data:image/png;base64,RklSU1Q=' };
    });
    const { materializeReferenceImagesSequentially } = await import('./fallback-utils');

    await materializeReferenceImagesSequentially(['first', 'second']);

    expect(getImageForAI).toHaveBeenNthCalledWith(1, 'first', { keepOriginal: true });
    expect(getImageForAI).toHaveBeenNthCalledWith(2, 'second', { keepOriginal: true });
  });
});

describe('reference image transport fidelity', () => {
  beforeEach(() => {
    fidelityMocks.compressImageBlob.mockReset();
    fidelityMocks.readKeepOriginalImageEnabled.mockReturnValue(false);
  });

  it('returns a large data URL byte-for-byte without fetching when enabled', async () => {
    const value = `data:image/png;base64,${'YWJj'.repeat(400_000)}`;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const { ensureBase64ForAI } = await import('./fallback-utils');
      expect(await ensureBase64ForAI({ type: 'base64', value }, undefined, true)).toBe(value);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(fidelityMocks.compressImageBlob).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('preserves a fetched original PNG and MIME while default mode compresses it', async () => {
    const content = 'texture'.repeat(160_000);
    const original = new Blob([content], { type: 'image/png' });
    const compressed = new Blob(['compressed'], { type: 'image/jpeg' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      blob: async () => original,
    } as Response);
    fidelityMocks.compressImageBlob.mockResolvedValue(compressed);
    try {
      const { ensureBase64ForAI } = await import('./fallback-utils');
      const image = { type: 'url', value: 'https://example.com/fabric.png' };
      const preserved = await ensureBase64ForAI(image, undefined, true);
      expect(preserved).toBe(`data:image/png;base64,${btoa(content)}`);
      expect(fidelityMocks.compressImageBlob).not.toHaveBeenCalled();

      expect(await ensureBase64ForAI(image)).toBe('data:image/jpeg;base64,Y29tcHJlc3NlZA==');
      expect(fidelityMocks.compressImageBlob).toHaveBeenCalledWith(original, 1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('retains fetch failure behavior in original mode', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 404 } as Response);
    try {
      const { ensureBase64ForAI } = await import('./fallback-utils');
      await expect(ensureBase64ForAI({ type: 'url', value: 'https://example.com/missing.png' }, undefined, true)).rejects.toThrow('404');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('pollVideoStatus', () => {
  it('keeps querying the same Kling 4.5 draft after ten minutes', async () => {
    const { pollVideoStatus } = await import('./fallback-utils');
    vi.useFakeTimers();
    try {
      let polls = 0;
      providerSend.mockImplementation(async () => Response.json(++polls <= 120
        ? { status: 'in_progress', progress: 91 }
        : { id: 'draft', status: 'completed', seconds: '4', video_url: '/media/draft.mp4' }));
      const result = pollVideoStatus('draft', {
        apiKey: 'test', baseUrl: 'https://video.example.test', model: 'kling-4.5-preview',
      }, vi.fn());
      await vi.advanceTimersByTimeAsync(600000);
      await expect(result).resolves.toMatchObject({ url: 'https://video.example.test/media/draft.mp4', duration: 4 });
      expect(providerSend).toHaveBeenCalledTimes(121);
      for (const [, request] of providerSend.mock.calls)
        expect(request).toMatchObject({ method: 'GET', path: '/videos/draft', baseUrlStrategy: 'ensure-v1' });
    } finally {
      vi.useRealTimers();
    }
  });
  it.each(['happywan', 'happywan-prime'])('recovers %s MOV and tail metadata without another submission', async model => {
    providerSend.mockResolvedValue(Response.json({ status: 'completed', video_url: 'https://media.example.test/result.mov', duration: 7.5, metadata: { last_frame_url: '/tail.png' } }));
    const { pollVideoStatus } = await import('./fallback-utils');
    await expect(pollVideoStatus('existing', { apiKey: 'test', baseUrl: 'https://video.example.test/v1', model }, vi.fn())).resolves.toEqual({ url: 'https://media.example.test/result.mov', format: 'mov', duration: 7.5, lastFrameUrl: 'https://video.example.test/tail.png' });
    expect(providerSend).toHaveBeenCalledOnce();
    expect(providerSend.mock.calls[0][1]).toMatchObject({ method: 'GET', path: '/videos/existing' });
  });

  beforeEach(() => {
    providerSend.mockReset();
  });

  it.each([undefined, 'site-original'])(
    'keeps only an explicit original submission ID on polling failure: %s',
    async (originalRequestId) => {
      providerSend.mockResolvedValue(
        new Response(JSON.stringify({
          status: 'failed',
          original_request_id: originalRequestId,
          request_id: 'poll-body-id',
          error: { code: 'task_failed', message: 'Rejected (request id: upstream-id)' },
        }), { headers: { 'x-oneapi-request-id': 'poll-header-id' } })
      );
      const { pollVideoStatus } = await import('./fallback-utils');
      const error = await pollVideoStatus('remote-video', {
        apiKey: 'test-key', baseUrl: 'https://example.com',
      }, vi.fn()).catch((error) => error);
      expect(error.diagnostics?.apiRequestId).toBe(originalRequestId);
      expect(error.message).toBe('Rejected (request id: upstream-id)');
      expect(error.code).toBe('task_failed');
      expect(providerSend).toHaveBeenCalledOnce();
    }
  );

  it('recovers a completed Seedance 2.5 task through its authenticated content binding', async () => {
    const { pollVideoStatus } = await import('./fallback-utils');
    vi.useFakeTimers();
    try {
      providerSend
        .mockResolvedValueOnce(new Response(JSON.stringify({
          status: 'completed', video_url: 'https://cdn.example.com/temporary.mp4',
        })))
        .mockResolvedValueOnce(new Response(null, { status: 502 }))
        .mockResolvedValueOnce(mediaResponse(MP4_SIGNATURE, 'video/mp4'));
      const signal = new AbortController().signal;
      const model = 'doubao-seedance-2-5-260628';
      const result = pollVideoStatus('existing', {
        apiKey: 'test-key', baseUrl: 'https://example.com/v1', model,
        binding: {
          id: 'seedance', profileId: 'profile', modelId: model, operation: 'video',
          protocol: 'openai.async.video', requestSchema: 'doubao.seedance-2.video.content-json',
          responseSchema: 'openai.async.task', submitPath: '/videos',
          priority: 1, confidence: 'high', source: 'template',
          metadata: { video: { resultMode: 'download-content' } },
        },
      }, vi.fn(), signal);
      await vi.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toEqual({ url: '/__aitu_cache__/video/existing.mp4' });
      expect(providerSend.mock.calls.map(([, req]) => [req.method, req.path, req.signal])).toEqual([
        ['GET', '/videos/existing', signal],
        ['GET', '/videos/existing/content', signal],
        ['GET', '/videos/existing/content', signal],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops polling after the execution attempt is replaced', async () => {
    vi.useFakeTimers();
    try {
      providerSend.mockResolvedValue(
        new Response(JSON.stringify({ status: 'processing', progress: 25 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const { pollVideoStatus } = await import('./fallback-utils');
      let current = true;
      const polling = pollVideoStatus(
        'remote-old',
        {
          apiKey: 'test-key',
          baseUrl: 'https://api.example.com',
        },
        vi.fn(),
        undefined,
        () => current
      );
      const rejected = expect(polling).rejects.toMatchObject({
        name: 'AbortError',
      });

      for (let turn = 0; turn < 6; turn += 1) {
        await Promise.resolve();
      }
      expect(providerSend).toHaveBeenCalledOnce();

      current = false;
      await vi.advanceTimersByTimeAsync(5000);
      await rejected;
      expect(providerSend).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the MiniMax-H3 v2 polling path with a v1 provider base URL', async () => {
    providerSend.mockResolvedValue(
      new Response(
        JSON.stringify({
          task: {
            id: 'minimax-task-1',
            model: 'MiniMax-H3',
            status: 'succeeded',
            content: { url: 'https://cdn.example.com/minimax.mp4' },
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    );
    const { pollVideoStatus } = await import('./fallback-utils');

    const result = await pollVideoStatus(
      'minimax-task-1',
      {
        apiKey: 'test-key',
        baseUrl: 'https://video.example.com/v1',
        model: 'MiniMax-H3',
        params: { api_version: 'v2' },
        provider: {
          profileId: 'runtime',
          profileName: 'Runtime',
          providerType: 'openai-compatible',
          baseUrl: 'https://video.example.com/v1',
          apiKey: 'test-key',
          authType: 'bearer',
        },
      },
      vi.fn()
    );

    expect(providerSend).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://video.example.com/v1' }),
      expect.objectContaining({
        path: '/v2/query/video_generation/minimax-task-1',
        baseUrlStrategy: 'trim-v1',
        method: 'GET',
      })
    );
    expect(result).toEqual({ url: 'https://cdn.example.com/minimax.mp4' });
  });

  it('ignores stale v1 params and uses the MiniMax-H3 v2 polling path', async () => {
    providerSend.mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'minimax-v1-task-1',
          model: 'MiniMax-H3',
          status: 'completed',
          video_url: 'https://cdn.example.com/minimax-v1.mp4',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    );
    const { pollVideoStatus } = await import('./fallback-utils');

    const result = await pollVideoStatus(
      'minimax-v1-task-1',
      {
        apiKey: 'test-key',
        baseUrl: 'https://video.example.com/v1',
        model: 'MiniMax-H3',
        params: { api_version: 'v1' },
        provider: {
          profileId: 'runtime',
          profileName: 'Runtime',
          providerType: 'openai-compatible',
          baseUrl: 'https://video.example.com/v1',
          apiKey: 'test-key',
          authType: 'bearer',
        },
      },
      vi.fn()
    );

    expect(providerSend).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://video.example.com/v1' }),
      expect.objectContaining({
        path: '/v2/query/video_generation/minimax-v1-task-1',
        baseUrlStrategy: 'trim-v1',
        method: 'GET',
      })
    );
    expect(result).toEqual({ url: 'https://cdn.example.com/minimax-v1.mp4' });
  });
});

describe('cacheRemoteUrl', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    cacheMediaFromBlob.mockReset();
    getCachedBlob.mockReset().mockResolvedValue(null);
    cacheLocalMediaByContent.mockReset();
    getCachedImageBlobWithThumbnailFallback.mockReset();
    isCached
      .mockReset()
      .mockImplementation(async (url: string) => cachedUrls.has(url));
    calculateBlobChecksum.mockClear();
    cachedUrls.clear();
    cacheMediaFromBlob.mockImplementation(async (url: string) => {
      cachedUrls.add(url);
      return url;
    });
    cacheLocalMediaByContent.mockResolvedValue({
      url: '/__aitu_cache__/image/content-cached.png',
      contentHash: 'cached',
      reused: false,
    });
  });

  it('caches raw base64 image payloads as content-addressed local URLs', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(PNG_SIGNATURE, 'image/png', {
        status: 200,
      })
    );

    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');

    const result = await cacheRemoteUrl(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'task-raw-b64',
      'image',
      'png'
    );

    expect(result).toMatch(
      /^\/__aitu_cache__\/image\/content-[0-9a-f]{64}\.png$/
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/^data:image\/png;base64,/)
    );
    expect(cacheMediaFromBlob).toHaveBeenCalledWith(result, blobLike, 'image', {
      taskId: 'task-raw-b64',
    });

    vi.unstubAllGlobals();
  });

  it('persists explicit internal visibility in cached image metadata', async () => {
    const remoteUrl = 'https://cdn.example.com/generated/internal.png';
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(PNG_SIGNATURE, 'image/png', {
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-internal-image',
      'image',
      'png',
      undefined,
      {
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        resultVisibility: 'internal',
      }
    );

    expect(cacheMediaFromBlob).toHaveBeenCalledWith(result, blobLike, 'image', {
      taskId: 'task-internal-image',
      source: 'AI_GENERATED',
      sourceUrl: remoteUrl,
      resultVisibility: 'internal',
    });

    vi.unstubAllGlobals();
  });

  it('persists inline JPEG bytes unchanged without fetching a signed external URL', async () => {
    const inlineUrl = 'data:image/jpeg;base64,/9j/2Q==';
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(mediaResponse(JPEG_SIGNATURE, 'image/jpeg'));
    vi.stubGlobal('fetch', fetchMock);
    const { cacheRemoteUrl } = await import('./fallback-utils');
    const warning = vi.fn();
    const result = await cacheRemoteUrl(
      inlineUrl,
      'seedream-inline',
      'image',
      'jpg',
      undefined,
      {
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        onCacheWarning: warning,
      }
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(inlineUrl);
    expect(result).toMatch(/^\/__aitu_cache__\/image\/content-.*\.jpg$/);
    const blob = cacheMediaFromBlob.mock.calls[0][1] as Blob;
    expect(blob.type).toBe('image/jpeg');
    expect(await readBlobBytes(blob)).toEqual(JPEG_SIGNATURE);
    expect(warning).not.toHaveBeenCalled();
  });

  it.each([
    ['gif', 'image/gif', 'GIF89a\u0001\u0000\u0001\u0000animation-bytes'],
    ['svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><circle r="10"/></svg>'],
  ])('caches inline %s using its actual MIME and unmodified bytes', async (extension, mime, content) => {
    const original = new TextEncoder().encode(content);
    const url = `data:${mime};base64,${btoa(content)}`;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(original, {
      headers: { 'Content-Type': mime },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { cacheRemoteUrl } = await import('./fallback-utils');
    const result = await cacheRemoteUrl(url, `gpt26-${extension}`, 'image', 'png');
    expect(result).toMatch(new RegExp(`\\.${extension}$`));
    const stored = cacheMediaFromBlob.mock.calls[0][1] as Blob;
    expect(stored.type).toBe(mime);
    expect(Array.from(await readBlobBytes(stored))).toEqual(Array.from(original));
    expect(fidelityMocks.compressImageBlob).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('reuses the same cached file for identical base64 payloads across tasks', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      mediaResponse(PNG_SIGNATURE, 'image/png', {
        status: 200,
      })
    );

    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const base64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

    const first = await cacheRemoteUrl(base64, 'task-a', 'image', 'png');
    const second = await cacheRemoteUrl(base64, 'task-b', 'image', 'png');

    expect(first).toBe(second);
    expect(cacheMediaFromBlob).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
  });

  it('keeps remote https image urls unchanged without rewriting them to local cache paths', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/generated/task-123.png?sig=abc';

    const result = await cacheRemoteUrl(remoteUrl, 'task-http', 'image', 'png');

    expect(result).toBe(remoteUrl);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(cacheMediaFromBlob).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('keeps remote image URLs immediate during canvas insertion', async () => {
    const remoteUrl = 'https://cdn.example.com/generated/task-123.png?sig=abc';

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const result = await cacheRemoteUrl(
      remoteUrl,
      'insert-task',
      'image',
      'png',
      undefined,
      { materializeContentUrl: true }
    );

    expect(getCachedImageBlobWithThumbnailFallback).not.toHaveBeenCalled();
    expect(cacheLocalMediaByContent).not.toHaveBeenCalled();
    expect(result).toBe(remoteUrl);
  });

  it('materializes a preview Blob URL before it is inserted into the canvas', async () => {
    const blobUrl = 'blob:http://localhost/preview-image';
    const blob = await mediaResponse(WEBP_SIGNATURE, 'image/webp').blob();
    getCachedImageBlobWithThumbnailFallback.mockResolvedValueOnce(blob);
    cacheLocalMediaByContent.mockResolvedValueOnce({
      url: '/__aitu_cache__/image/content-preview.webp',
      contentHash: 'preview',
      reused: false,
    });

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const result = await cacheRemoteUrl(
      blobUrl,
      'insert-preview',
      'image',
      'png',
      undefined,
      { materializeContentUrl: true }
    );

    expect(getCachedImageBlobWithThumbnailFallback).toHaveBeenCalledWith(
      blobUrl
    );
    expect(cacheLocalMediaByContent).toHaveBeenCalledWith(blob, 'image', {
      taskId: 'insert-preview',
      source: 'AI_GENERATED',
    });
    expect(result).toBe('/__aitu_cache__/image/content-preview.webp');
  });

  it('recovers a missing virtual image from its cached thumbnail', async () => {
    const virtualUrl = '/__aitu_cache__/image/expired-task.png';
    const thumbnailBlob = await mediaResponse(
      WEBP_SIGNATURE,
      'image/webp'
    ).blob();
    getCachedImageBlobWithThumbnailFallback.mockResolvedValueOnce(
      thumbnailBlob
    );
    cacheLocalMediaByContent.mockResolvedValueOnce({
      url: '/__aitu_cache__/image/content-recovered.webp',
      contentHash: 'recovered',
      reused: false,
    });

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const result = await cacheRemoteUrl(
      virtualUrl,
      'insert-recovered',
      'image',
      'png',
      undefined,
      { materializeContentUrl: true }
    );

    expect(getCachedImageBlobWithThumbnailFallback).toHaveBeenCalledWith(
      virtualUrl
    );
    expect(cacheLocalMediaByContent).toHaveBeenCalledWith(
      thumbnailBlob,
      'image',
      {
        taskId: 'insert-recovered',
        source: 'AI_GENERATED',
      }
    );
    expect(result).toBe('/__aitu_cache__/image/content-recovered.webp');
  });

  it('keeps a virtual URL when materialization has no cached content', async () => {
    const remoteUrl = '/__aitu_cache__/image/expired.png';
    getCachedImageBlobWithThumbnailFallback.mockResolvedValueOnce(null);

    const { cacheRemoteUrl } = await import('./fallback-utils');

    await expect(
      cacheRemoteUrl(remoteUrl, 'insert-missing', 'image', 'png', undefined, {
        materializeContentUrl: true,
      })
    ).resolves.toBe(remoteUrl);
    expect(cacheLocalMediaByContent).not.toHaveBeenCalled();
  });

  it('keeps a virtual URL when cache lookup throws during insertion', async () => {
    const remoteUrl = '/__aitu_cache__/image/cache-error.png';
    getCachedImageBlobWithThumbnailFallback.mockRejectedValueOnce(
      new Error('Cache Storage unavailable')
    );

    const { cacheRemoteUrl } = await import('./fallback-utils');

    await expect(
      cacheRemoteUrl(
        remoteUrl,
        'insert-cache-error',
        'image',
        'png',
        undefined,
        { materializeContentUrl: true }
      )
    ).resolves.toBe(remoteUrl);
  });

  it('caches remote https audio urls while keeping original URLs', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(new Uint8Array([1, 2, 3]), 'audio/mpeg', {
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/audio/task-123.mp3';

    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-audio',
      'audio',
      'mp3'
    );

    expect(result).toBe(remoteUrl);
    expect(fetchMock).toHaveBeenCalledWith(remoteUrl, {
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    expect(cacheMediaFromBlob).toHaveBeenCalledWith(
      remoteUrl,
      blobLike,
      'audio',
      {
        taskId: 'task-audio',
        source: 'AI_GENERATED',
      }
    );

    vi.unstubAllGlobals();
  });

  it('caches playback-only remote audio urls while keeping original URLs', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(new Uint8Array([1, 2, 3]), 'audio/mpeg', {
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/audio/task-456.mp3';

    const result = await cacheRemoteUrl(
      remoteUrl,
      'asset:d88312b4-5b86-4f11-b9a6-c4162ba07486',
      'audio',
      'mp3',
      undefined,
      { source: 'PLAYBACK_CACHE' }
    );

    expect(result).toBe(remoteUrl);
    expect(cacheMediaFromBlob).toHaveBeenCalledWith(
      remoteUrl,
      blobLike,
      'audio',
      {
        taskId: 'asset:d88312b4-5b86-4f11-b9a6-c4162ba07486',
        source: 'PLAYBACK_CACHE',
      }
    );

    vi.unstubAllGlobals();
  });

  it('caches force-remote cover images while keeping original URLs', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(JPEG_SIGNATURE, 'image/jpeg', {
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/audio/cover.jpg';

    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-audio-cover',
      'image',
      'jpg',
      1,
      { forceRemoteCache: true }
    );

    expect(result).toBe(remoteUrl);
    expect(cacheMediaFromBlob).toHaveBeenCalledWith(
      remoteUrl,
      blobLike,
      'image',
      {
        taskId: 'task-audio-cover',
        source: 'AI_GENERATED',
        sourceUrl: remoteUrl,
      }
    );

    vi.unstubAllGlobals();
  });

  it('keeps the original remote URL when cache write cannot be verified', async () => {
    cacheMediaFromBlob.mockResolvedValueOnce(
      'https://cdn.example.com/audio/cover.jpg'
    );

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(JPEG_SIGNATURE, 'image/jpeg', {
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/audio/cover.jpg';

    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-cover',
      'image',
      'jpg',
      undefined,
      { forceRemoteCache: true }
    );

    expect(result).toBe(remoteUrl);
    expect(cacheMediaFromBlob).toHaveBeenCalledWith(
      remoteUrl,
      blobLike,
      'image',
      {
        taskId: 'task-cover',
        source: 'AI_GENERATED',
        sourceUrl: remoteUrl,
      }
    );

    vi.unstubAllGlobals();
  });

  it('reports a cache warning while preserving the original URL on HTTP failure', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(null, { status: 403, statusText: 'Forbidden' })
      );
    const warnings: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl =
      'https://cdn.example.com/generated/signed.png?sig=expired';

    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-cache-warning',
      'image',
      'png',
      undefined,
      {
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        onCacheWarning: (warning) => warnings.push(warning),
      }
    );

    expect(result).toBe(remoteUrl);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toEqual(
      expect.objectContaining({
        status: 'failed',
        reasonCode: 'http_error',
      })
    );

    vi.unstubAllGlobals();
  });

  it('rejects a non-media HTTP 200 body instead of caching it as an image', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<html><body>temporary error</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    );
    const warnings: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/generated/error.png';
    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-invalid-image',
      'image',
      'png',
      undefined,
      {
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        onCacheWarning: (warning) => warnings.push(warning),
      }
    );

    expect(result).toBe(remoteUrl);
    expect(cacheMediaFromBlob).not.toHaveBeenCalled();
    expect(warnings[0]).toEqual(
      expect.objectContaining({
        status: 'failed',
        reasonCode: 'response_unreadable',
      })
    );

    vi.unstubAllGlobals();
  });

  it('rejects an image MIME response when its media signature is invalid', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('{"error":"temporary unavailable"}', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      })
    );
    const warnings: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/generated/fake.png';
    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-invalid-image-signature',
      'image',
      'png',
      undefined,
      {
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        onCacheWarning: (warning) => warnings.push(warning),
      }
    );

    expect(result).toBe(remoteUrl);
    expect(cacheMediaFromBlob).not.toHaveBeenCalled();
    expect(warnings[0]).toEqual(
      expect.objectContaining({ reasonCode: 'response_unreadable' })
    );

    vi.unstubAllGlobals();
  });

  it('accepts a generic binary MIME response with a valid image signature', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(PNG_SIGNATURE, 'application/octet-stream', {
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const result = await cacheRemoteUrl(
      'https://cdn.example.com/generated/binary-image',
      'task-binary-image',
      'image',
      'png',
      undefined,
      { forceRemoteCache: true, returnLocalCacheUrl: true }
    );

    expect(result).toBe('/__aitu_cache__/image/task-binary-image.png');
    expect(cacheMediaFromBlob).toHaveBeenCalledOnce();

    vi.unstubAllGlobals();
  });

  it('caches a video only when its response has a recognized media signature', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        mediaResponse(MP4_SIGNATURE, 'video/mp4', { status: 200 })
      );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/generated/video.mp4';
    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-valid-video',
      'video',
      'mp4',
      undefined,
      { forceRemoteCache: true, returnLocalCacheUrl: true }
    );

    expect(result).toBe('/__aitu_cache__/video/task-valid-video.mp4');
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('headers');
    expect(cacheMediaFromBlob).toHaveBeenCalledWith(
      '/__aitu_cache__/video/task-valid-video.mp4',
      blobLike,
      'video',
      { taskId: 'task-valid-video', source: 'AI_GENERATED' }
    );

    vi.unstubAllGlobals();
  });

  it('reports a cache warning when the local cache write is not persisted', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(PNG_SIGNATURE, 'image/png', {
        status: 200,
      })
    );
    const warnings: Array<Record<string, unknown>> = [];
    cacheMediaFromBlob.mockResolvedValueOnce(
      '/__aitu_cache__/image/task-unpersisted.png'
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/generated/unpersisted.png';
    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-unpersisted',
      'image',
      'png',
      undefined,
      {
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        onCacheWarning: (warning) => warnings.push(warning),
      }
    );

    expect(result).toBe(remoteUrl);
    expect(warnings[0]).toEqual(
      expect.objectContaining({
        status: 'failed',
        reasonCode: 'cache_missing',
      })
    );

    vi.unstubAllGlobals();
  });

  it('returns a stable local URL only when explicitly requested', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(PNG_SIGNATURE, 'image/png', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'https://cdn.example.com/generated/image.png';

    const result = await cacheRemoteUrl(
      remoteUrl,
      'insert-123',
      'image',
      'png',
      undefined,
      { forceRemoteCache: true, returnLocalCacheUrl: true }
    );

    expect(result).toBe('/__aitu_cache__/image/insert-123.png');
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(remoteUrl, {
      credentials: 'omit',
      cache: 'no-store',
      headers: { Accept: 'image/*' },
      referrerPolicy: 'no-referrer',
      signal: expect.any(AbortSignal),
    });
    expect(cacheMediaFromBlob).toHaveBeenCalledWith(
      '/__aitu_cache__/image/insert-123.png',
      blobLike,
      'image',
      {
        taskId: 'insert-123',
        source: 'AI_GENERATED',
        sourceUrl: remoteUrl,
      }
    );

    vi.unstubAllGlobals();
  });

  it('重试使用新提交 ID 作为缓存键，不复用上次图片', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        mediaResponse(
          new Uint8Array([
            ...PNG_SIGNATURE,
            ...new TextEncoder().encode(String(url)),
          ]),
          'image/png',
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const first = await cacheRemoteUrl(
      'https://cdn.example.com/generated/first.png',
      'task-retry',
      'image',
      'png',
      undefined,
      {
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        cacheKey: 'submission-first',
      }
    );
    const retried = await cacheRemoteUrl(
      'https://cdn.example.com/generated/retried.png',
      'task-retry',
      'image',
      'png',
      undefined,
      {
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        cacheKey: 'submission-retried',
      }
    );

    expect(first).toBe('/__aitu_cache__/image/submission-first.png');
    expect(retried).toBe('/__aitu_cache__/image/submission-retried.png');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.unstubAllGlobals();
  });

  it('把已缓存的远程图片迁移到任务稳定地址后再返回', async () => {
    const remoteUrl = 'https://cdn.example.com/generated/cached-image.png';
    const localUrl = '/__aitu_cache__/image/task-cached.png';
    cachedUrls.add(remoteUrl);
    getCachedBlob.mockResolvedValueOnce(
      await mediaResponse(PNG_SIGNATURE, 'image/png').blob()
    );
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-cached',
      'image',
      'png',
      undefined,
      { forceRemoteCache: true, returnLocalCacheUrl: true }
    );

    expect(result).toBe(localUrl);
    expect(getCachedBlob).toHaveBeenCalledWith(remoteUrl);
    expect(cacheMediaFromBlob).toHaveBeenCalledWith(
      localUrl,
      blobLike,
      'image',
      {
        taskId: 'task-cached',
        source: 'AI_GENERATED',
        sourceUrl: remoteUrl,
      }
    );
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('强制缓存多张远程图片时顺序处理，避免同时持有多个大 Blob', async () => {
    let activeFetches = 0;
    let maxActiveFetches = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      activeFetches += 1;
      maxActiveFetches = Math.max(maxActiveFetches, activeFetches);
      await Promise.resolve();
      activeFetches -= 1;
      return mediaResponse(PNG_SIGNATURE, 'image/png', {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrls } = await import('./fallback-utils');
    const results = await cacheRemoteUrls(
      [
        'https://cdn.example.com/generated/image-1.png',
        'https://cdn.example.com/generated/image-2.png',
      ],
      'task-images',
      'image',
      'png',
      { forceRemoteCache: true, returnLocalCacheUrl: true }
    );

    expect(maxActiveFetches).toBe(1);
    expect(results).toEqual([
      '/__aitu_cache__/image/task-images_0.png',
      '/__aitu_cache__/image/task-images_1.png',
    ]);

    vi.unstubAllGlobals();
  });

  it('passes the recovery abort signal to a remote cache fetch', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mediaResponse(PNG_SIGNATURE, 'image/png', {
        status: 200,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    await cacheRemoteUrl(
      'https://cdn.example.com/generated/signal.png',
      'task-signal',
      'image',
      'png',
      undefined,
      { forceRemoteCache: true, signal: controller.signal }
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://cdn.example.com/generated/signal.png',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    vi.unstubAllGlobals();
  });

  it('propagates cache-fetch cancellation instead of returning the remote URL', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason),
            { once: true }
          );
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const cachePromise = cacheRemoteUrl(
      'https://cdn.example.com/generated/abort.png',
      'task-abort',
      'image',
      'png',
      undefined,
      { forceRemoteCache: true, signal: controller.signal }
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const stopError = new Error('recovery stopped');
    controller.abort(stopError);

    await expect(cachePromise).rejects.toBe(stopError);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(cacheMediaFromBlob).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('stops sequential remote caching before the next URL after cancellation', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason),
            { once: true }
          );
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrls } = await import('./fallback-utils');
    const cachePromise = cacheRemoteUrls(
      [
        'https://cdn.example.com/generated/abort-1.png',
        'https://cdn.example.com/generated/abort-2.png',
      ],
      'task-abort-many',
      'image',
      'png',
      { forceRemoteCache: true, signal: controller.signal }
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    controller.abort(new Error('recovery stopped'));

    await expect(cachePromise).rejects.toThrow('recovery stopped');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it.each(['headers', 'body'] as const)(
    'bounds stalled response %s and ignores late completion',
    async (stage) => {
      const { cacheRemoteUrl } = await import('./fallback-utils');
      vi.useFakeTimers();
      let resolveLate!: (value: Response | Blob) => void;
      const pending = new Promise<Response | Blob>((resolve) => {
        resolveLate = resolve;
      });
      const response = mediaResponse(PNG_SIGNATURE, 'image/png');
      const fetchMock = vi
        .fn()
        .mockImplementation(() =>
          stage === 'headers'
            ? pending
            : Promise.resolve({ ok: true, blob: () => pending })
        );
      vi.stubGlobal('fetch', fetchMock);
      const warning = vi.fn();
      const source = 'https://cdn.example.com/stalled.png?signature=keep';
      const result = cacheRemoteUrl(
        source,
        'stalled',
        'image',
        'png',
        undefined,
        {
          forceRemoteCache: true,
          returnLocalCacheUrl: true,
          onCacheWarning: warning,
        }
      );
      await vi.advanceTimersByTimeAsync(IMAGE_DOWNLOAD_TIMEOUT_MS);
      await expect(result).resolves.toBe(source);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
      expect(warning).toHaveBeenCalledWith(
        expect.objectContaining({ reasonCode: 'network_error' })
      );
      resolveLate(stage === 'headers' ? response : await response.blob());
      await vi.advanceTimersByTimeAsync(0);
      expect(cacheMediaFromBlob).not.toHaveBeenCalled();
    }
  );

  it.each(['read', 'write'] as const)(
    'bounds stalled cache %s with a storage warning',
    async (stage) => {
      const { cacheRemoteUrl } = await import('./fallback-utils');
      vi.useFakeTimers();
      const pending = new Promise<never>(() => undefined);
      if (stage === 'read') isCached.mockReturnValue(pending);
      else cacheMediaFromBlob.mockReturnValue(pending);
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(mediaResponse(PNG_SIGNATURE, 'image/png'))
      );
      const warning = vi.fn();
      const source = 'https://cdn.example.com/storage.png';
      const result = cacheRemoteUrl(
        source,
        'storage',
        'image',
        'png',
        undefined,
        {
          forceRemoteCache: true,
          returnLocalCacheUrl: true,
          onCacheWarning: warning,
        }
      );
      if (stage === 'write') {
        // Node's Blob decoding completes on the real event loop. Start the
        // timeout assertion only once the storage operation has begun.
        await vi.waitFor(() => expect(cacheMediaFromBlob).toHaveBeenCalledOnce());
      }
      await vi.advanceTimersByTimeAsync(IMAGE_CACHE_TIMEOUT_MS);
      await expect(result).resolves.toBe(source);
      expect(warning).toHaveBeenCalledWith(
        expect.objectContaining({ reasonCode: 'storage_error' })
      );
    }
  );

  it('keeps remote http urls unchanged as well', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const { cacheRemoteUrl } = await import('./fallback-utils');
    const remoteUrl = 'http://cdn.example.com/video/task-123.mp4';

    const result = await cacheRemoteUrl(
      remoteUrl,
      'task-video',
      'video',
      'mp4'
    );

    expect(result).toBe(remoteUrl);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(cacheMediaFromBlob).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
