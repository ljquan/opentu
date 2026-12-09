import { afterEach, describe, expect, it, vi } from 'vitest';
import { geminiImageAdapter } from '../model-adapters/default-adapters';
import { GPT_IMAGE_26_MODEL_IDS } from '../../constants/model-config';

const mocks = vi.hoisted(() => ({
  generateImage: vi.fn(),
  generateWithPolling: vi.fn(),
  extractUrlAndFormat: vi.fn(),
}));

vi.mock('../../utils/gemini-api', () => ({
  defaultGeminiClient: {
    generateImage: mocks.generateImage,
  },
}));

vi.mock('../async-image-api-service', () => ({
  asyncImageAPIService: {
    generateWithPolling: mocks.generateWithPolling,
    extractUrlAndFormat: mocks.extractUrlAndFormat,
  },
}));

vi.mock('../audio-api-service', () => ({
  audioAPIService: {},
  extractAudioGenerationResult: vi.fn(),
}));

vi.mock('../video-api-service', () => ({
  videoAPIService: {},
}));

vi.mock('../unified-cache-service', () => ({
  unifiedCacheService: {},
}));

describe('default image adapter compatibility', () => {
  describe.each(GPT_IMAGE_26_MODEL_IDS)('2.6 static controls: %s', (model) => {
    it.each([
      { quality: 'high' },
      { background: 'opaque' },
      { background: 'transparent', output_format: 'webp', output_compression: '80' },
    ])('preserves 2.6 static fields in basic mode: %j', async (params) => {
      const format = params.output_format || 'png';
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
        data: [{ url: `https://example.com/result.${format}`, width: 80, height: 40 }],
      }));
      await geminiImageAdapter.generateImage({ baseUrl: 'https://gateway.example.com/v1', fetcher }, {
        model, prompt: '图片', params,
      });
      const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
      expect(body).toMatchObject({ model, ...params,
        ...(params.output_compression ? { output_compression: 80 } : {}),
      });
      expect(fetcher).toHaveBeenCalledOnce();
      expect(mocks.generateImage).not.toHaveBeenCalled();
    });
  });
  describe.each(GPT_IMAGE_26_MODEL_IDS)('2.6 GIF controls: %s', (model) => {
    it.each(model === 'gpt-image-2.6-1k' ? ['gif'] : ['gif', 'gif_official'])(
      'forwards transparency and quality with %s without forcing a static encoding', async (output) => {
        const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
          data: [{ b64_json: gif, width: 1, height: 1 }],
        }));
        const result = await geminiImageAdapter.generateImage({ baseUrl: 'https://gateway.example.com/v1', fetcher }, {
          model, prompt: '花朵', params: {
            gpt_image_26_output: output, background: 'transparent', quality: 'high',
            output_format: 'jpeg', output_compression: '80', size: '1536x1024',
          },
        });
        const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
        expect(body).toMatchObject({ model,
          prompt: model === 'gpt-image-2.6-1k' ? '花朵\n透明图\n生成 GIF 图'
            : '花朵\nGIF 每帧画面比例：3:2\n透明图\n生成 GIF 图',
          size: model === 'gpt-image-2.6-1k' ? '1536x1024' : 'auto',
          background: 'transparent', quality: 'high',
        });
        expect(body.output_format).toBe(model === 'gpt-image-2.6-1k' ? undefined : 'gif');
        expect(body).not.toHaveProperty('output_compression');
        expect(fetcher).toHaveBeenCalledOnce();
        expect(mocks.generateImage).not.toHaveBeenCalled();
        expect(result.format).toBe('gif');
      }
    );
  });
  it.each(['gpt-image-2.6', 'gpt-image-2.6-sunburst'])('sends %s SVG through the selected provider in basic mode without dropping format fields', async (model) => {
    const svg = btoa('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"/>');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: [{ b64_json: svg, width: 80, height: 40 }] }), { status: 200 }));
    const result = await geminiImageAdapter.generateImage({ baseUrl: 'https://gateway.example.com/v1', fetcher }, {
      model, prompt: '图标', params: { gpt_image_26_output: 'svg' },
    });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0][0])).toContain('https://gateway.example.com/v1/images/generations');
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ model, output_format: 'svg', stream: false, svg: { model: 'gpt-5.5' } });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).not.toHaveProperty('response_format');
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(result.format).toBe('svg');
  });
  it.each([
    ['gpt-image-2.6-1k', '1536x1024', 'auto', '1536x1024'],
    ['gpt-image-2.6', '2048x2048', 'auto', '2048x2048'],
    ['gpt-image-2.6', '4096x4096', 'auto', '4096x4096'],
    ['gpt-image-2.6', '16x9', '2k', '2736x1536'],
    ['gpt-image-2.6', '3x4', '4k', '2480x3312'],
  ])('forwards %s ratio/size %s at %s in basic compatibility mode', async (model, size, resolution, expected) => {
    const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    mocks.generateImage.mockResolvedValue({ data: [{ b64_json: gif, width: 1, height: 1 }] });
    await geminiImageAdapter.generateImage({ baseUrl: 'https://gateway.example.com/v1' }, {
      model, prompt: '静态图', size: '1024x1024',
      params: { size, quality: '4k', resolution },
    });
    expect(mocks.generateImage).toHaveBeenCalledWith('静态图', expect.objectContaining({
      model, size: expected, quality: undefined,
      count: 1,
      ...(model === 'gpt-image-2.6-1k'
        ? { response_format: 'b64_json' }
        : { omitDefaultResponseFormat: true }),
    }));
  });

  it('keeps GPT Image 2.6 GIF bytes and batch URLs consistent in basic compatibility mode', async () => {
    const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    mocks.generateImage.mockResolvedValue({ data: [{ b64_json: gif, width: 1, height: 1 }] });
    const result = await geminiImageAdapter.generateImage({ baseUrl: 'https://gateway.example.com/v1' }, {
      model: 'gpt-image-2.6-1k', prompt: '生成 GIF 图', size: '16x9',
      params: { quality: '4k', resolution: '4k', response_format: 'url', gpt_image_26_output: 'gif' },
    });
    expect(mocks.generateImage).toHaveBeenCalledWith('生成 GIF 图', expect.objectContaining({
      model: 'gpt-image-2.6-1k', size: '16x9', quality: undefined,
      count: 1, response_format: 'b64_json',
    }));
    expect(result).toMatchObject({url: `data:image/gif;base64,${gif}`,
      urls: [`data:image/gif;base64,${gif}`], format: 'gif'});
  });
  it('forwards the canvas 8K selection with ordered references to Nano Banana 3', async () => {
    mocks.generateImage.mockResolvedValue({ data: [{ url: 'https://cdn.example.com/image.png' }] });
    const model = 'gemini-nano-banana-3';
    const refs = ['https://cdn.example.com/front.png', 'https://cdn.example.com/back.png'];
    await geminiImageAdapter.generateImage({ baseUrl: 'https://api.tu-zi.com' }, {
      model, prompt: 'edit', size: '9x16', referenceImages: refs, params: { imageSize: '8K' },
    });
    expect(mocks.generateImage).toHaveBeenCalledWith('edit', expect.objectContaining({
      model, size: '9x16', image: refs, params: { imageSize: '8K' },
    }));
  });

  afterEach(() => {
    mocks.generateImage.mockReset();
    mocks.generateWithPolling.mockReset();
    mocks.extractUrlAndFormat.mockReset();
  });

  it.each([
    'nano-banana',
    'nano-banana-2',
    'gemini-3.1-flash-image',
    'gemini-3-pro-image',
  ])(
    'preserves the exact model ID %s when forwarding image options',
    async (model) => {
      mocks.generateImage.mockResolvedValue({
        data: [{ url: 'https://example.com/result.png' }],
      });

      await geminiImageAdapter.generateImage({
        baseUrl: 'https://api.tu-zi.com/v1',
        apiKey: 'test-key',
        authType: 'bearer',
      }, {
        model,
        modelRef: { profileId: 'provider', modelId: model },
        prompt: 'Test',
        size: '16x9',
        params: model === 'nano-banana' ? {} : { quality: '2k' },
      });

      expect(mocks.generateImage).toHaveBeenCalledWith(
        'Test',
        expect.objectContaining({
          model,
          modelRef: { profileId: 'provider', modelId: model },
          size: '16x9',
          quality: model === 'nano-banana' ? undefined : '2k',
        })
      );
    }
  );

  it('keeps generic GPT image fallback on the basic compatibility request shape', async () => {
    mocks.generateImage.mockResolvedValue({
      data: [
        {
          url: 'https://example.com/basic.png',
        },
      ],
    });

    const result = await geminiImageAdapter.generateImage(
      {
        baseUrl: 'https://gateway.example.com/v1',
        apiKey: 'test-key',
        authType: 'bearer',
        requestId: 'task-image-1',
      },
      {
        model: 'gpt-image-2',
        prompt: 'Draw a clean product photo',
        size: '1024x1024',
        referenceImages: ['data:image/png;base64,abc123'],
        params: {
          resolution: '4k',
          quality: 'high',
          n: 2,
        },
      }
    );

    expect(mocks.generateImage).toHaveBeenCalledWith(
      'Draw a clean product photo',
      {
        size: '1024x1024',
        image: ['data:image/png;base64,abc123'],
        quality: '4k',
        count: 2,
        model: 'gpt-image-2',
        modelRef: null,
        omitDefaultResponseFormat: true,
        requestId: 'task-image-1',
      }
    );
    expect(result).toMatchObject({
      url: 'https://example.com/basic.png',
      format: 'png',
    });
  });

  it('defaults GPT Image 2 generic fallback quality to 1k when resolution is unset', async () => {
    mocks.generateImage.mockResolvedValue({
      data: [
        {
          url: 'https://example.com/basic.png',
        },
      ],
    });

    await geminiImageAdapter.generateImage(
      {
        baseUrl: 'https://gateway.example.com/v1',
        apiKey: 'test-key',
        authType: 'bearer',
      },
      {
        model: 'gpt-image-2',
        prompt: 'Draw a clean product photo',
        size: '16x9',
        params: {
          quality: 'high',
        },
      }
    );

    expect(mocks.generateImage).toHaveBeenCalledWith(
      'Draw a clean product photo',
      expect.objectContaining({
        quality: '1k',
      })
    );
  });

  it('forwards the formal submission callback to the basic image client', async () => {
    const onSubmissionAttempt = vi.fn();
    mocks.generateImage.mockResolvedValue({
      data: [{ url: 'https://example.com/basic.png' }],
    });

    await geminiImageAdapter.generateImage(
      {
        baseUrl: 'https://api.tu-zi.com/v1',
        apiKey: 'test-key',
        authType: 'bearer',
        requestId: 'task-image-submit-1',
        onSubmissionAttempt,
      },
      {
        model: 'gpt-image-2',
        prompt: 'Draw a clean product photo',
      }
    );

    expect(mocks.generateImage).toHaveBeenCalledWith(
      'Draw a clean product photo',
      expect.objectContaining({ onSubmissionAttempt })
    );
  });

  it('uses async image polling when provider binding comes from pricing async-image endpoint', async () => {
    const onSubmissionAttempt = vi.fn();
    mocks.generateWithPolling.mockResolvedValue({
      id: 'task-1',
      status: 'completed',
      video_url: 'https://example.com/async.png',
    });
    mocks.extractUrlAndFormat.mockReturnValue({
      url: 'https://example.com/async.png',
      format: 'png',
    });

    const result = await geminiImageAdapter.generateImage(
      {
        baseUrl: 'https://gateway.example.com/v1',
        apiKey: 'test-key',
        authType: 'bearer',
        requestId: 'task-image-async-1',
        onSubmissionAttempt,
        binding: {
          id: 'binding',
          profileId: 'provider',
          modelId: 'gpt-image-1-vip',
          operation: 'image',
          protocol: 'openai.async.media',
          requestSchema: 'openai.async.image.form',
          responseSchema: 'openai.async.task',
          submitPath: '/videos',
          pollPathTemplate: '/videos/{taskId}',
          priority: 700,
          confidence: 'medium',
          source: 'discovered',
        },
      },
      {
        model: 'gpt-image-1-vip',
        modelRef: {
          profileId: 'provider',
          modelId: 'gpt-image-1-vip',
        },
        prompt: 'Draw async',
        size: '1:1',
        referenceImages: ['data:image/png;base64,abc123'],
        maskImage: 'data:image/png;base64,mask123',
      }
    );

    expect(mocks.generateWithPolling).toHaveBeenCalledWith(
      {
        model: 'gpt-image-1-vip',
        modelRef: {
          profileId: 'provider',
          modelId: 'gpt-image-1-vip',
        },
        prompt: 'Draw async',
        size: '1:1',
        referenceImages: ['data:image/png;base64,abc123'],
        maskImage: 'data:image/png;base64,mask123',
      },
      expect.objectContaining({
        interval: 5000,
        requestId: 'task-image-async-1',
        onSubmissionAttempt,
      })
    );
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      url: 'https://example.com/async.png',
      format: 'png',
    });
  });
});
