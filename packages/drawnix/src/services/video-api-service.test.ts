import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendVideoOutputParams,
  buildMiniMaxH3VideoRequest,
  normalizeMiniMaxH3VideoResponse,
  resolveMiniMaxH3ApiVersion,
  resolveMiniMaxH3VideoSubmitPath,
  resolveVideoPollPathForModel,
} from './video-binding-utils';
import { providerTransport } from './provider-routing/provider-transport';
import { unifiedCacheService } from './unified-cache-service';
import { videoAPIService } from './video-api-service';

const serviceMocks = vi.hoisted(() => ({
  resolveInvocationPlanFromRoute: vi.fn(),
  startLLMApiLog: vi.fn(() => 'video-log-1'),
  completeLLMApiLog: vi.fn(),
  failLLMApiLog: vi.fn(),
  updateLLMApiLogMetadata: vi.fn(),
}));

vi.mock('./provider-routing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./provider-routing')>();
  return {
    ...actual,
    resolveInvocationPlanFromRoute:
      serviceMocks.resolveInvocationPlanFromRoute,
  };
});

vi.mock('./media-executor/llm-api-logger', () => ({
  startLLMApiLog: serviceMocks.startLLMApiLog,
  completeLLMApiLog: serviceMocks.completeLLMApiLog,
  failLLMApiLog: serviceMocks.failLLMApiLog,
  updateLLMApiLogMetadata: serviceMocks.updateLLMApiLogMetadata,
}));

const testProvider = {
  profileId: 'profile-minimax',
  profileName: 'MiniMax 测试供应商',
  providerType: 'openai-compatible',
  baseUrl: 'https://video.example.com/v1',
  apiKey: 'test-key',
  authType: 'bearer' as const,
};

