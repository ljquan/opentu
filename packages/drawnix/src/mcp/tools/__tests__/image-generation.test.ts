import { imageGenerationTool } from '../image-generation';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createQueueTask: vi.fn(),
  resolveAdapterForInvocation: vi.fn(),
  getAdapterContextFromSettings: vi.fn(),
  generateImage: vi.fn(),
  normalizeSize: vi.fn((size: string) => size),
}));

vi.mock('../../../constants/model-config', () => ({
  getDefaultImageModel: () => 'gpt-image-2',
  FLUX_3_IMAGE_MODEL_ID: 'flux-3-image',
  SEEDREAM_55_MODEL_ID: 'doubao-seedream-5-5-261028',
  FLUX_3_IMAGE_ASPECT_RATIOS: ['auto', '1:1', '16:9', '7:5', '9:21'],
  IMAGE_PARAMS: [
    {
      id: 'size',
      options: [
        { value: '1x1', label: '1:1' },
        { value: '16x9', label: '16:9' },
        { value: '9x16', label: '9:16' },
      ],
    },
  ],
}));

vi.mock('../../../utils/settings-manager', () => ({
  geminiSettings: {
    get: () => ({}),
  },
}));

vi.mock('../../../services/media-api/utils', () => ({
  normalizeToClosestImageSize: mocks.normalizeSize,
}));

vi.mock('../../../services/model-adapters', () => ({
  resolveAdapterForInvocation: mocks.resolveAdapterForInvocation,
  getAdapterContextFromSettings: mocks.getAdapterContextFromSettings,
  GPT_IMAGE_EDIT_REQUEST_SCHEMAS: [
    'openai.image.gpt-edit-form',
    'tuzi.image.gpt-edit-json',
  ],
  isGPTImageEditRequestSchema: (value?: string | string[] | null) => {
    const schemas = Array.isArray(value) ? value : value ? [value] : [];
    return schemas.some(
      (schema) =>
        schema === 'openai.image.gpt-edit-form' ||
        schema === 'tuzi.image.gpt-edit-json'
    );
  },
}));

vi.mock('../shared/queue-utils', () => ({
  createQueueTask: mocks.createQueueTask,
  validatePrompt: (prompt: unknown) =>
    !prompt || typeof prompt !== 'string'
      ? { success: false, error: '缺少必填参数 prompt', type: 'error' }
      : null,
  wrapApiError: (error: any, fallbackMessage: string) => ({
    success: false,
    error: error?.message || fallbackMessage,
    type: 'error',
  }),
  toUploadedImages: (referenceImages?: string[]) =>
    referenceImages?.map((url, index) => ({
      type: 'url' as const,
      url,
      name: `reference-${index + 1}`,
    })),
}));


