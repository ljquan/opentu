import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateImageDirect, normalizeAspectRatio, sendChatWithGemini } from './services';

const mocks = vi.hoisted(() => ({
  callApiWithRetry: vi.fn(),
  callGoogleGenerateContentRaw: vi.fn(),
  providerTransportSend: vi.fn(),
  readProviderResponseJson: vi.fn(),
  readProviderResponseText: vi.fn(),
}));

vi.mock('./apiCalls', () => ({
  callApiWithRetry: mocks.callApiWithRetry,
  callApiStreamRaw: vi.fn(),
  callGoogleGenerateContentRaw: mocks.callGoogleGenerateContentRaw,
  callVideoApiStreamRaw: vi.fn(),
}));

vi.mock('../settings-manager', () => ({
  resolveInvocationRoute: vi.fn(() => ({
    apiKey: 'secret',
    baseUrl: 'https://api.example.com',
    modelId: 'text-model',
    providerType: 'custom',
  })),
  settingsManager: {
    waitForInitialization: vi.fn(async () => undefined),
  },
}));

vi.mock('../../services/provider-routing', () => ({
  providerTransport: { send: (...args: unknown[]) => mocks.providerTransportSend(...args) },
  readProviderResponseJson: (...args: unknown[]) => mocks.readProviderResponseJson(...args),
  readProviderResponseText: (...args: unknown[]) => mocks.readProviderResponseText(...args),
  resolveInvocationPlanFromRoute: vi.fn(() => null),
}));

vi.mock('./auth', () => ({
  validateAndEnsureConfig: vi.fn(async (config) => config),
}));

vi.mock('../../services/media-executor/llm-api-logger', () => ({
  startLLMApiLog: vi.fn(() => 'log-1'),
  completeLLMApiLog: vi.fn(),
  failLLMApiLog: vi.fn(),
}));

describe('Seedream Flash native image calls', () => {
  const modelName = 'doubao-seedream-5-0-flash-260915';
  const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'test-key', modelName };
  beforeEach(() => {
    mocks.providerTransportSend.mockReset();
    mocks.readProviderResponseJson.mockImplementation((response: Response) => response.json());
    mocks.providerTransportSend.mockResolvedValue(new Response(JSON.stringify({ data: [{ url: 'https://cdn.example.com/flash.png', size: '832x1248', output_format: 'png' }] })));
  });
  it('uses the same strict Flash adapter instead of the generic native request builder', async () => {
    const result = await generateImageDirect('A cup', { size: '1.5K', quality: '4k',
      image: 'https://cdn.example.com/reference.png', params: { watermark: 'false', optimize_prompt_mode: 'standard' } }, modelName, undefined, config);
    expect(mocks.providerTransportSend).toHaveBeenCalledTimes(1);
    const [provider, transport] = mocks.providerTransportSend.mock.calls[0];
    expect(provider.baseUrl).toBe(config.baseUrl);
    expect(transport).toMatchObject({ path: '/api/v3/images/generations', baseUrlStrategy: 'trim-v1' });
    expect(JSON.parse(transport.body)).toEqual({ model: modelName, prompt: 'A cup', size: '1.5K', response_format: 'url',
      output_format: 'png', background: 'opaque', watermark: false, image: 'https://cdn.example.com/reference.png', optimize_prompt_options: { mode: 'standard' } });
    expect(result.data[0].size).toBe('832x1248');
  });
  it('normalizes an unset native size to the Flash product default', async () => {
    await generateImageDirect('A cup', { size: 'auto' }, modelName, undefined, config);
    expect(JSON.parse(mocks.providerTransportSend.mock.calls[0][1].body).size).toBe('1K');
  });
});

describe('normalizeAspectRatio', () => {
  it('preserves canonical Gemini aspect ratio enums', () => {
    expect(normalizeAspectRatio('21x9')).toBe('21:9');
    expect(normalizeAspectRatio('16x9')).toBe('16:9');
    expect(normalizeAspectRatio('9x16')).toBe('9:16');
  });

  it('normalizes pixel sizes to reduced aspect ratios', () => {
    expect(normalizeAspectRatio('1280x720')).toBe('16:9');
    expect(normalizeAspectRatio('1024x1792')).toBe('4:7');
  });

  it('returns ratio strings as-is', () => {
    expect(normalizeAspectRatio('21:9')).toBe('21:9');
    expect(normalizeAspectRatio('auto')).toBeUndefined();
  });
});

