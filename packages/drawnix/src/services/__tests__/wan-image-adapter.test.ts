import { parseAIInput } from '../../utils/ai-input-parser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildWanImageRequestBody,
  wanImageAdapter,
} from '../model-adapters/wan-image-adapter';
import {
  getCompatibleParams,
  getModelConfig,
} from '../../constants/model-config';
import {
  WAN_IMAGE_MODEL_IDS,
  WAN_IMAGE_REQUEST_SCHEMA,
} from '../../constants/wan-image';
import { inferBindingsForProviderModel } from '../provider-routing';
import { InvocationPlanner } from '../provider-routing/invocation-planner';
import {
  registerModelAdapter,
  resolveAdapterForBinding,
} from '../model-adapters/registry';

const profile = {
  id: 'tuzi',
  name: 'Tuzi',
  providerType: 'openai-compatible' as const,
  baseUrl: 'https://api.tu-zi.com/v1',
  apiKey: 'test',
  authType: 'bearer' as const,
  preferAsyncImageEndpoint: true,
};
const request = { model: 'wan2.7-image', prompt: 'A blue teapot' };
afterEach(() => vi.unstubAllGlobals());

describe('Wan 2.7 image', () => {
  it.each(WAN_IMAGE_MODEL_IDS)('configures and routes %s', (model) => {
    const config = getModelConfig(model)!;
    expect(config.type).toBe('image');
    const params = getCompatibleParams(model);
    expect(new Set(params.map((p) => p.id)).size).toBe(params.length);
    expect(
      params.find((p) => p.id === 'size')?.options?.map((o) => o.value)
    ).toEqual([
      ...(model.endsWith('-pro') ? ['1K', '2K', '4K'] : ['1K', '2K']),
      '1536x1024',
      '1024x1536',
      'custom',
    ]);
    const bindings = inferBindingsForProviderModel(profile, config, {
      async: { path: '/v1/images/generations/async', method: 'POST' },
    });
    expect(bindings).toHaveLength(1);
    expect(bindings[0]).toMatchObject({
      requestSchema: WAN_IMAGE_REQUEST_SCHEMA,
      submitPath: '/images/generations',
      metadata: { image: { maxImageCount: 9, supportsMask: false } },
    });
    registerModelAdapter(wanImageAdapter);
    expect(resolveAdapterForBinding(bindings[0], 'image')).toBe(
      wanImageAdapter
    );
  });
  it.each([
    'openai.images.generations',
    'openai.images.edits',
    'openai.async.media',
  ] as const)('repairs cached %s bindings for Tuzi only', (protocol) => {
    const binding = inferBindingsForProviderModel(
      profile,
      getModelConfig(request.model)!
    )[0];
    const stale = {
      ...binding,
      protocol,
      requestSchema: 'openai.image.generation-json',
      submitPath: '/images/edits',
      pollPathTemplate: '/tasks/{taskId}',
    };
    const planner = new InvocationPlanner({
      getProviderProfile: () => profile,
      getModelBindings: () => [stale],
    });
    const plan = planner.plan({
      operation: 'image',
      modelRef: { profileId: profile.id, modelId: request.model },
    });
    expect(plan.binding).toMatchObject({
      protocol: 'openai.images.generations',
      requestSchema: WAN_IMAGE_REQUEST_SCHEMA,
      submitPath: '/images/generations',
      pollPathTemplate: undefined,
    });
    const otherPlanner = new InvocationPlanner({
      getProviderProfile: () => ({
        ...profile,
        baseUrl: 'https://other.example/v1',
      }),
      getModelBindings: () => [stale],
    });
    expect(
      otherPlanner.plan({
        operation: 'image',
        modelRef: { profileId: profile.id, modelId: request.model },
      }).binding.requestSchema
    ).toBe(stale.requestSchema);
  });
  it('defaults explicitly to one 2K image', () => {
    expect(buildWanImageRequestBody(request)).toEqual({
      ...request,
      response_format: 'url',
      parameters: {
        size: '2K',
        n: 1,
        enable_sequential: false,
        watermark: false,
        thinking_mode: true,
      },
    });
  });
  it('preserves reference order and nests parameters without top-level image', () => {
    const body = buildWanImageRequestBody({
      ...request,
      referenceImages: [
        'https://example.com/1.png',
        'https://example.com/2.png',
      ],
      params: { size: '1K', n: '2', watermark: 'true', seed: '42' },
    });
    expect(body).toEqual({
      model: request.model,
      response_format: 'url',
      input: {
        messages: [
          {
            role: 'user',
            content: [
              { image: 'https://example.com/1.png' },
              { image: 'https://example.com/2.png' },
              { text: request.prompt },
            ],
          },
        ],
      },
      parameters: {
        size: '1K',
        n: 2,
        enable_sequential: false,
        watermark: true,
        seed: 42,
      },
    });
  });
  it.each([
    { size: '4K' },
    { params: { n: 5 } },
    { params: { seed: -1 } },
    { referenceImages: Array(10).fill('https://example.com/ref.png') },
    {
      model: 'wan2.7-image-pro',
      size: '4K',
      referenceImages: ['https://example.com/ref.png'],
    },
    {
      model: 'wan2.7-image-pro',
      size: '4K',
      params: { enable_sequential: true },
    },
    { params: { enable_sequential: true, n: 13 } },
    { size: '64x64' },
    { prompt: 'x'.repeat(5001) },
    { maskImage: 'mask' },
    { params: { bbox_list: [[[0, 0, 2, 2]]] } },
    { params: { color_palette: '[{"hex":"#ffffff","ratio":"100.00%"}]' } },
  ])('rejects invalid requests before fetch: %j', async (changes) => {
    const fetcher = vi.fn();
    await expect(
      wanImageAdapter.generateImage(
        { ...profile, fetcher },
        { ...request, ...changes }
      )
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('supports 4K Pro text, sequential 12 and explicit pixel sizes', () => {
    expect(
      buildWanImageRequestBody({
        ...request,
        model: 'wan2.7-image-pro',
        size: '4K',
      }).parameters
    ).toMatchObject({ size: '4K' });
    expect(
      buildWanImageRequestBody({
        ...request,
        params: { enable_sequential: 'true', n: 12 },
      }).parameters
    ).toMatchObject({ n: 12 });
    expect(
      buildWanImageRequestBody({ ...request, size: '1536x1024' }).parameters
    ).toMatchObject({ size: '1536*1024' });
  });
  it('accepts valid bounding boxes and palette JSON', () => {
    const parameters = buildWanImageRequestBody({
      ...request,
      referenceImages: ['https://example.com/ref.png'],
      params: {
        bbox_list: '[[[0,0,20,20]]]',
        color_palette:
          '[{"hex":"#ffffff","ratio":"25.00%"},{"hex":"#000000","ratio":"25.00%"},{"hex":"#ff0000","ratio":"50.00%"}]',
      },
    }).parameters;
    expect(parameters).toMatchObject({
      bbox_list: [[[0, 0, 20, 20]]],
      color_palette: expect.any(Array),
    });
  });
  it('sends exactly one generation POST and preserves multiple outputs', async () => {
    vi.stubGlobal('Image', undefined);
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            { url: 'https://example.com/a.png' },
            { url: 'https://example.com/b.png' },
          ],
        }),
        { status: 200 }
      )
    );
    const result = await wanImageAdapter.generateImage(
      { ...profile, fetcher },
      {
        ...request,
        referenceImages: ['https://example.com/ref.png'],
        params: { n: 2 },
      }
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toContain(
      '/v1/images/generations'
    );
    expect(result.urls).toEqual([
      'https://example.com/a.png',
      'https://example.com/b.png',
    ]);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).not.toHaveProperty(
      'image'
    );
  });
  it.each([
    new Response('bad gateway', { status: 502 }),
    new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), {
      status: 403,
    }),
    new Response('{"data":[]}'),
  ])('surfaces failures without automatic resubmission', async (response) => {
    const fetcher = vi.fn().mockResolvedValue(response);
    await expect(
      wanImageAdapter.generateImage({ ...profile, fetcher }, request)
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('Wan guide completion', () => {
  it('maps custom dimensions and explicitly requests Base64', () => {
    const body = buildWanImageRequestBody({
      ...request,
      params: {
        size: 'custom',
        custom_size: '2048×1024',
        response_format: 'b64_json',
      },
    });
    expect(body).toMatchObject({
      response_format: 'b64_json',
      parameters: { size: '2048*1024' },
    });
    expect(body.parameters).not.toHaveProperty('response_format');
  });
  it.each([
    { size: 'custom' },
    { size: 'custom', custom_size: '512x512' },
    { response_format: 'jpeg' },
  ])('rejects incomplete/unsupported fields %j', (params) => {
    expect(() => buildWanImageRequestBody({ ...request, params })).toThrow();
  });
  it.each([
    { success: false },
    { code: false },
    { code: 'InvalidParameter' },
    { code: 403 },
  ])('rejects business errors even with image data: %j', (status) => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            ...status,
            message: 'failed',
            data: [{ url: 'https://example.com/image.png' }],
          })
        )
      );
    return expect(
      wanImageAdapter.generateImage({ ...profile, fetcher }, request)
    ).rejects.toThrow('failed');
  });
  it.each([0, 200, true, '200'])(
    'accepts documented-style successful code %s',
    (code) => {
      vi.stubGlobal('Image', undefined);
      const fetcher = vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({
              code,
              data: [{ url: 'https://example.com/image.png' }],
            })
          )
        );
      return expect(
        wanImageAdapter.generateImage({ ...profile, fetcher }, request)
      ).resolves.toHaveProperty('url', 'https://example.com/image.png');
    }
  );
  it('does not drop a malformed later image from an otherwise valid response', () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            data: [
              { url: 'https://example.com/image.png' },
              { b64_json: 'not image bytes' },
            ],
          })
        )
      );
    return expect(
      wanImageAdapter.generateImage({ ...profile, fetcher }, request)
    ).rejects.toThrow('包含无效图片');
  });
  it('detects JPEG bytes in Base64 instead of forcing a PNG MIME', async () => {
    vi.stubGlobal('Image', undefined);
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            data: [{ b64_json: '/9j/4AAQSkZJRgABAQAAAQABAAD/' }],
          })
        )
      );
    const result = await wanImageAdapter.generateImage(
      { ...profile, fetcher },
      request
    );
    expect(result.url).toMatch(/^data:image\/jpeg;base64,/);
  });
});