describe('image-generation MCP tool', () => {
  beforeEach(() => {
    mocks.createQueueTask.mockReset();
    mocks.resolveAdapterForInvocation.mockReset();
    mocks.getAdapterContextFromSettings.mockReset();
    mocks.generateImage.mockReset();
    mocks.normalizeSize.mockClear();

    mocks.getAdapterContextFromSettings.mockReturnValue({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'test-key',
      authType: 'bearer',
    });
  });

  it.each(['async', 'queue'] as const)('preserves FLUX 3.1 model, auto size and references in %s mode', async (mode) => {
    const model = 'flux-3.1-image';
    const refs = ['https://example.com/first.png', 'https://example.com/second.png'];
    mocks.resolveAdapterForInvocation.mockReturnValue({ kind: 'image', generateImage: mocks.generateImage });
    mocks.generateImage.mockResolvedValue({ url: 'https://example.com/result.png' });
    for (const [size, resolution] of [[undefined, undefined], ['1024x1536', undefined], ['3x2', '2k'], ['2x3', '4k']] as const) {
      await imageGenerationTool.execute({ prompt: 'edit', model, size, resolution, referenceImages: refs }, { mode });
      const payload = mode === 'queue' ? mocks.createQueueTask.mock.calls.at(-1)?.[2].buildTaskPayload()
        : mocks.generateImage.mock.calls.at(-1)?.[1];
      expect(payload).toMatchObject({ size: size ?? 'auto' });
      expect(payload.params?.resolution).toBe(resolution);
      if (mode === 'async') {
        expect(payload).toMatchObject({ model, referenceImages: refs, generationMode: 'image_to_image' });
        expect(mocks.getAdapterContextFromSettings).toHaveBeenCalledWith('image', model,
          { preferredRequestSchema: 'tuzi.image.flux-3.1-edit-form' });
      } else {
        expect(payload.uploadedImages.map((image: { url: string }) => image.url)).toEqual(refs);
      }
    }
    expect(mocks.normalizeSize).not.toHaveBeenCalled();
  });

  it.each(['async', 'queue'] as const)('keeps Nano Banana 3 auto and extreme ratios in %s mode', async (mode) => {
    const model = 'gemini-nano-banana-3';
    mocks.resolveAdapterForInvocation.mockReturnValue({ kind: 'image', generateImage: mocks.generateImage });
    mocks.generateImage.mockResolvedValue({ url: 'https://example.com/result.png' });
    for (const size of [undefined, 'auto', '1x8']) {
      await imageGenerationTool.execute({ prompt: 'draw', model, size, params: { imageSize: '8K' } }, { mode });
      const payload = mode === 'queue' ? mocks.createQueueTask.mock.calls.at(-1)?.[2].buildTaskPayload()
        : mocks.generateImage.mock.calls.at(-1)?.[1];
      expect(payload).toMatchObject({ size: size || 'auto', params: { imageSize: '8K' } });
    }
    expect(mocks.normalizeSize).not.toHaveBeenCalled();
  });

  describe.each(['wan2.7-image', 'wan2.7-image-pro'])('%s native sizes', (model) => {
    it.each(['async', 'queue'] as const)('preserves sizes and custom controls in %s mode', async (mode) => {
      mocks.resolveAdapterForInvocation.mockReturnValue({ kind: 'image', generateImage: mocks.generateImage });
      mocks.generateImage.mockResolvedValue({ url: 'https://example.com/wan.png' });
      for (const size of ['1k', '2k', ...(model.endsWith('-pro') ? ['4k'] : []), '1536x1024', '1024x1536', 'custom', undefined]) {
        await imageGenerationTool.execute({ prompt: 'A cup', model, size,
          params: { custom_size: '2048x1024', n: '2', enable_sequential: 'true' } }, { mode });
        const payload = mode === 'queue'
          ? mocks.createQueueTask.mock.calls.at(-1)![2].buildTaskPayload()
          : mocks.generateImage.mock.calls.at(-1)![1];
        expect(payload).toMatchObject({ size: size || '2K', params: { custom_size: '2048x1024', n: '2', enable_sequential: 'true' } });
      }
      expect(mocks.normalizeSize).not.toHaveBeenCalled();
    });
  });

  it.each(['async', 'queue'] as const)('preserves Flash tiers and controls in %s mode', async (mode) => {
    mocks.resolveAdapterForInvocation.mockReturnValue({ kind: 'image', generateImage: mocks.generateImage });
    mocks.generateImage.mockResolvedValue({ url: 'https://example.com/flash.png' });
    await imageGenerationTool.execute({ prompt: 'A cup', model: 'doubao-seedream-5-0-flash-260915', size: '1.5K',
      params: { watermark: 'false', background: 'transparent', output_format: 'png' } }, { mode });
    expect(mocks.normalizeSize).not.toHaveBeenCalled();
    const payload = mode === 'queue' ? mocks.createQueueTask.mock.calls[0][2].buildTaskPayload() : mocks.generateImage.mock.calls[0][1];
    expect(payload).toMatchObject({ size: '1.5K', params: { watermark: 'false', background: 'transparent', output_format: 'png' } });
  });

  it.each(['async', 'queue'] as const)(
    'preserves Flux 3 ratios and resolution in %s mode',
    async (mode) => {
      mocks.resolveAdapterForInvocation.mockReturnValue({
        kind: 'image',
        generateImage: mocks.generateImage,
      });
      mocks.generateImage.mockResolvedValue({ url: 'https://example.com/output.png' });
      const result = await imageGenerationTool.execute(
        {
          prompt: 'A teapot',
          model: 'gpt-image-2',
          modelRef: { profileId: 'tuzi', modelId: 'flux-3-image' },
          size: '7x5',
          resolution: '2k',
        },
        { mode }
      );
      expect(mocks.normalizeSize).not.toHaveBeenCalled();
      if (mode === 'queue') {
        const queueConfig = mocks.createQueueTask.mock.calls[0]?.[2];
        expect(queueConfig.buildTaskPayload()).toMatchObject({
          size: '7x5',
          params: { resolution: '2k' },
        });
      } else {
        expect(result.success).toBe(true);
        expect(mocks.generateImage).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ size: '7x5', params: { resolution: '2k' } })
        );
      }
    }
  );

  it.each(['async', 'queue'] as const)(
    'preserves Seedream 5.5 tier and ratio in %s mode', async (mode) => {
      mocks.resolveAdapterForInvocation.mockReturnValue({
        kind: 'image', generateImage: mocks.generateImage,
      });
      mocks.generateImage.mockResolvedValue({ url: 'https://example.com/output.png' });
      await imageGenerationTool.execute({
        prompt: 'A sticker', model: 'doubao-seedream-5-5-261028', size: '1.5K',
        params: { aspect_ratio: '16x9' },
      }, { mode });
      expect(mocks.normalizeSize).not.toHaveBeenCalled();
      if (mode === 'queue') {
        expect(mocks.createQueueTask.mock.calls[0][2].buildTaskPayload())
          .toMatchObject({ size: '1.5K', params: { aspect_ratio: '16x9' } });
      } else {
        expect(mocks.generateImage).toHaveBeenCalledWith(
          expect.anything(), expect.objectContaining({ size: '1.5K', params: { aspect_ratio: '16x9' } })
        );
      }
    }
  );

  it('routes async generation through the selected image adapter', async () => {
    mocks.resolveAdapterForInvocation.mockReturnValue({
      id: 'gpt-image-adapter',
      kind: 'image',
      generateImage: mocks.generateImage,
    });
    mocks.generateImage.mockResolvedValue({
      url: 'https://example.com/output.webp',
      urls: [
        'https://example.com/output.webp',
        'https://example.com/output-2.webp',
      ],
      format: 'webp',
    });

    const result = await imageGenerationTool.execute(
      {
        prompt: 'Create an edited image',
        model: 'gpt-image-2',
        size: '16x9',
        resolution: '2k',
        quality: 'high',
        referenceImages: ['https://example.com/input.png'],
        generationMode: 'image_edit',
        maskImage: 'https://example.com/mask.png',
        inputFidelity: 'high',
        background: 'transparent',
        outputFormat: 'png',
        outputCompression: 80,
        count: 3,
      },
      { mode: 'async', retryTaskId: 'workflow-image-request-1' }
    );

    expect(mocks.resolveAdapterForInvocation).toHaveBeenCalledWith(
      'image',
      'gpt-image-2',
      null,
      {
        preferredRequestSchema: [
          'openai.image.gpt-edit-form',
          'tuzi.image.gpt-edit-json',
        ],
      }
    );
    expect(mocks.getAdapterContextFromSettings).toHaveBeenCalledWith(
      'image',
      'gpt-image-2',
      {
        preferredRequestSchema: [
          'openai.image.gpt-edit-form',
          'tuzi.image.gpt-edit-json',
        ],
      }
    );
    expect(mocks.generateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://api.openai.com/v1',
        requestId: 'workflow-image-request-1',
      }),
      expect.objectContaining({
        prompt: 'Create an edited image',
        model: 'gpt-image-2',
        size: '16x9',
        generationMode: 'image_edit',
        referenceImages: ['https://example.com/input.png'],
        maskImage: 'https://example.com/mask.png',
        inputFidelity: 'high',
        background: 'transparent',
        outputFormat: 'png',
        outputCompression: 80,
        params: {
          resolution: '2k',
          quality: 'high',
          n: 3,
        },
      })
    );
    expect(result).toEqual({
      success: true,
      data: {
        url: 'https://example.com/output.webp',
        urls: [
          'https://example.com/output.webp',
          'https://example.com/output-2.webp',
        ],
        format: 'webp',
        prompt: 'Create an edited image',
        size: '16x9',
        requestId: 'workflow-image-request-1',
      },
      type: 'image',
    });
  });

  it('passes top-level quality and resolution into queue task params', async () => {
    mocks.createQueueTask.mockReturnValue({
      success: true,
      type: 'image',
      taskId: 'task-1',
    });

    await imageGenerationTool.execute(
      {
        prompt: 'Queue this image',
        model: 'gpt-image-2',
        size: '1x1',
        resolution: '4k',
        quality: 'high',
        params: {
          foo: 'bar',
        },
      },
      { mode: 'queue' }
    );

    expect(mocks.createQueueTask).toHaveBeenCalledTimes(1);
    const queueConfig = mocks.createQueueTask.mock.calls[0]?.[2];

    expect(queueConfig.buildTaskPayload()).toMatchObject({
      prompt: 'Queue this image',
      size: '1x1',
      model: 'gpt-image-2',
      params: {
        foo: 'bar',
        resolution: '4k',
        quality: 'high',
      },
    });
  });

  it('does not pass top-level count as adapter n in queue task params', async () => {
    mocks.createQueueTask.mockReturnValue({
      success: true,
      type: 'image',
      taskId: 'task-1',
    });

    await imageGenerationTool.execute(
      {
        prompt: 'Queue two image tasks',
        model: 'gpt-image-2',
        count: 2,
        params: {
          foo: 'bar',
        },
      },
      { mode: 'queue' }
    );

    const queueConfig = mocks.createQueueTask.mock.calls[0]?.[2];

    expect(queueConfig.buildTaskPayload()).toMatchObject({
      prompt: 'Queue two image tasks',
      params: {
        foo: 'bar',
      },
    });
    expect(queueConfig.buildTaskPayload().params).not.toHaveProperty('n');
    expect(queueConfig.buildTaskPayload().params).not.toHaveProperty('count');
  });

  it('passes PPT slide replacement metadata into queue task params', async () => {
    mocks.createQueueTask.mockReturnValue({
      success: true,
      type: 'image',
      taskId: 'task-1',
    });

    await imageGenerationTool.execute(
      {
        prompt: 'Regenerate a PPT slide',
        model: 'gpt-image-2',
        size: '16x9',
        autoInsertToCanvas: true,
        targetFrameId: 'frame-1',
        targetFrameDimensions: { width: 1920, height: 1080 },
        pptSlideImage: true,
        pptReplaceElementId: 'old-image',
      },
      { mode: 'queue' }
    );

    const queueConfig = mocks.createQueueTask.mock.calls[0]?.[2];

    expect(queueConfig.buildTaskPayload()).toMatchObject({
      prompt: 'Regenerate a PPT slide',
      size: '16x9',
      targetFrameId: 'frame-1',
      targetFrameDimensions: { width: 1920, height: 1080 },
      pptSlideImage: true,
      pptReplaceElementId: 'old-image',
    });
  });

  it('passes taskbar follow control metadata into queue task params', async () => {
    mocks.createQueueTask.mockReturnValue({
      success: true,
      type: 'image',
      taskId: 'task-1',
    });

    await imageGenerationTool.execute(
      {
        prompt: 'Generate a new target variant',
        replaceElementId: 'image-target',
        targetElementId: 'image-target',
        boundTargetFollowControlled: true,
      },
      { mode: 'queue' }
    );

    const queueConfig = mocks.createQueueTask.mock.calls[0]?.[2];

    expect(queueConfig.buildTaskPayload()).toMatchObject({
      prompt: 'Generate a new target variant',
      replaceElementId: 'image-target',
      targetElementId: 'image-target',
      boundTargetFollowControlled: true,
    });
  });
});
