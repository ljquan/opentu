// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getStaticModelConfig } from '../../constants/model-config';
import { inferBindingsForProviderModel } from '../../services/provider-routing/binding-inference';
import {
  callApiRaw,
  callApiWithRetry,
  callApiStreamRaw,
  callGoogleGenerateContentRaw,
  normalizeGoogleImageResponse,
} from './apiCalls';

const { sendMock, analyticsMock, getCachedBlobMock } = vi.hoisted(() => ({
  sendMock: vi.fn(),
  getCachedBlobMock: vi.fn(),
  analyticsMock: {
    trackAPICallStart: vi.fn(),
    trackAPICallSuccess: vi.fn(),
    trackAPICallFailure: vi.fn(),
  },
}));

vi.mock('../../services/unified-cache-service', () => ({
  unifiedCacheService: {
    getCachedBlob: (...args: unknown[]) => getCachedBlobMock(...args),
  },
}));

vi.mock('../../services/provider-routing', () => ({
  providerTransport: {
    send: (...args: unknown[]) => sendMock(...args),
  },
  readProviderResponseJson: <T>(response: Response) =>
    response.json() as Promise<T>,
  readProviderResponseText: (response: Response) => response.text(),
}));

vi.mock('../umami-analytics', () => ({
  analytics: analyticsMock,
  getProviderEndpointAnalytics: (baseUrl?: string | null) => {
    if (!baseUrl) return null;
    const url = new URL(baseUrl);
    return {
      origin: url.origin,
      host: url.host,
      protocol: url.protocol.replace(':', ''),
    };
  },
}));