describe('Nano Banana 2.1 generateContent', () => {
  const config = {
    baseUrl: 'https://api.tu-zi.com/v1', apiKey: 'test-key',
    modelName: 'gemini-nano-banana-2.1', protocol: 'google.generateContent' as const,
  };
  beforeEach(() => {
    mocks.callGoogleGenerateContentRaw.mockReset();
    mocks.providerTransportSend.mockReset();
    mocks.readProviderResponseJson.mockReset();
    mocks.readProviderResponseText.mockReset();
    mocks.callGoogleGenerateContentRaw.mockResolvedValue({
      choices: [{ message: { content: 'https://example.com/final.jpg' } }],
    });
    mocks.providerTransportSend.mockResolvedValue(
      new Response(JSON.stringify({ data: [{ url: 'https://example.com/final.jpg' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    mocks.readProviderResponseJson.mockImplementation((response: Response) => response.json());
    mocks.readProviderResponseText.mockImplementation((response: Response) => response.text());
  });

  it('rejects an invalid Nano Banana 3 tier or too many references before submission', async () => {
    const name = 'gemini-nano-banana-3';
    for (const [options, message] of [
      [{ params: { imageSize: '16K' } }, '分辨率'],
      [{ image: Array(15).fill('https://example.com/ref.png') }, '14'],
    ] as const) {
      await expect(generateImageDirect('edit', options, name, undefined, { ...config, modelName: name })).rejects.toThrow(message);
    }
    expect(mocks.callGoogleGenerateContentRaw).not.toHaveBeenCalled();
  });

  it('forwards 14 references, resolution, extreme ratio and Thinking', async () => {
    const images = Array.from({ length: 14 }, (_, i) => `https://example.com/ref-${i}.png`);
    const result = await generateImageDirect('edit', {
      image: images, size: '1x8', quality: '4k', thinking: 'high',
    }, config.modelName, undefined, config);
    const [, messages, options] = mocks.callGoogleGenerateContentRaw.mock.calls[0];
    expect(messages[0].content).toHaveLength(15);
    expect(options.generationConfig).toEqual({
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '1:8', imageSize: '4K' },
      thinkingConfig: { thinkingLevel: 'high' },
    });
    expect(result.data).toEqual([{ url: 'https://example.com/final.jpg' }]);
  });

  it('defaults to medium Thinking and 1K, omitting auto aspect ratio', async () => {
    await generateImageDirect('draw', { size: 'auto' }, config.modelName, undefined, config);
    expect(mocks.callGoogleGenerateContentRaw.mock.calls[0][2].generationConfig).toEqual({
      responseModalities: ['IMAGE'], imageConfig: { imageSize: '1K' },
      thinkingConfig: { thinkingLevel: 'medium' },
    });
  });

  it.each([
    ['gemini-3.1-flash-image-preview-2k', '2K'],
    ['gemini-3.1-flash-image-preview-4k', '4K'],
    ['gemini-3-pro-image-preview-4k-vip', '4K'],
  ])('preserves the fixed resolution encoded by %s', async (modelName, imageSize) => {
    await generateImageDirect(
      'draw',
      { size: '1x1' },
      modelName,
      undefined,
      { ...config, modelName }
    );

    expect(mocks.callGoogleGenerateContentRaw.mock.calls[0][2].generationConfig)
      .toMatchObject({ imageConfig: { imageSize } });
  });

  it('prefers an explicit resolution over the model suffix', async () => {
    await generateImageDirect(
      'draw',
      { size: 'auto', quality: '2k' },
      'gemini-3.1-flash-image-preview-4k',
      undefined,
      { ...config, modelName: 'gemini-3.1-flash-image-preview-4k' }
    );

    expect(mocks.callGoogleGenerateContentRaw.mock.calls[0][2].generationConfig)
      .toMatchObject({ imageConfig: { imageSize: '2K' } });
  });

  it.each([
    ['gemini-3.1-flash-image-preview-2k', '2k'],
    ['gemini-3.1-flash-image-preview-4k', '4k'],
    ['gemini-3-pro-image-preview-4k-vip', '4k'],
  ])('sends fixed %s quality through /images/generations', async (modelName, quality) => {
    await generateImageDirect(
      'draw',
      { size: '1x1' },
      modelName,
      undefined,
      {
        ...config,
        modelName,
        protocol: 'openai.images.generations',
        providerType: 'openai-compatible',
        binding: { submitPath: '/images/generations' },
      }
    );

    const request = mocks.providerTransportSend.mock.calls[0][1];
    expect(JSON.parse(request.body)).toMatchObject({
      model: modelName,
      quality,
    });
    expect(JSON.parse(request.body).size).toBe(
      quality === '2k' ? '2048x2048' : '4096x4096'
    );
  });

  it('maps a selected ratio to the selected Nano quality tier', async () => {
    await generateImageDirect(
      'draw',
      { size: '16x9', quality: '4k' },
      'gemini-3.1-flash-image-preview',
      undefined,
      {
        ...config,
        modelName: 'gemini-3.1-flash-image-preview',
        protocol: 'openai.images.generations',
        providerType: 'openai-compatible',
        binding: { submitPath: '/images/generations' },
      }
    );

    const request = mocks.providerTransportSend.mock.calls[0][1];
    expect(JSON.parse(request.body)).toMatchObject({
      size: '3840x2160',
      quality: '4k',
    });
  });

  it.each(['1k', '2k', '4k'] as const)(
    'preserves explicit %s with a reference image and fixed aspect ratio',
    async (quality) => {
      const modelName = 'gemini-3.1-flash-image-preview';
      await generateImageDirect('edit', {
        size: '16x9', quality, image: ['data:image/jpeg;base64,AAAA'],
      }, modelName, undefined, { ...config, modelName });

      const [, messages, options] = mocks.callGoogleGenerateContentRaw.mock.calls[0];
      expect(messages[0].content[1]).toEqual({
        type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' },
      });
      expect(options.generationConfig).toEqual({
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: '16:9', imageSize: quality.toUpperCase() },
      });
    }
  );

  it('keeps unsuffixed Gemini models at their provider default when quality is unset', async () => {
    const modelName = 'gemini-3.1-flash-image-preview';
    await generateImageDirect('draw', { size: 'auto' }, modelName,
      undefined, { ...config, modelName });

    expect(mocks.callGoogleGenerateContentRaw.mock.calls[0][2].generationConfig)
      .toEqual({ responseModalities: ['IMAGE'], imageConfig: {} });
  });

  it('rejects excess references and unsupported parameters before submission', async () => {
    await expect(generateImageDirect('edit', {
      image: Array(15).fill('https://example.com/ref.png'),
    }, config.modelName, undefined, config)).rejects.toThrow('14');
    await expect(generateImageDirect('draw', {
      quality: '512' as '1k',
    }, config.modelName, undefined, config)).rejects.toThrow('分辨率');
    await expect(generateImageDirect('draw', {
      thinking: 'low' as 'minimal',
    }, config.modelName, undefined, config)).rejects.toThrow('Thinking');
    expect(mocks.callGoogleGenerateContentRaw).not.toHaveBeenCalled();
  });

  it('preserves inline JPEG MIME and keeps Thinking out of older models', async () => {
    mocks.callGoogleGenerateContentRaw.mockResolvedValue({
      choices: [{ message: { content: 'data:image/jpeg;base64,AAAA' } }],
    });
    const result = await generateImageDirect('draw', { thinking: 'high' },
      'gemini-3.1-flash-image-preview', undefined, config);
    expect(result.data[0].url).toBe('data:image/jpeg;base64,AAAA');
    expect(mocks.callGoogleGenerateContentRaw.mock.calls[0][2].generationConfig)
      .not.toHaveProperty('thinkingConfig');
  });
});

describe('sendChatWithGemini', () => {
  beforeEach(() => {
    mocks.callApiWithRetry.mockReset();
    mocks.callApiWithRetry.mockResolvedValue({
      choices: [
        {
          message: { role: 'assistant', content: '{"title":"outline"}' },
        },
      ],
    });
  });

  it('forwards AbortSignal to non-stream text requests', async () => {
    const controller = new AbortController();
    const messages = [
      {
        role: 'user' as const,
        content: [{ type: 'text' as const, text: 'build a PPT outline' }],
      },
    ];

    await sendChatWithGemini(
      messages,
      undefined,
      controller.signal,
      'text-model'
    );

    expect(mocks.callApiWithRetry).toHaveBeenCalledWith(
      expect.any(Object),
      messages,
      controller.signal
    );
  });
});