describe('VideoAPIService MiniMax-H3 submission', () => {
  it.each(['happywan', 'happywan-prime'])('submits %s original cached last frame with no prompt in exactly one JSON POST', async model => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    vi.spyOn(unifiedCacheService, 'getCachedBlob').mockResolvedValue({ size: bytes.length, type: 'image/png', arrayBuffer: async () => bytes.buffer } as Blob);
    const send = vi.spyOn(providerTransport, 'send').mockResolvedValue(Response.json({ id: 'happywan_task', status: 'queued' }));
    await videoAPIService.submitVideoGeneration({ model, prompt: '', seconds: '-1', size: '480P', params: { last_frame: '/__aitu_cache__/image/tail.png', return_last_frame: true, audio: false, output_format: 'mov' } });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1]).toMatchObject({ method: 'POST', path: '/videos', baseUrlStrategy: 'ensure-v1' });
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toEqual({ model, duration: -1, resolution: '480P', ratio: 'adaptive', reference_task_type: 'auto', last_frame: 'data:image/png;base64,' + png, audio: false, return_last_frame: true, output_format: 'mov' });
  });

  it.each([false, true])('marks an explicit failure during resumed polling (already failed: %s)', async immediate => {
    const query = vi.spyOn(videoAPIService, 'queryVideoStatus');
    if (!immediate) query.mockResolvedValueOnce({ id: 'remote', status: 'in_progress', seconds: '5' });
    query.mockResolvedValue({ id: 'remote', status: 'failed', error: { message: 'provider rejected' }, seconds: '5' });
    await expect(videoAPIService.resumePolling('remote', { interval: 0, maxAttempts: 1 })).rejects.toMatchObject({ message: 'provider rejected', workflowProviderFailure: true });
    expect(query).toHaveBeenCalledTimes(immediate ? 1 : 2);
  });
  beforeEach(() => {
    serviceMocks.resolveInvocationPlanFromRoute.mockReturnValue({
      provider: testProvider,
      binding: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['muse-video-2.0', 'gemini-omni-1.2-flash', 'wan3.0-video', 'kling-4.0', 'kling-4.5-preview', 'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v'])
  ('sends the documented JSON contract in the main-thread path: %s', async (model) => {
    const send = vi.spyOn(providerTransport, 'send').mockResolvedValue(
      new Response(JSON.stringify({ id: 'task', status: 'queued' }))
    );
    await videoAPIService.submitVideoGeneration({
      model, prompt: 'animate',
      inputReferences: model.endsWith('-i2v') || model.endsWith('-r2v')
        ? [{ slot: 0, url: 'https://images.example.test/a.png', name: 'a.png' }] : [],
    });
    expect(send).toHaveBeenCalledTimes(1);
    const request = send.mock.calls[0][1];
    expect(request.path).toBe('/videos');
    expect(request.baseUrlStrategy).toBe('ensure-v1');
    expect(request.headers).toEqual({ 'Content-Type': 'application/json' });
    const body = JSON.parse(String(request.body));
    expect(body.model).toBe(model);
    if (model === 'muse-video-2.0') expect(body).toEqual({ model, prompt: 'animate', duration: 10, resolution: '720p', ratio: '16:9' });
    if (model === 'wan3.0-video') expect(body).toMatchObject({ duration: 5, resolution: '1080P', ratio: 'adaptive' });
    if (model.startsWith('happyhorse')) expect(body.parameters).toMatchObject({ duration: 5, resolution: '1080P' });
    if (model === 'gemini-omni-1.2-flash') expect(body.seconds).toBe('10');
    if (model === 'kling-4.5-preview') expect(body).toEqual({ model, prompt: 'animate', duration: 5, resolution: '1080p', ratio: '16:9', draft: false });
    if (model === 'kling-4.0') expect(body.settings).toEqual({ duration: 10, resolution: '1080p', aspect_ratio: 'adaptive' });
  });

  it('sends ordered public frames, persists the original Kling task and resolves the result without resubmitting', async () => {
    const model = 'kling-4.5-preview';
    const first = 'https://images.example.org/start.png';
    const last = 'https://images.example.org/end.png';
    const onSubmitted = vi.fn();
    const send = vi.spyOn(providerTransport, 'send')
      .mockResolvedValueOnce(Response.json({ task_id: 'task_45', status: 'queued' }))
      .mockResolvedValueOnce(Response.json({ model, status: 'completed', seconds: 4, metadata: { url: '/media/preview.mp4' } }));
    const response = await videoAPIService.generateVideoWithPolling({
      model, prompt: 'animate', size: '480p', seconds: '4', params: { ratio: '4:3' },
      inputReferences: [{ slot: 1, url: last, name: 'end.png' }, { slot: 0, url: first, name: 'start.png' }],
    }, { interval: 0, onSubmitted });
    expect(send.mock.calls.map(([, request]) => [request.method, request.path]))
      .toEqual([['POST', '/videos'], ['GET', '/videos/task_45']]);
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toEqual({
      model, prompt: 'animate', duration: 4, resolution: '480p', draft: true, ratio: '4:3', first_frame: first, last_frame: last,
    });
    expect(onSubmitted).toHaveBeenCalledWith('task_45');
    expect(response).toMatchObject({ id: 'task_45', video_url: 'https://video.example.com/media/preview.mp4' });
  });

  it('recovers Muse content through the original provider without a second POST', async () => {
    const model = 'muse-video-2.0';
    const send = vi.spyOn(providerTransport, 'send')
      .mockResolvedValueOnce(Response.json({ id: 'video_existing', model, status: 'completed', seconds: '4', video_url: 'https://cdn.example.test/out.mp4' }))
      .mockResolvedValueOnce(new Response(new Blob(['video'], { type: 'video/mp4' })));
    vi.spyOn(unifiedCacheService, 'cacheMediaFromBlob').mockResolvedValue(undefined);
    const result = await videoAPIService.resumePolling('video_existing', { routeModel: model, interval: 0 });
    expect(result).toMatchObject({ id: 'video_existing', video_url: '/__aitu_cache__/video/video_existing.mp4' });
    expect(send.mock.calls.map(([provider, request]) => [provider.baseUrl, request.method, request.path]))
      .toEqual([
        [testProvider.baseUrl, 'GET', '/videos/video_existing'],
        [testProvider.baseUrl, 'GET', '/videos/video_existing/content'],
      ]);
  });

  it('submits Kling reference images as native contents in the main-thread path', async () => {
    const send = vi.spyOn(providerTransport, 'send').mockResolvedValue(
      new Response(JSON.stringify({ id: 'task', status: 'queued' }))
    );
    await videoAPIService.submitVideoGeneration({
      model: 'kling-4.0', prompt: 'animate', seconds: '3', size: '720p',
      params: { watermark: 'false', ratio: '21:9' },
      inputReferences: [
        { slot: 1, url: 'https://images.example.test/b.png', name: 'b.png' },
        { slot: 0, url: 'https://images.example.test/a.png', name: 'a.png' },
      ],
    });
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toEqual({
      model: 'kling-4.0',
      contents: [
        { type: 'prompt', text: 'animate' },
        { type: 'refer_image', url: 'https://images.example.test/a.png', id: 'image_1' },
        { type: 'refer_image', url: 'https://images.example.test/b.png', id: 'image_2' },
      ],
      settings: { duration: 3, resolution: '720p', aspect_ratio: '21:9' },
      options: { watermark_info: { enabled: false } },
    });
  });

  it.each(['viduq3-ad', 'viduq3-drama', 'viduq3', 'viduq3-turbo', 'viduq3-pro-fast', 'viduq3-pro', 'viduq4-preview', 'viduq3-mix'])('submits native Vidu JSON from the main thread for %s', async (model) => {
    const send = vi.spyOn(providerTransport, 'send').mockResolvedValue(Response.json({ id: 'task_vidu', status: 'queued' }));
    await videoAPIService.submitVideoGeneration({ model, prompt: 'animate', seconds: '3', size: '720p', inputReferences: [{ slot: 1, url: 'https://images.example.test/b.png', name: 'b.png' }, { slot: 0, url: 'https://images.example.test/a.png', name: 'a.png' }] });
    const request = send.mock.calls[0][1];
    expect(request).toMatchObject({ path: '/videos', baseUrlStrategy: 'ensure-v1', headers: { 'Content-Type': 'application/json' } });
    expect(JSON.parse(String(request.body))).toEqual({ model, prompt: 'animate', duration: 3,
      ...(model === 'viduq3-mix' ? { resolution: '720p', aspect_ratio: '16:9' } : { size: '720p' }),
      images: ['https://images.example.test/a.png', 'https://images.example.test/b.png'],
      metadata: { action: ['viduq3-turbo', 'viduq3-pro-fast', 'viduq3-pro'].includes(model) ? 'firstTailGenerate' : 'referenceGenerate' } });
    expect(send).toHaveBeenCalledOnce();
  });

  it('recovers a completed Vidu metadata URL through the main-thread polling path', async () => {
    const send = vi.spyOn(providerTransport, 'send')
      .mockResolvedValueOnce(Response.json({ id: 'task_vidu', status: 'queued' }))
      .mockResolvedValueOnce(Response.json({ id: 'task_vidu', status: 'completed', model: '', metadata: { url: 'https://video.example.test/out.mp4' } }));
    const result = await videoAPIService.generateVideoWithPolling({ model: 'viduq3-ad', prompt: 'animate', inputReference: 'https://images.example.test/a.png' }, { interval: 1, maxAttempts: 2 });
    expect(result.url).toBe('https://video.example.test/out.mp4');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1].path).toBe('/videos/task_vidu');
  });

  it('reads an original cached Gemini image and submits native Base64 from the main thread', async () => {
    const encoded = 'iVBORw0KGgoAAAANSUhEUgAAAZAAAAGQCAIAAAAP3aGbAAAFMElEQVR4nO3UMQ0AMAzAsPIn3VLYN0WyEeTKLEDE/A4AeGVYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARmGBWQYFpBhWECGYQEZhgVkGBaQYVhAhmEBGYYFZBgWkGFYQIZhARkHfD8adYB8frcAAAAASUVORK5CYII=';
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    vi.spyOn(unifiedCacheService, 'getCachedBlob').mockResolvedValue({ size: bytes.length, type: 'image/png', arrayBuffer: async () => bytes.buffer } as Blob);
    const send = vi.spyOn(providerTransport, 'send').mockResolvedValue(new Response(JSON.stringify({ id: 'task_local', status: 'queued' })));
    await videoAPIService.submitVideoGeneration({ model: 'gemini-omni-1.2-flash', prompt: '', size: '720p', params: { ratio: '9:16' },
      inputReferences: [{ slot: 0, url: '/asset-library/local.png', name: 'local.png' }] });
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toEqual({ model: 'gemini-omni-1.2-flash', seconds: '10', size: '720x1280',
      input: [{ type: 'image', mime_type: 'image/png', data: encoded }] });
  });

  it('rejects a Wan tail frame without a first frame in the main-thread path', async () => {
    const send = vi.spyOn(providerTransport, 'send');
    await expect(videoAPIService.submitVideoGeneration({
      model: 'wan3.0-video', prompt: 'animate',
      inputReferences: [{ slot: 1, url: 'https://images.example.test/last.png', name: 'last.png' }],
    })).rejects.toThrow('尾帧需要同时提供首帧');
    expect(send).not.toHaveBeenCalled();
  });

  it('sends confirmed Veo advanced parameters in the actual multipart submit request', async () => {
    serviceMocks.resolveInvocationPlanFromRoute.mockReturnValue({
      provider: testProvider,
      binding: {
        submitPath: '/videos',
        metadata: { video: { veoAdvancedParameters: {
          supportedParameters: ['negative_prompt', 'generate_audio', 'seed'], seedMax: 100,
        } } },
      },
    });
    const send = vi.spyOn(providerTransport, 'send').mockResolvedValue(new Response(JSON.stringify({ id: 'veo-task', status: 'queued' })));
    await videoAPIService.submitVideoGeneration({
      model: 'veo3.1', prompt: 'test', size: '1280x720', seconds: '8',
      params: { negative_prompt: 'blur', generate_audio: false, seed: 0 },
    });
    const body = send.mock.calls[0][1].body as FormData;
    expect(body.get('model')).toBe('veo3.1');
    expect(body.get('size')).toBe('1280x720');
    expect(JSON.parse(String(body.get('metadata')))).toEqual({ negativePrompt: 'blur', generateAudio: false, seed: 0 });
  });

  it('submits Veo advanced options without a channel declaration', async () => {
    const send = vi.spyOn(providerTransport, 'send').mockResolvedValue(
      new Response(JSON.stringify({ id: 'veo-task', status: 'queued' }))
    );
    await videoAPIService.submitVideoGeneration({ model: 'veo3.1', prompt: 'test', params: {
      seed: 0, generate_audio: false, negative_prompt: 'blur', person_generation: 'allow_adult',
    } });
    const body = send.mock.calls[0][1].body as FormData;
    expect(JSON.parse(String(body.get('metadata')))).toEqual({
      seed: 0, generateAudio: false, negativePrompt: 'blur', personGeneration: 'allow_adult',
    });
  });

  it('materializes a local video into the final provider request body', async () => {
    vi.stubGlobal(
      'FileReader',
      class {
        result: string | null = null;
        onloadend: (() => void) | null = null;
        onerror: (() => void) | null = null;

        readAsDataURL(blob: Blob): void {
          this.result = `data:${blob.type};base64,c2VydmljZS12aWRlbw==`;
          queueMicrotask(() => this.onloadend?.());
        }
      }
    );
    vi.spyOn(unifiedCacheService, 'getCachedBlob').mockResolvedValue(
      new Blob(['service-video'], { type: 'video/mp4' })
    );
    const send = vi.spyOn(providerTransport, 'send').mockResolvedValue(
      new Response(JSON.stringify({ task_id: 'h3-task-1', status: 'queued' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const result = await videoAPIService.submitVideoGeneration({
      model: 'MiniMax-H3',
      prompt: '参考本地视频生成',
      params: {
        input_videos: ['/asset-library/local-reference.mp4'],
      },
    });

    expect(result).toMatchObject({
      id: 'h3-task-1',
      model: 'MiniMax-H3',
      status: 'queued',
    });
    expect(send).toHaveBeenCalledWith(
      testProvider,
      expect.objectContaining({
        path: '/v2/video_generation',
        baseUrlStrategy: 'trim-v1',
        method: 'POST',
      })
    );
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toMatchObject({
      model: 'MiniMax-H3',
      content: [
        { type: 'text', text: '参考本地视频生成' },
        {
          type: 'video_url',
          role: 'reference_video',
          video_url: {
            url: 'data:video/mp4;base64,c2VydmljZS12aWRlbw==',
          },
        },
      ],
    });
  });
});

describe('appendVideoOutputParams', () => {
  it('将 MiniMax-H3 的分辨率和比例写入 multipart 请求', () => {
    const formData = new FormData();

    appendVideoOutputParams(formData, 'MiniMax-H3', '2k', {
      ratio: '9:16',
    });

    expect(formData.get('resolution')).toBe('2K');
    expect(formData.get('ratio')).toBe('9:16');
    expect(formData.has('size')).toBe(false);
  });

  it('保持其他视频模型的 size 请求字段不变', () => {
    const formData = new FormData();

    appendVideoOutputParams(formData, 'veo3', '1280x720', {
      ratio: '16:9',
    });

    expect(formData.get('size')).toBe('1280x720');
    expect(formData.has('resolution')).toBe(false);
    expect(formData.has('ratio')).toBe(false);
  });

  it('构建 MiniMax-H3 官方请求并为缺失参数提供合法默认值', () => {
    expect(
      buildMiniMaxH3VideoRequest({
        prompt: '测试视频',
        duration: '8',
        size: '1280x720',
        ratio: 'adaptive',
      })
    ).toEqual({
      model: 'MiniMax-H3',
      content: [{ type: 'text', text: '测试视频' }],
      duration: 8,
      resolution: '768P',
      ratio: '16:9',
    });
  });

  it('将 MiniMax-H3 单图输入作为首帧', () => {
    expect(
      buildMiniMaxH3VideoRequest({
        prompt: '让画面动起来',
        referenceImages: [
          '  ',
          ' https://cdn.example.com/first.png ',
        ],
        ratio: 'adaptive',
      })
    ).toMatchObject({
      content: [
        { type: 'text', text: '让画面动起来' },
        {
          type: 'image_url',
          role: 'first_frame',
          image_url: { url: 'https://cdn.example.com/first.png' },
        },
      ],
      ratio: 'adaptive',
    });
  });

  it('将 MiniMax-H3 双图输入按官方首帧/尾帧结构写入请求', () => {
    expect(
      buildMiniMaxH3VideoRequest({
        prompt: '从首帧过渡到尾帧',
        referenceImages: [
          'https://cdn.example.com/first.png',
          'https://cdn.example.com/last.png',
        ],
      })
    ).toMatchObject({
      content: [
        { type: 'text', text: '从首帧过渡到尾帧' },
        {
          type: 'image_url',
          role: 'first_frame',
          image_url: { url: 'https://cdn.example.com/first.png' },
        },
        {
          type: 'image_url',
          role: 'last_frame',
          image_url: { url: 'https://cdn.example.com/last.png' },
        },
      ],
    });
  });

  it('限制首尾帧和全能参考模式的官方图片数量', () => {
    expect(() => buildMiniMaxH3VideoRequest({
      prompt: '超过首尾帧限制',
      referenceImages: ['1', '2', '3'],
    })).toThrow('首帧/尾帧图片最多支持 2 张');
    expect(() => buildMiniMaxH3VideoRequest({
      prompt: '超过全能参考限制',
      referenceImages: Array.from({ length: 10 }, (_, index) => `image-${index}`),
      referenceVideos: ['video-1'],
    })).toThrow('参考图片最多支持 9 张');
  });
  it('将 MiniMax-H3 输入视频按官方 reference_video 结构写入请求', () => {
    expect(
      buildMiniMaxH3VideoRequest({
        prompt: '参考视频生成新视频',
        referenceVideos: [
          ' https://cdn.example.com/ref-1.mp4 ',
          'https://cdn.example.com/ref-2.mov',
        ],
        referenceImages: ['https://cdn.example.com/reference.png'],
      })
    ).toMatchObject({
      content: [
        { type: 'text', text: '参考视频生成新视频' },
        {
          type: 'image_url',
          role: 'reference_image',
          image_url: { url: 'https://cdn.example.com/reference.png' },
        },
        {
          type: 'video_url',
          role: 'reference_video',
          video_url: { url: 'https://cdn.example.com/ref-1.mp4' },
        },
        {
          type: 'video_url',
          role: 'reference_video',
          video_url: { url: 'https://cdn.example.com/ref-2.mov' },
        },
      ],
      ratio: 'adaptive',
    });
  });

  it('限制首尾帧和全能参考模式的官方图片数量', () => {
    expect(() =>
      buildMiniMaxH3VideoRequest({
        prompt: '超过首尾帧限制',
        referenceImages: ['1', '2', '3'],
      })
    ).toThrow('首帧/尾帧图片最多支持 2 张');

    expect(() =>
      buildMiniMaxH3VideoRequest({
        prompt: '超过全能参考限制',
        referenceImages: Array.from({ length: 10 }, (_, index) => `image-${index}`),
        referenceVideos: ['video-1'],
      })
    ).toThrow('参考图片最多支持 9 张');
  });

  it('保留 MiniMax-H3 参考视频的 2K 与显式比例', () => {
    const request = buildMiniMaxH3VideoRequest({
      prompt: '帮我重新升级成2k，其他不变',
      size: '2k',
      ratio: '9:16',
      duration: '4',
      referenceVideos: ['data:video/mp4;base64,dmlkZW8='],
    });

    expect(request).toMatchObject({
      model: 'MiniMax-H3',
      resolution: '2K',
      duration: 4,
      ratio: '9:16',
      content: [
        { type: 'text', text: '帮我重新升级成2k，其他不变' },
        {
          type: 'video_url',
          role: 'reference_video',
          video_url: { url: 'data:video/mp4;base64,dmlkZW8=' },
        },
      ],
    });
  });

  it('转换 MiniMax-H3 官方任务响应和轮询地址', () => {
    // Keep the legacy resolver for stored V1 metadata, but all new H3
    // submissions and polls are fixed to the official V2 routes.
    expect(resolveMiniMaxH3ApiVersion()).toBe('v1');
    expect(resolveMiniMaxH3ApiVersion({ api_version: 'V1' })).toBe('v1');
    expect(resolveMiniMaxH3ApiVersion({ api_version: 'invalid' })).toBe('v1');
    expect(resolveMiniMaxH3ApiVersion({ api_version: 'V2' })).toBe('v2');
    expect(resolveMiniMaxH3VideoSubmitPath()).toBe('/v2/video_generation');
    expect(resolveMiniMaxH3VideoSubmitPath({ api_version: 'v1' })).toBe(
      '/v2/video_generation'
    );
    expect(resolveVideoPollPathForModel('task/1', 'MiniMax-H3')).toBe(
      '/v2/query/video_generation/task%2F1'
    );
    expect(
      resolveVideoPollPathForModel('task/1', 'MiniMax-H3', null, {
        api_version: 'v2',
      })
    ).toBe('/v2/query/video_generation/task%2F1');
    expect(
      resolveVideoPollPathForModel('task/1', 'MiniMax-H3', null, {
        api_version: 'v1',
      })
    ).toBe('/v2/query/video_generation/task%2F1');
    expect(
      normalizeMiniMaxH3VideoResponse({
        task: {
          id: 'task/1',
          model: 'MiniMax-H3',
          status: 'succeeded',
          duration: 5,
          content: { url: 'https://cdn.example.com/video.mp4' },
        },
      })
    ).toMatchObject({
      id: 'task/1',
      status: 'completed',
      seconds: '5',
      video_url: 'https://cdn.example.com/video.mp4',
    });
    expect(
      normalizeMiniMaxH3VideoResponse({
        task: {
          id: 'task-failed',
          status: 'failed',
          error: { code: 'blocked', message: '内容不合规' },
        },
      })
    ).toMatchObject({
      id: 'task-failed',
      status: 'failed',
      error: { code: 'blocked', message: '内容不合规' },
    });
    expect(
      normalizeMiniMaxH3VideoResponse({
        task_id: 'task-cancelled',
        status: 'cancelled',
      })
    ).toMatchObject({ id: 'task-cancelled', status: 'failed' });
    expect(
      normalizeMiniMaxH3VideoResponse({
        task_id: 'task-canceled',
        status: 'canceled',
      })
    ).toMatchObject({ id: 'task-canceled', status: 'failed' });
  });
});