describe('callGoogleGenerateContentRaw', () => {
  beforeEach(() => {
    sendMock.mockReset();
    analyticsMock.trackAPICallStart.mockReset();
    analyticsMock.trackAPICallSuccess.mockReset();
    analyticsMock.trackAPICallFailure.mockReset();
    getCachedBlobMock.mockReset();

    sendMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: 'ok' }],
              },
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
          },
        }
      )
    );
  });

  it.each([
    { size: 'auto', tier: undefined, expectedSize: '1K' },
    { size: '1x8', tier: '2K', expectedSize: '2K' },
    { size: '16x9', tier: '4K', expectedSize: '4K' },
    { size: '9x16', tier: '8K', expectedSize: '8K' },
  ])('serializes a complete Nano Banana 3 request at $expectedSize', async ({ size, tier, expectedSize }) => {
    const { generateImageDirect } = await import('./services');
    const modelName = 'gemini-nano-banana-3';
    const profile = { id: 'tuzi', name: 'Tuzi', providerType: 'openai-compatible' as const,
      apiKey: 'test-key', baseUrl: 'https://api.tu-zi.com/v1', authType: 'bearer' as const };
    const model = getStaticModelConfig(modelName);
    if (!model) throw new Error('Missing Nano Banana 3 catalog entry');
    const [binding] = inferBindingsForProviderModel(profile, model);
    const config = { ...profile, modelName, protocol: binding.protocol, binding };
    const refs = tier ? ['AAAA', 'BBBB'].map(data => 'data:image/jpeg;base64,' + data) : [];
    sendMock.mockResolvedValue(Response.json({ candidates: [{ content: { parts: [
      { thought: true, inlineData: { mimeType: 'image/png', data: 'THOUGHT' } },
      { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
    ] } }] }));
    const result = await generateImageDirect('draw', {
      size, params: { imageSize: tier }, image: refs,
    }, modelName, undefined, config);
    const [provider, req] = sendMock.mock.calls[0];
    expect(provider.authType).toBe('bearer');
    expect(req.path).toBe('/v1beta/models/gemini-nano-banana-3:generateContent');
    expect(req.maxSuccessResponseBytes).toBe(256 * 1024 * 1024);
    const body = JSON.parse(req.body);
    expect(body.contents[0].parts).toEqual([{ text: 'draw' }, ...refs.map(url => ({
      inline_data: { mime_type: 'image/jpeg', data: url.split(',')[1] },
    }))]);
    expect(body.generationConfig).toEqual({
      responseModalities: ['IMAGE'],
      imageConfig: { imageSize: expectedSize, ...(tier ? { aspectRatio: size.replace('x', ':') } : {}) },
    });
    expect(result.data).toEqual([{ b64_json: 'AAAA', url: 'data:image/png;base64,AAAA' }]);
  });

  describe('Nano Banana 3 native controls', () => {
    const modelName = 'gemini-nano-banana-3';
    const image = 'data:image/jpeg;base64,AAAA';
    const gateway = 'https://cwcw.space/v1';
    const tuzi = 'https://api.tu-zi.com/v1';
    async function submit(baseUrl: string, params: Record<string, unknown>, options: {
      image?: string[]; maskImage?: string; size?: string; prompt?: string;
    } = {}) {
      const { generateImageDirect } = await import('./services');
      const profile = { id: 'custom-group', name: 'QA', providerType: 'openai-compatible' as const,
        apiKey: 'test-key', baseUrl, authType: 'bearer' as const };
      const [binding] = inferBindingsForProviderModel(profile, getStaticModelConfig(modelName)!);
      return generateImageDirect(options.prompt ?? 'draw', { params, ...options }, modelName, undefined,
        { ...profile, modelName, binding, protocol: binding.protocol });
    }
    function respond(parts: unknown[]) {
      sendMock.mockImplementation(async () => Response.json({ candidates: [{ content: { parts } }] }));
    }
    function body() { return JSON.parse(sendMock.mock.lastCall![1].body); }
    it.each([gateway, tuzi])('keeps 8K transparent output and its larger response limit on %s', async (base) => {
      respond([{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }]);
      const result = await submit(base, {
        imageSize: '8K', bananaBackground: 'TRANSPARENT',
      });

      expect(body().generationConfig.imageConfig).toEqual({
        imageSize: '8K', background: 'TRANSPARENT',
      });
      expect(sendMock.mock.lastCall![1].maxSuccessResponseBytes).toBe(256 * 1024 * 1024);
      expect(result.data[0].url).toBe('data:image/png;base64,AAAA');
    });
    it.each([
      ['web', {}], ['image', { searchTypes: { imageSearch: {} } }],
      ['web_image', { searchTypes: { webSearch: {}, imageSearch: {} } }],
    ])('serializes %s search at the top level on the selected group', async (search, googleSearch) => {
      respond([{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }]);
      await submit('https://gwgw.space/v1', { bananaSearch: search, bananaThinking: 'MINIMAL', bananaBackground: 'TRANSPARENT' });
      expect(sendMock.mock.lastCall![0].baseUrl).toBe('https://gwgw.space/v1');
      expect(body()).toMatchObject({ tools: [{ googleSearch }], generationConfig: {
        imageConfig: { background: 'TRANSPARENT', imageSize: '1K' }, thinkingConfig: { thinkingLevel: 'MINIMAL' } } });
      expect(body().generationConfig).not.toHaveProperty('tools');
    });
    it.each([gateway, tuzi])('sends only the original image and target for promptless upscale on %s', async base => {
      respond([{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }]);
      await submit(base, { bananaOperation: 'UPSCALE' }, { image: [image], size: 'auto', prompt: '' });
      expect(body().generationConfig.imageConfig).toEqual({ task: 'UPSCALE', imageSize: '2K' });
      expect(body().contents[0].parts).toEqual([{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }]);
    });
    it('checks original pixels for 8K upscale including a panoramic 2K source', async () => {
      class FakeImage {
        naturalWidth = 2816;
        naturalHeight = 352;
        onload?: () => void;
        set src(_: string) { this.onload?.(); }
      }
      vi.stubGlobal('Image', FakeImage);
      try {
        await expect(submit(gateway, { bananaOperation: 'UPSCALE', imageSize: '8K' }, { image: [image] })).rejects.toThrow('2K');
        expect(sendMock).not.toHaveBeenCalled();
        vi.stubGlobal('Image', class extends FakeImage { naturalWidth = 5632; naturalHeight = 704; });
        respond([{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }]);
        await submit(gateway, { bananaOperation: 'UPSCALE', imageSize: '8K' }, { image: [image] });
        expect(body().generationConfig.imageConfig).toEqual({ imageSize: '8K', task: 'UPSCALE' });
      } finally { vi.unstubAllGlobals(); }
    });
    it('keeps interleaved links and inline layers, MIME and order and ignores prose and thoughts', async () => {
      const url = 'https://cdn.example/background';
      respond([{ text: 'source https://example.org/credits' }, { thought: true, inlineData: { data: 'THOUGHT' } },
        { fileData: { fileUri: url, mimeType: 'image/jpeg' } }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
        { fileData: { fileUri: 'https://cdn.example/last', mimeType: 'image/png' } },
        { inlineData: { mimeType: 'audio/mpeg', data: 'AAAA' } }]);
      const result = await submit(gateway, { bananaOperation: 'RASTER_LAYERS' }, { image: [image], prompt: '分出招牌' });
      expect(body().generationConfig.imageConfig).toEqual({ imageSize: '1K' });
      expect(body().contents[0].parts[0].text).toContain('分出招牌');
      expect(result.data).toEqual([{ url, mime_type: 'image/jpeg' }, { url: 'data:image/png;base64,AAAA', b64_json: 'AAAA' },
        { url: 'https://cdn.example/last', mime_type: 'image/png' }]);
    });
    it('delivers every layer and its file type through the selected native adapter', async () => {
      const { geminiImageAdapter } = await import('../../services/model-adapters/default-adapters');
      const profile = { id: 'gw-edit', name: 'GW', providerType: 'openai-compatible' as const,
        baseUrl: gateway, authType: 'bearer' as const, apiKey: 'test' };
      const [binding] = inferBindingsForProviderModel(profile, getStaticModelConfig(modelName)!);
      const first = 'https://cdn.example/layer?id=0';
      respond([{ fileData: { fileUri: first, mimeType: 'image/jpeg' } }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }]);
      const output = await geminiImageAdapter.generateImage({ ...profile, binding,
        provider: { ...profile, profileId: profile.id, profileName: profile.name } }, {
        model: modelName, modelRef: { profileId: profile.id, modelId: modelName }, size: 'auto',
        prompt: '分出招牌', referenceImages: [image], params: { bananaOperation: 'RASTER_LAYERS', imageSize: '2K' },
      });
      expect(sendMock.mock.lastCall![0]).toMatchObject({ profileId: 'gw-edit', baseUrl: gateway });
      expect(body().generationConfig.imageConfig).toEqual({ imageSize: '2K' });
      expect(output).toMatchObject({ url: first, urls: [first, 'data:image/png;base64,AAAA'], formats: ['jpg', 'png'], format: 'jpg' });
    });
    it('blocks replay when the previously selected group would be replaced', async () => {
      const { generateImageDirect } = await import('./services');
      await expect(generateImageDirect('draw', { modelRef: { profileId: 'missing-group', modelId: modelName },
        params: { bananaBackground: 'OPAQUE' } }, modelName, undefined, {
        baseUrl: tuzi, apiKey: 'test', protocol: 'google.generateContent', modelName,
      })).rejects.toThrow('原供应商分组不可用');
      expect(sendMock).not.toHaveBeenCalled();
    });
    it('uses Tuzi image metadata for the original and mask', async () => {
      respond([{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }]);
      await submit(tuzi, { bananaBackground: 'OPAQUE' }, { image: [image], maskImage: 'data:image/png;base64,BBBB' });
      expect(body().contents[0].parts.slice(1)).toEqual([
        { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' }, imageMetadata: { referenceType: 'BASE_IMAGE' } },
        { inlineData: { mimeType: 'image/png', data: 'BBBB' }, imageMetadata: { referenceType: 'MASK' } },
      ]);
    });
    it('delivers validated SVG text and rejects unsafe or empty output', async () => {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg"><g><text>图层</text></g></svg>';
      respond([{ thought: true, text: 'draft' }, { text: '```svg\n' + svg + '\n```' }]);
      const request = () => submit(tuzi, { bananaOperation: 'SVG_LAYERING' }, { image: [image] });
      const result = await request();
      expect(body().generationConfig).toEqual({ responseModalities: ['TEXT', 'IMAGE'], imageConfig: { task: 'SVG_LAYERING', imageSize: '1K' } });
      expect(Buffer.from(result.data[0].url.split(',')[1], 'base64').toString()).toBe(svg);
      respond([{ text: svg.replace('<g>', '<script/> <g>') }]);
      await expect(request()).rejects.toThrow('script');
      respond([{ text: 'https://example.org/credits' }]);
      await expect(submit(gateway, {})).rejects.toThrow('未返回最终图片');
    });
    it('loads mixed cached media again on retry, keeping order, actual MIME and per-video timestamps', async () => {
      const files = [
        { url: '/__aitu_cache__/banana-media/v', name: 'a.mov', afterImages: 0, startOffset: '0', endOffset: '2.5', fps: '1' },
        { url: '/__aitu_cache__/banana-media/p', name: 'b.pdf' },
      ];
      getCachedBlobMock.mockImplementation(async (url: string) => url === files[0].url
        ? new Blob(['vid'], { type: 'video/quicktime' }) : new Blob(['pdf'], { type: 'application/pdf' }));
      respond([{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }]);
      for (let attempt = 0; attempt < 2; attempt++) {
        await submit(gateway, { bananaMedia: JSON.stringify(files) }, { image: [image] });
        expect(body().contents[0].parts.slice(1)).toEqual([
          { inlineData: { mimeType: 'video/quicktime', data: btoa('vid') }, videoMetadata: { startOffset: '0s', endOffset: '2.5s', fps: 1 } },
          { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } },
          { inlineData: { mimeType: 'application/pdf', data: btoa('pdf') } },
        ]);
      }
      expect(getCachedBlobMock).toHaveBeenCalledTimes(4);
      for (const item of files) expect(getCachedBlobMock).toHaveBeenCalledWith(item.url, { allowNetwork: false });
      await submit(tuzi, { bananaMedia: [{ url: files[0].url, name: 'a.mov' }] });
      expect(body().contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'video/quicktime', data: btoa('vid') } });
    });
    it('rejects unsupported channels, invalid controls and incompatible sources before any POST', async () => {
      const file = { url: '/__aitu_cache__/banana-media/v', name: 'video' };
      const cases = [
        submit(tuzi, { bananaThinking: 'HIGH' }), submit(tuzi, { bananaSearch: 'image' }),
        submit(gateway, { bananaOperation: 'SVG_LAYERING' }, { image: [image] }),
        submit(gateway, {}, { image: [image], maskImage: image }),
        submit(gateway, { bananaThinking: 'LOW' }), submit(gateway, { bananaSearch: 'invalid' }),
        submit(gateway, { bananaOperation: 'UPSCALE' }), submit(gateway, { bananaOperation: 'UPSCALE' }, { image: [image, image] }),
        submit(gateway, { bananaOperation: 'UPSCALE', imageSize: '1K' }, { image: [image] }),
        submit(gateway, { bananaOperation: 'UPSCALE' }, { image: [image], size: '16x9' }),
        submit(gateway, { bananaMedia: [file] }, { image: Array(14).fill(image) }),
      ];
      expect((await Promise.allSettled(cases)).every(r => r.status === 'rejected')).toBe(true);
      getCachedBlobMock.mockResolvedValue(null);
      await expect(submit(gateway, { bananaMedia: [file] })).rejects.toThrow('找不到');
      getCachedBlobMock.mockResolvedValue(new Blob(['a'], { type: 'audio/mpeg' }));
      await expect(submit(gateway, { bananaMedia: [file] })).rejects.toThrow('类型');
      getCachedBlobMock.mockResolvedValue(new Blob(['a'], { type: 'application/pdf' }));
      await expect(submit(tuzi, { bananaMedia: [file] })).rejects.toThrow('类型');
      getCachedBlobMock.mockResolvedValue(new Blob(['a'], { type: 'video/mp4' }));
      await expect(submit(tuzi, { bananaMedia: [{ ...file, fps: '2' }] })).rejects.toThrow('片段');
      await expect(submit(gateway, { bananaMedia: [{ ...file, endOffset: '2', startOffset: '3' }] })).rejects.toThrow('结束');
      getCachedBlobMock.mockResolvedValueOnce(new Blob(['a'], { type: 'video/mp4' })).mockResolvedValueOnce({ size: 50 * 1024 * 1024, type: 'application/pdf' });
      await expect(submit(gateway, { bananaMedia: [file, file] })).rejects.toThrow('50 MB');
      expect(sendMock).not.toHaveBeenCalled();
    });
  });

  it.each(['2K', '4K'])('serializes %s without dropping the image resolution tier', async (imageSize) => {
    const modelName = `gemini-3.1-flash-image-preview-${imageSize.toLowerCase()}`;
    await callGoogleGenerateContentRaw({
      apiKey: 'test-key', baseUrl: 'https://api.tu-zi.com/v1',
      modelName, protocol: 'google.generateContent', authType: 'bearer',
    }, [{ role: 'user', content: [{ type: 'text', text: 'draw' }] }], {
      stream: false,
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { imageSize } },
    });

    const [, request] = sendMock.mock.calls[0];
    expect(request.path).toContain(`/models/${modelName}:generateContent`);
    expect(JSON.parse(request.body).generationConfig).toEqual({
      responseModalities: ['IMAGE'], imageConfig: { imageSize },
    });
  });

  it('maps Nano Banana 2.1 references and excludes thought images from final output', async () => {
    sendMock.mockResolvedValue(Response.json({ candidates: [{ content: { parts: [
      { thought: true, inlineData: { mimeType: 'image/png', data: 'THOUGHT' } },
      { fileData: { mimeType: 'image/jpeg', fileUri: 'https://result.example/final.jpg' } },
      { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } },
    ] } }] }));
    const result = await callGoogleGenerateContentRaw({
      apiKey: 'test-key', baseUrl: 'https://api.tu-zi.com/v1',
      modelName: 'gemini-nano-banana-2.1', protocol: 'google.generateContent', authType: 'bearer',
      binding: {
        id: 'nb21', profileId: 'tuzi', modelId: 'gemini-nano-banana-2.1', operation: 'image',
        protocol: 'google.generateContent', requestSchema: 'google.generate-content.image-inline',
        responseSchema: 'google.generate-content.parts', submitPath: '/v1beta/models/{model}:generateContent',
        baseUrlStrategy: 'trim-v1', priority: 480, confidence: 'high', source: 'template',
      },
    }, [{ role: 'user', content: [
      { type: 'text', text: 'edit' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
    ] }], { stream: false, generationConfig: {
      responseModalities: ['IMAGE'], imageConfig: { imageSize: '2K' }, thinkingConfig: { thinkingLevel: 'medium' },
    } });
    const [provider, request] = sendMock.mock.calls[0];
    expect(provider.authType).toBe('bearer');
    expect(request.path).toBe('/v1beta/models/gemini-nano-banana-2.1:generateContent');
    expect(request).not.toHaveProperty('maxSuccessResponseBytes');
    expect(request.baseUrlStrategy).toBe('trim-v1');
    expect(JSON.parse(request.body)).toMatchObject({
      contents: [{ parts: [{ text: 'edit' }, { inline_data: { mime_type: 'image/jpeg', data: 'AAAA' } }] }],
      generationConfig: { thinkingConfig: { thinkingLevel: 'medium' } },
    });
    expect(result.choices[0].message.content).toBe('https://result.example/final.jpg\ndata:image/jpeg;base64,AAAA');
    expect(normalizeGoogleImageResponse({ candidates: [{ content: { parts: [
      { thought: true, inlineData: { data: 'THOUGHT' } }, { inlineData: { data: 'AAAA' } },
    ] } }] }).data).toEqual([{ b64_json: 'AAAA', mime_type: 'image/png' }]);
  });

  describe('image reference MIME normalization', () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK1sAAAAASUVORK5CYII=';
    const config = {
      apiKey: 'test-key',
      baseUrl: 'https://api.tu-zi.com/v1',
      modelName: 'gemini-nano-banana-2.1',
      protocol: 'google.generateContent' as const,
      authType: 'bearer' as const,
    };
    const submit = (urls: string[]) => callGoogleGenerateContentRaw(config, [{
      role: 'user',
      content: [
        { type: 'text', text: 'Combine these references' },
        ...urls.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
      ],
    }], { stream: false, generationConfig: { responseModalities: ['IMAGE'] } });
    const requestParts = () => JSON.parse(sendMock.mock.calls[0][1].body).contents[0].parts;
    const pngBytes = () => Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0));

    afterEach(() => vi.unstubAllGlobals());

    it('repairs a binary MIME second reference without changing bytes or order', async () => {
      const jpeg = '/9j/4A==';
      await submit([
        `data:image/jpeg;base64,${jpeg}`,
        `data:application/octet-stream;base64,${png}`,
      ]);
      expect(requestParts()).toEqual([
        { text: 'Combine these references' },
        { inline_data: { mime_type: 'image/jpeg', data: jpeg } },
        { inline_data: { mime_type: 'image/png', data: png } },
      ]);
    });

    it.each([
      ['JPEG', [0xff, 0xd8, 0xff, 0xe0], 'image/jpeg'],
      ['GIF', Array.from('GIF89a', (c) => c.charCodeAt(0)), 'image/gif'],
      ['WebP', Array.from('RIFF0000WEBP', (c) => c.charCodeAt(0)), 'image/webp'],
      ['AVIF', [0, 0, 0, 24, ...Array.from('ftypavif', (c) => c.charCodeAt(0))], 'image/avif'],
    ])('recognizes %s bytes in generic binary data URLs', async (_format, bytes, mimeType) => {
      const data = btoa(String.fromCharCode(...bytes));
      await submit([`data:application/octet-stream;base64,${data}`]);
      expect(requestParts()[1]).toEqual({ inline_data: { mime_type: mimeType, data } });
    });

    it.each(['', 'application/octet-stream', 'binary/octet-stream'])(
      'recognizes cached image bytes with MIME %j', async (type) => {
        getCachedBlobMock.mockResolvedValue(new Blob([pngBytes()], { type }));
        await submit(['https://example.com/__aitu_cache__/image/reference']);
        expect(requestParts()[1]).toEqual({ inline_data: { mime_type: 'image/png', data: png } });
      }
    );

    it('recognizes a downloaded image with a generic Content-Type', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob([pngBytes()], { type: 'application/octet-stream' }),
      });
      vi.stubGlobal('fetch', fetchMock);
      await submit(['https://images.example.com/reference']);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(requestParts()[1]).toEqual({ inline_data: { mime_type: 'image/png', data: png } });
    });

    it('recognizes an image in a data URL without a MIME', async () => {
      await submit([`data:;base64,${png}`]);
      expect(requestParts()[1]).toEqual({ inline_data: { mime_type: 'image/png', data: png } });
    });

    it.each([
      ['application/octet-stream', btoa('<html>error</html>')],
      ['application/octet-stream', btoa('RIFF0000WAVE')],
      ['application/octet-stream', '%%%invalid-base64%%%'],
      ['text/html', btoa('<html>error</html>')],
    ])('rejects invalid second image %s before submitting', async (mimeType, data) => {
      await expect(submit([
        `data:image/png;base64,${png}`,
        `data:${mimeType};base64,${data}`,
      ])).rejects.toThrow(/第 2 张参考图/);
      expect(sendMock).not.toHaveBeenCalled();
    });

    it('rejects an empty cached image before submitting', async () => {
      getCachedBlobMock.mockResolvedValue(new Blob([], { type: 'application/octet-stream' }));
      await expect(submit(['https://example.com/__aitu_cache__/image/reference']))
        .rejects.toThrow(/第 1 张参考图/);
      expect(sendMock).not.toHaveBeenCalled();
    });
  });

  it('forwards AbortSignal through non-stream manual HTTP calls', async () => {
    const controller = new AbortController();
    sendMock.mockResolvedValue(
      new Response(JSON.stringify({ result: { text: 'manual ok' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await callApiRaw(
      {
        apiKey: 'secret',
        baseUrl: 'https://api.example.com',
        modelName: 'manual-text',
        binding: {
          id: 'manual-text-binding',
          profileId: 'provider-a',
          modelId: 'manual-text',
          operation: 'text',
          protocol: 'custom-http',
          requestSchema: 'custom-http',
          responseSchema: 'custom-http.text',
          submitPath: '/text',
          priority: 100,
          confidence: 'high',
          source: 'manual',
          metadata: {
            manualHttp: {
              method: 'POST',
              bodyTemplate: '{"prompt":"{{prompt}}"}',
              responsePaths: { text: 'result.text' },
            },
          },
        },
      },
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'build an outline' }],
        },
      ],
      controller.signal
    );

    expect(sendMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ signal: controller.signal })
    );
  });

  it('forwards an already-aborted signal through non-stream Google calls', async () => {
    const controller = new AbortController();
    controller.abort();

    await callApiRaw(
      {
        apiKey: 'secret',
        baseUrl: 'https://api.example.com',
        modelName: 'gemini-text',
        protocol: 'google.generateContent',
      },
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'build an outline' }],
        },
      ],
      controller.signal
    );

    const [, request] = sendMock.mock.calls[0];
    expect((request as { signal?: AbortSignal }).signal?.aborted).toBe(true);
  });

  it('forwards AbortSignal through the non-stream OpenAI wrapper', async () => {
    const controller = new AbortController();
    sendMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'openai ok' } }],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    );

    await callApiWithRetry(
      {
        apiKey: 'secret',
        baseUrl: 'https://api.example.com',
        modelName: 'openai-text',
      },
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'build an outline' }],
        },
      ],
      controller.signal
    );

    expect(sendMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ signal: controller.signal })
    );
  });

  it('tracks http failures once', async () => {
    sendMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'bad request' } }), {
        status: 400,
        headers: {
          'Content-Type': 'application/json',
        },
      })
    );

    await expect(
      callGoogleGenerateContentRaw(
        {
          apiKey: 'secret',
          baseUrl: 'https://api.example.com',
          modelName: 'gemini-3.1-flash-image-preview-4k',
          protocol: 'google.generateContent',
          authType: 'query',
        },
        [
          {
            role: 'user',
            content: [{ type: 'text', text: 'draw a cat' }],
          },
        ],
        { stream: false }
      )
    ).rejects.toThrow('HTTP 400: bad request');

    expect(analyticsMock.trackAPICallFailure).toHaveBeenCalledTimes(1);
  });

  it('uses provider baseUrl for analytics host', async () => {
    await callGoogleGenerateContentRaw(
      {
        apiKey: 'secret',
        baseUrl: '',
        modelName: 'gemini-3.1-flash-image-preview-4k',
        protocol: 'google.generateContent',
        authType: 'query',
        provider: {
          profileId: 'provider-a',
          profileName: 'Provider A',
          providerType: 'gemini-compatible',
          baseUrl: 'https://provider.example.com/v1beta',
          apiKey: 'secret',
          authType: 'query',
        },
      },
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'draw a cat' }],
        },
      ],
      { stream: false }
    );

    expect(analyticsMock.trackAPICallStart).toHaveBeenCalledWith(
      expect.objectContaining({
        providerHost: 'provider.example.com',
        providerOrigin: 'https://provider.example.com',
      })
    );
  });

  it('serializes inline data with google contents parts and mime_type', async () => {
    await callGoogleGenerateContentRaw(
      {
        apiKey: 'secret',
        baseUrl: 'https://api.example.com/v1',
        modelName: 'gemini-3.1-pro-preview-thinking',
        protocol: 'google.generateContent',
        authType: 'bearer',
      },
      [
        {
          role: 'user',
          content: [
            { type: 'text', text: '分析视频中的具体应用场景.' },
            { type: 'inline_data', mimeType: 'video/mp4', data: 'VIDEO_B64' },
          ],
        },
      ],
      { stream: false }
    );

    const [, request] = sendMock.mock.calls[0];
    const body = JSON.parse(String((request as { body: string }).body));

    expect(body).toMatchObject({
      contents: [
        {
          parts: [
            { text: '分析视频中的具体应用场景.' },
            {
              inline_data: {
                mime_type: 'video/mp4',
                data: 'VIDEO_B64',
              },
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain('mimeType');
    expect(body).not.toHaveProperty('messages');
  });

  it('Cache API 不可用时从 unified cache 恢复虚拟图片', async () => {
    const virtualUrl = '/__aitu_cache__/image/cached-reference.png';
    const fetchMock = vi.fn();
    getCachedBlobMock.mockResolvedValue(
      new Blob(['cached-image'], { type: 'image/png' })
    );
    vi.stubGlobal('caches', undefined);
    vi.stubGlobal('fetch', fetchMock);

    try {
      await callGoogleGenerateContentRaw(
        {
          apiKey: 'secret',
          baseUrl: 'https://api.example.com/v1',
          modelName: 'gemini-3.1-pro-preview-thinking',
          protocol: 'google.generateContent',
          authType: 'bearer',
        },
        [
          {
            role: 'user',
            content: [
              { type: 'text', text: '分析这张图' },
              { type: 'image_url', image_url: { url: virtualUrl } },
            ],
          },
        ],
        { stream: false }
      );
    } finally {
      vi.unstubAllGlobals();
    }

    const [, request] = sendMock.mock.calls[0];
    const body = JSON.parse(String((request as { body: string }).body));
    expect(getCachedBlobMock).toHaveBeenCalledWith(virtualUrl);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(body.contents[0].parts[1]).toEqual({
      inline_data: {
        mime_type: 'image/png',
        data: 'Y2FjaGVkLWltYWdl',
      },
    });
  });

  it('normalizes legacy generateContent paths missing the models segment', async () => {
    await callGoogleGenerateContentRaw(
      {
        apiKey: 'secret',
        baseUrl: 'https://api.example.com',
        modelName: 'gemini-3.1-flash-image-preview-4k',
        protocol: 'google.generateContent',
        authType: 'query',
        binding: {
          id: 'binding',
          profileId: 'provider-a',
          modelId: 'gemini-3.1-flash-image-preview-4k',
          operation: 'image',
          protocol: 'google.generateContent',
          requestSchema: 'google.generate-content.image-inline',
          responseSchema: 'google.generate-content.parts',
          submitPath: '/v1beta/{model}:generateContent',
          baseUrlStrategy: 'trim-v1',
          priority: 100,
          confidence: 'high',
          source: 'manual',
        },
      },
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'draw a cat' }],
        },
      ],
      { stream: false }
    );

    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://api.example.com',
      }),
      expect.objectContaining({
        path: '/v1beta/models/gemini-3.1-flash-image-preview-4k:generateContent',
        baseUrlStrategy: 'trim-v1',
        method: 'POST',
      })
    );
  });

  it('adds the stable image request ID to Google submissions', async () => {
    await callGoogleGenerateContentRaw(
      {
        apiKey: 'secret',
        baseUrl: 'https://api.example.com',
        modelName: 'gemini-image',
        protocol: 'google.generateContent',
        authType: 'bearer',
      },
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'draw a cat' }],
        },
      ],
      { stream: false, requestId: 'task-google-image-1' }
    );

    expect(sendMock).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        headers: {
          'Content-Type': 'application/json',
        },
        requestId: 'task-google-image-1',
      })
    );
  });

  it('uses manual chat binding submit path for non-stream calls', async () => {
    sendMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'ok' } }],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
          },
        }
      )
    );

    await callApiRaw(
      {
        apiKey: 'secret',
        baseUrl: 'https://api.example.com/v1',
        modelName: 'custom-chat',
        authType: 'bearer',
        binding: {
          id: 'binding',
          profileId: 'provider-a',
          modelId: 'custom-chat',
          operation: 'text',
          protocol: 'openai.chat.completions',
          requestSchema: 'openai.chat.messages',
          responseSchema: 'openai.chat.choices',
          submitPath: '/custom/chat',
          baseUrlStrategy: 'trim-v1',
          priority: 900,
          confidence: 'high',
          source: 'manual',
        },
      },
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'hello' }],
        },
      ]
    );

    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://api.example.com/v1',
      }),
      expect.objectContaining({
        path: '/custom/chat',
        baseUrlStrategy: 'trim-v1',
        method: 'POST',
      })
    );
  });

  it('uses manual chat binding submit path for stream calls', async () => {
    const encoder = new TextEncoder();
    sendMock.mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'
              )
            );
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
          },
        }
      )
    );

    await callApiStreamRaw(
      {
        apiKey: 'secret',
        baseUrl: 'https://api.example.com/v1',
        modelName: 'custom-chat',
        authType: 'bearer',
        binding: {
          id: 'binding',
          profileId: 'provider-a',
          modelId: 'custom-chat',
          operation: 'text',
          protocol: 'openai.chat.completions',
          requestSchema: 'openai.chat.messages',
          responseSchema: 'openai.chat.choices',
          submitPath: '/custom/stream-chat',
          baseUrlStrategy: 'trim-v1',
          priority: 900,
          confidence: 'high',
          source: 'manual',
        },
      },
      [
        {
          role: 'user',
          content: [{ type: 'text', text: 'hello' }],
        },
      ]
    );

    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://api.example.com/v1',
      }),
      expect.objectContaining({
        path: '/custom/stream-chat',
        baseUrlStrategy: 'trim-v1',
        method: 'POST',
      })
    );
  });
});

