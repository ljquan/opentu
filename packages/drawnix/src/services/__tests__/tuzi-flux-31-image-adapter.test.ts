import { describe, expect, it, vi } from 'vitest';
import {
  getCompatibleParams,
  getStaticModelConfig,
} from '../../constants/model-config';
import {
  FLUX_31_MODEL_ID as model,
  FLUX_31_EDIT_SCHEMA,
} from '../../constants/flux-31-image';
import {
  inferBindingsForProviderModel,
  InvocationPlanner,
} from '../provider-routing';
import { tuziFlux31ImageAdapter as adapter } from '../model-adapters/tuzi-flux-31-image-adapter';
import {
  resolveAdapterForBinding,
  resolveAdapterForModel,
} from '../model-adapters';
import type { ImageGenerationRequest } from '../model-adapters/types';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK1sAAAAASUVORK5CYII=';
const jpg =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABv/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AaP/Z';
const baseUrl = 'https://gateway.example/v1';
const prompt = '一只蓝色茶壶';
const resultUrl = 'https://cdn.example/result.png';
const success = () =>
  Response.json({ data: [{ b64_json: png, width: 1, height: 1 }] });
const context = (fetcher: typeof fetch) => ({
  baseUrl,
  apiKey: 'test',
  fetcher,
});