describe('Wan input-bar request pipeline', () => {
  it.each(['1K', '2K', '4K', '1536x1024', '1024x1536', 'custom'])(
    'preserves %s through input parsing into the request',
    (size) => {
      const parsed = parseAIInput(
        'A teapot',
        { texts: [], images: [], videos: [], graphics: [] },
        {
          generationType: 'image',
          modelId: 'wan2.7-image-pro',
          params: {
            size,
            custom_size: '2048x1024',
            response_format: 'b64_json',
            n: '1',
          },
        }
      );
      const body = buildWanImageRequestBody({
        model: parsed.modelId,
        prompt: parsed.prompt,
        size: parsed.size,
        params: parsed.extraParams,
      });
      expect(body).toMatchObject({
        response_format: 'b64_json',
        parameters: {
          size: size === 'custom' ? '2048*1024' : size.replace('x', '*'),
          n: 1,
        },
      });
    }
  );
});

describe('Wan URL response compatibility', () => {
  it.each(['', null, undefined])('accepts a URL with unused Base64 field %s', async b64_json => {
    vi.stubGlobal('Image', undefined);
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ url: 'https://example.com/result.png', b64_json }] })));
    expect((await wanImageAdapter.generateImage({ ...profile, fetcher }, request)).url).toBe('https://example.com/result.png');
  });
});