describe('text failure diagnostics', () => {
  it('captures the provider request ID and model before the API error is wrapped', async () => {
    sendMock.mockResolvedValue(new Response(JSON.stringify({error:{code:'denied',message:'Access denied (request id: text-provider-id)'}}), {status:403,headers:{'x-request-id':'gateway-id'}}));
    const error = await callApiRaw({apiKey:'secret',baseUrl:'https://example.com',modelName:'actual-text-model'}, [{role:'user',content:[{type:'text',text:'test'}]}]).catch(error=>error);
    expect(error.diagnostics).toMatchObject({requestId:'text-provider-id',apiErrorCode:'denied',httpStatus:403,modelId:'actual-text-model'});
  });
});

describe('structured canvas text requests', () => {
  it.each([
    ['https://api.tu-zi.com/v1', 'gpt-6-sol', true, true],
    ['https://api.tu-zi.com/v1', 'gpt-6-sol', false, false],
    ['https://api.example.test/v1', 'gpt-6-sol', true, false],
    ['https://api.tu-zi.com/v1', 'other-model', true, false],
  ] as const)('limits JSON mode to opted-in compatible requests (%s %s %s)', async (baseUrl, modelName, structured, expected) => {
    sendMock.mockReset().mockResolvedValueOnce(new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{}' } }],
    })));
    await callApiRaw({
      apiKey: 'test-only', baseUrl, modelName,
      ...(structured ? { responseFormat: 'json_object' as const } : {}),
    }, [{ role: 'user', content: [{ type: 'text', text: 'JSON' }] }]);
    expect(sendMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(sendMock.mock.calls[0][1].body);
    expect(body.stream).toBe(false);
    expect(body.response_format).toEqual(expected ? { type: 'json_object' } : undefined);
  });
});