describe('Tuzi FLUX 3.1 image', () => {
  it('uses the configured image operations despite stale catalog types and discovery hints', () => {
    const profile = {
      id: 'tuzi',
      name: 'Tuzi',
      providerType: 'openai-compatible' as const,
      baseUrl: 'https://api.tu-zi.com/v1',
      authType: 'bearer' as const,
      apiKey: 'test',
      preferAsyncImageEndpoint: true,
    };
    const config = getStaticModelConfig(model);
    if (!config) throw new Error('Missing FLUX 3.1 catalog configuration');
    expect(config.type).toBe('image');
    const controls = getCompatibleParams(model);
    expect(
      controls
        .find(({ id }) => id === 'size')
        ?.options?.map(({ label }) => label)
    ).toEqual([
      '自动',
      '1:1',
      '3:2',
      '2:3',
      '16:9',
      '9:16',
      '4:3',
      '3:4',
      '5:4',
      '4:5',
      '7:5',
      '5:7',
      '2:1',
      '1:2',
      '21:9',
      '9:21',
    ]);
    const resolution = controls.find(({ id }) => id === 'resolution');
    expect(resolution?.defaultValue).toBe('auto');
    expect(resolution?.options?.map(({ label }) => label)).toEqual([
      '自动',
      '1K',
      '2K',
      '4K',
    ]);
    const bindings = inferBindingsForProviderModel(
      profile,
      { ...config, type: 'video' },
      {
        flux: { method: 'POST', path: '/flux/v1/{model}' },
        async: { method: 'POST', path: '/v1/videos' },
      }
    );
    expect(bindings).toHaveLength(2);
    expect(
      bindings.find((b) => b.requestSchema === FLUX_31_EDIT_SCHEMA)?.metadata
        ?.image?.supportsMask
    ).toBe(true);
    expect(resolveAdapterForModel(model, 'image')).toBe(adapter);
    for (const binding of bindings) {
      expect(resolveAdapterForBinding(binding, 'image')).toBe(adapter);
    }
    const planner = new InvocationPlanner({
      getProviderProfile: () => profile,
      getModelBindings: () => bindings,
    });
    const task = {
      modelRef: { profileId: profile.id, modelId: model },
      operation: 'image' as const,
    };
    expect(planner.plan(task).binding.submitPath).toBe('/images/generations');
    expect(
      planner.plan({ ...task, preferredRequestSchema: FLUX_31_EDIT_SCHEMA })
        .binding.submitPath
    ).toBe('/images/edits');
    expect(
      inferBindingsForProviderModel({ ...profile, baseUrl }, config)[0].protocol
    ).toBe('flux.task');
  });

  it.each([undefined, 'auto', '1024x1024', '1536x1024', '1024x1536'])(
    'sends only generation fields at %s',
    async (size) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(success());
      const result = await adapter.generateImage(context(fetcher), {
        model,
        prompt,
        size,
        params: { n: 2 },
      });
      expect(fetcher).toHaveBeenCalledOnce();
      const [url, init] = fetcher.mock.calls[0];
      expect(String(url)).toBe(baseUrl + '/images/generations');
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('Authorization')).toBe(
        'Bearer test'
      );
      expect(JSON.parse(String(init?.body))).toEqual({
        model,
        prompt,
        n: 2,
        ...(size && size !== 'auto' ? { size } : {}),
      });
      expect(result).toMatchObject({
        url: 'data:image/png;base64,' + png,
        width: 1,
        height: 1,
      });
    }
  );

  describe.each(['generate', 'edit'] as const)('%s sizing', (operation) => {
    it.each([
      ['auto', 'auto', {}],
      ['2x3', 'auto', { aspect_ratio: '2:3' }],
      ['auto', '4k', { resolution: '4k' }],
      ['1x1', '1k', { aspect_ratio: '1:1', resolution: '1k' }],
      ['3x2', '2k', { aspect_ratio: '3:2', resolution: '2k' }],
      ['2x3', '4k', { aspect_ratio: '2:3', resolution: '4k' }],
      ['1024x1536', '4K', { aspect_ratio: '2:3', resolution: '4k' }],
      ['16x9', '2k', { aspect_ratio: '16:9', resolution: '2k' }],
      ['9:21', '1k', { aspect_ratio: '9:21', resolution: '1k' }],
    ] as const)(
      'sends size %s and resolution %s',
      async (size, resolution, expected) => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(success());
        const edit = operation === 'edit';
        await adapter.generateImage(context(fetcher), {
          model,
          prompt,
          size,
          params: { resolution },
          referenceImages: edit ? [jpg] : [],
        });
        const [url, init] = fetcher.mock.calls[0];
        expect(String(url)).toBe(
          baseUrl + (edit ? '/images/edits' : '/images/generations')
        );
        if (edit) {
          const form = init?.body as FormData;
          expect(form.getAll('image')).toHaveLength(1);
          const fields: Record<string, FormDataEntryValue> = {};
          form.forEach((value, key) => {
            if (key !== 'image') fields[key] = value;
          });
          expect(fields).toEqual({ model, prompt, n: '1', ...expected });
        } else {
          expect(JSON.parse(String(init?.body))).toEqual({
            model,
            prompt,
            n: 1,
            ...expected,
          });
        }
      }
    );
  });

  it('uploads ordered files in repeated image fields and delivers base64 image bytes', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ data: [{ b64_json: png, width: 1, height: 1 }] })
      );
    const result = await adapter.generateImage(context(fetcher), {
      model,
      prompt,
      size: '1024x1536',
      referenceImages: [jpg, 'data:image/png;base64,' + png],
    });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe(baseUrl + '/images/edits');
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
    expect(init?.body).toBeInstanceOf(FormData);
    const form = init?.body as FormData;
    expect([
      form.get('model'),
      form.get('prompt'),
      form.get('size'),
      form.get('n'),
    ]).toEqual([model, prompt, '1024x1536', '1']);
    expect(form.has('image[]')).toBe(false);
    expect(form.getAll('image').map((file) => (file as File).type)).toEqual([
      'image/jpeg',
      'image/png',
    ]);
    expect(result).toMatchObject({
      url: 'data:image/png;base64,' + png,
      width: 1,
      height: 1,
    });
  });

  it.each(['generate', 'edit'])(
    'serializes request options and returns actual JPEG bytes for %s',
    async (operation) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          data: [{ b64_json: jpg.split(',')[1], width: 1, height: 1 }],
        })
      );
      const edit = operation === 'edit';
      const result = await adapter.generateImage(context(fetcher), {
        model,
        prompt,
        size: '9x16',
        referenceImages: edit ? [jpg] : [],
        params: {
          output_format: 'jpeg',
          response_format: 'b64_json',
          safety_tolerance: '0',
        },
      });
      const body = fetcher.mock.calls[0][1]?.body;
      const expected = {
        model,
        prompt,
        aspect_ratio: '9:16',
        output_format: 'jpeg',
        response_format: 'b64_json',
      };
      if (edit) {
        const form = body as FormData;
        for (const [key, value] of Object.entries(expected))
          expect(form.get(key)).toBe(value);
        expect(form.get('safety_tolerance')).toBe('0');
      } else {
        expect(JSON.parse(String(body))).toEqual({
          ...expected,
          n: 1,
          safety_tolerance: 0,
        });
      }
      expect(result.url).toBe(jpg);
    }
  );

  it.each(['auto', 'jpeg'])(
    'detects JPEG behind a PNG URL and Content-Type for %s',
    async (output_format) => {
      const bytes = Uint8Array.from(atob(jpg.split(',')[1]), (ch) =>
        ch.charCodeAt(0)
      );
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({ data: [{ url: resultUrl, width: 999, height: 999 }] })
        )
        .mockResolvedValueOnce({
          ok: true,
          blob: async () => new Blob([bytes], { type: 'image/png' }),
        } as Response);
      const result = await adapter.generateImage(context(fetcher), {
        model,
        prompt,
        params: { output_format },
      });
      expect(result).toMatchObject({
        url: jpg,
        urls: [jpg],
        format: 'jpg',
        width: 1,
        height: 1,
      });
      expect(
        fetcher.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])
      ).toEqual([
        [baseUrl + '/images/generations', 'POST'],
        [resultUrl, 'GET'],
      ]);
      expect(fetcher.mock.calls[1][1]?.credentials).toBe('omit');
      expect(
        new Headers(fetcher.mock.calls[1][1]?.headers).has('Authorization')
      ).toBe(false);
    }
  );

  it('retains a matching remote PNG and rejects a non-image result without resubmitting', async () => {
    const bytes = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
    for (const valid of [true, false]) {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ data: [{ url: resultUrl }] }))
        .mockResolvedValueOnce({
          ok: true,
          blob: async () =>
            new Blob([valid ? bytes : '<html>'], { type: 'image/png' }),
        } as Response);
      const result = adapter.generateImage(context(fetcher), {
        model,
        prompt,
        outputFormat: 'png',
      });
      if (valid)
        await expect(result).resolves.toMatchObject({
          url: resultUrl,
          format: 'png',
        });
      else await expect(result).rejects.toThrow('图片文件内容');
      expect(fetcher).toHaveBeenCalledTimes(2);
    }
  });

  it('encodes each mismatched result as the selected format at its natural dimensions', async () => {
    const bitmap = { width: 1, height: 1, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const drawImage = vi.fn();
    const encode = vi.fn(
      async ({ type }: { type: string }) =>
        new Blob([Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0))], {
          type,
        })
    );
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { drawImage };
        }
        convertToBlob = encode;
      }
    );
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({
        data: [{ b64_json: jpg.split(',')[1] }, { b64_json: png }],
      })
    );
    try {
      const result = await adapter.generateImage(context(fetcher), {
        model,
        prompt,
        outputFormat: 'png',
      });
      const expected = 'data:image/png;base64,' + png;
      expect(result).toMatchObject({
        url: expected,
        urls: [expected, expected],
        format: 'png',
        width: 1,
        height: 1,
      });
      expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
      expect(encode).toHaveBeenCalledOnce();
      expect(encode.mock.calls[0][0].type).toBe('image/png');
      expect(bitmap.close).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('omits all automatic settings and accepts the top-level output format used by MCP', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => success());
    await adapter.generateImage(context(fetcher), {
      model,
      prompt,
      params: {
        resolution: 'auto',
        output_format: 'auto',
        response_format: 'auto',
        safety_tolerance: 'auto',
      },
    });
    await adapter.generateImage(context(fetcher), {
      model,
      prompt,
      outputFormat: 'png',
      params: { output_format: 'auto' },
    });
    const bodies = fetcher.mock.calls.map(([, init]) =>
      JSON.parse(String(init?.body))
    );
    expect(bodies).toEqual([
      { model, prompt, n: 1 },
      { model, prompt, n: 1, output_format: 'png' },
    ]);
  });

  it('uploads the alpha PNG mask unchanged alongside ordered references', async () => {
    const source =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNgYGBgAAAABQABeqhXUAAAAABJRU5ErkJggg==';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(success());
    await adapter.generateImage(context(fetcher), {
      model,
      prompt,
      referenceImages: [jpg, ...Array(8).fill(source)],
      maskImage: source,
    });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe(baseUrl + '/images/edits');
    const form = init?.body as FormData;
    expect(form.getAll('image')).toHaveLength(9);
    expect(form.getAll('mask')).toHaveLength(1);
    const mask = form.get('mask') as File;
    expect(mask.type).toBe('image/png');
    const { blobToDataUrl } = await import('@aitu/utils');
    expect(await blobToDataUrl(mask)).toBe(source);
  });

  it('rejects a PNG mask at the 4 MiB limit without posting the edit', async () => {
    const prefix = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
    const mask = new Blob(
      [prefix, new Uint8Array(4 * 1024 * 1024 - prefix.length)],
      { type: 'image/png' }
    );
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue({ ok: true, blob: async () => mask } as Response);
    const url = 'https://cdn.example/mask.png';
    await expect(
      adapter.generateImage(context(fetcher), {
        model,
        prompt,
        referenceImages: [jpg],
        maskImage: url,
      })
    ).rejects.toThrow('4 MB');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe(url);
  });

  it('rejects a mask with different dimensions before submission', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const larger =
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAC0lEQVR42mNggAIAAAkAAWj2z04AAAAASUVORK5CYII=';
    await expect(
      adapter.generateImage(context(fetcher), {
        model,
        prompt,
        referenceImages: ['data:image/png;base64,' + png],
        maskImage: 'data:image/png;base64,' + larger,
      })
    ).rejects.toThrow('尺寸');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each<Partial<ImageGenerationRequest>>([
    { referenceImages: Array(11).fill(jpg) },
    { maskImage: jpg, referenceImages: [jpg] },
    { maskImage: 'data:image/png;base64,' + png },
    {
      referenceImages: Array(10).fill(jpg),
      maskImage: 'data:image/png;base64,' + png,
    },
    { params: { safety_tolerance: '' } },
    { params: { safety_tolerance: 5 } },
    { params: { response_format: 'png' } },
    { params: { output_format: 'webp' } },
    { generationMode: 'image_edit' },
    { referenceImages: [''] },
    { size: '4k' },
    { params: { resolution: '8k' } },
    { referenceImages: [jpg], params: { resolution: 4096 } },
    { params: { n: 0 } },
    { referenceImages: ['data:text/html;base64,PGh0bWw+'] },
    { referenceImages: ['data:image/webp;base64,UklGRgQAAABXQVZF'] },
  ])('rejects invalid input before sending', async (invalid) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(
      adapter.generateImage(context(fetcher), { model, prompt, ...invalid })
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('accepts ten files and omits auto dimensions in edit mode', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(success());
    await adapter.generateImage(context(fetcher), {
      prompt,
      size: 'auto',
      referenceImages: Array(10).fill(jpg),
    });
    const form = fetcher.mock.calls[0][1]?.body as FormData;
    expect(form.getAll('image')).toHaveLength(10);
    expect(form.has('size')).toBe(false);
  });

  it('does not submit a partial edit if the second reference cannot be read', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 404 }));
    const missing = 'https://cdn.example/missing.png';
    await expect(
      adapter.generateImage(context(fetcher), {
        prompt,
        referenceImages: [jpg, missing],
      })
    ).rejects.toThrow('404');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe(missing);
  });

  it.each([
    [401, '{"error":{"message":"invalid key"}}', 'invalid key'],
    [200, '{"success":false,"message":"failed to edit"}', 'failed to edit'],
    [200, '<html>homepage</html>', 'JSON'],
    [200, '{"data":[]}', '图片数据'],
  ] as const)(
    'reports HTTP %i without submitting again',
    async (status, body, message) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(body, { status }));
      await expect(
        adapter.generateImage(context(fetcher), { model, prompt })
      ).rejects.toThrow(message);
      expect(fetcher).toHaveBeenCalledOnce();
    }
  );
});
