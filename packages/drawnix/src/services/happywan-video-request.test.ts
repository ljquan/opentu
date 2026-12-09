import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTuziVideoRequest } from './tuzi-video-request';
import { HAPPYWAN_REQUEST_MAX_BYTES } from './happywan-video-request';
import { HAPPYWAN_MODEL_IDS } from '../constants/happywan-video-models';
import {
  getCompatibleParams,
  getStaticModelConfig,
  ModelVendor,
} from '../constants/model-config';
import {
  getTuziVideoModelConfig,
  getTuziVideoComposerParams,
} from '../constants/tuzi-video-models';
import {
  submitVideoGeneration,
  resumeVideoPolling,
} from './media-api/video-api';
import { getHappyWanResultMetadata } from './happywan-video-result';
import { inferBindingsForProviderModel } from './provider-routing/binding-inference';
import { getEffectiveVideoCompatibleParams } from './video-binding-utils';
import { validateCanvasAssociationCapability } from '../components/ai-input-bar/canvas-association-resolver';
import { parseAIInput } from '../utils/ai-input-parser';
import { convertDirectGenerationToWorkflow } from '../components/ai-input-bar/workflow-converter';

const image = 'https://media.example.test/a.png';
const video = 'https://media.example.test/a.mp4';
const audio = 'https://media.example.test/a.wav';
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
const wav = `data:audio/wav;base64,${btoa(
  'RIFF0000WAVEfmt ' + '0'.repeat(32)
)}`;
const endpoint = { baseUrl: 'https://video.example.test/v1', apiKey: 'test' };
afterEach(() => vi.restoreAllMocks());

async function wire(request: Parameters<typeof submitVideoGeneration>[0]) {
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(
      Response.json({ id: 'task_accepted', status: 'queued' })
    );
  await expect(
    submitVideoGeneration(request, { ...endpoint, fetchImpl })
  ).resolves.toBe('task_accepted');
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [url, init] = fetchImpl.mock.calls[0];
  expect(String(url)).toBe('https://video.example.test/v1/videos');
  return JSON.parse(String(init.body));
}

describe.each(HAPPYWAN_MODEL_IDS)('%s native contract', (model) => {
  it('uses explicit fixed defaults and keeps its Qwen identity', async () => {
    expect(getStaticModelConfig(model)).toMatchObject({
      type: 'video',
      vendor: ModelVendor.QWEN,
    });
    expect(getTuziVideoModelConfig(model)?.imageUpload.maxCount).toBe(50);
    expect(await wire({ model, prompt: 'animate' })).toEqual({
      model,
      prompt: 'animate',
      duration: 5,
      resolution: '1080P',
      ratio: 'adaptive',
      reference_task_type: 'auto',
    });
    const ids = getCompatibleParams(model).map((p) => p.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'duration',
        'size',
        'ratio',
        'reference_task_type',
        'audio',
        'watermark',
        'return_last_frame',
        'output_format',
      ])
    );
    for (const id of ['seed', 'prompt_extend', 'file', 'link', 'video_media'])
      expect(ids).not.toContain(id);
    const profile = {
      id: 'p',
      name: 'Tuzi',
      providerType: 'openai-compatible',
      baseUrl: endpoint.baseUrl,
      apiKey: 'test',
      enabled: true,
    };
    const binding = inferBindingsForProviderModel(profile, {
      ...getStaticModelConfig(model)!,
      supportedEndpointTypes: ['openai-video'],
    })[0];
    expect(binding).toMatchObject({
      protocol: 'openai.async.video',
      requestSchema: 'tuzi.video.generation-json',
      submitPath: '/videos',
    });
    expect(binding.metadata?.video?.allowedDurations).toContain('-1');
    const duration = getEffectiveVideoCompatibleParams(model, binding).find(
      (p) => p.id === 'duration'
    );
    expect(duration?.options?.find((p) => p.value === '-1')?.label).toContain(
      '智能时长'
    );
    expect(duration?.options?.some((p) => p.value === '45')).toBe(true);
  });
  it.each([2, 45, -1])(
    'preserves duration %s and false controls',
    async (duration) => {
      expect(
        await wire({
          model,
          prompt: 'animate',
          duration,
          size: '480P',
          params: {
            audio: false,
            watermark: 'false',
            return_last_frame: 'true',
            output_format: 'mov',
            ratio: '21:9',
          },
        })
      ).toMatchObject({
        duration,
        resolution: '480P',
        audio: false,
        watermark: false,
        return_last_frame: true,
        output_format: 'mov',
        ratio: '21:9',
      });
    }
  );
  it('allows a last frame alone and empty prompt', async () => {
    expect(
      await wire({ model, prompt: '', params: { last_frame: png } })
    ).toMatchObject({ last_frame: png });
  });
  it.each([1, 2, 3, 50])(
    'maps %s ordered composer images automatically',
    async (count) => {
      const images = Array.from(
        { length: count },
        (_, i) => `https://media.example.test/${i}.png`
      );
      const body = await wire({ model, prompt: '', referenceImages: images });
      if (count <= 2) {
        expect(body.first_frame).toBe(images[0]);
        expect(body.last_frame).toBe(images[1]);
        expect(body).not.toHaveProperty('reference_images');
      } else expect(body.reference_images).toEqual(images);
    }
  );
  it('honors explicit reference mode even with a single image', async () => {
    const body = await wire({
      model,
      prompt: '',
      referenceImages: [image],
      params: { reference_task_type: 'reference' },
    });
    expect(body.reference_images).toEqual([image]);
    expect(body).not.toHaveProperty('first_frame');
  });
  it('combines local image, cached audio and public video without dropping MIME', async () => {
    const resolve = vi.fn(async () => wav);
    const body = await buildTuziVideoRequest(
      {
        model,
        prompt: '',
        referenceImages: [png],
        params: {
          video_media: [
            { type: 'reference_videos', url: video, duration: 20 },
            {
              type: 'reference_audio',
              url: '/asset-library/a.wav',
              duration: 10,
            },
          ],
        },
      },
      resolve
    );
    expect(body).toMatchObject({
      reference_images: [png],
      reference_videos: [video],
      reference_audio: [wav],
    });
    expect(resolve).toHaveBeenCalledExactlyOnceWith('/asset-library/a.wav');
  });
  it.each(['reference_videos', 'reference_audio'])(
    'accepts ten %s and rejects eleven',
    async (key) => {
      const value = key === 'reference_videos' ? video : audio;
      expect(
        await wire({
          model,
          prompt: '',
          params: { [key]: Array(10).fill(value) },
        })
      ).toHaveProperty(key, Array(10).fill(value));
      await expect(
        buildTuziVideoRequest({
          model,
          prompt: '',
          params: { [key]: Array(11).fill(value) },
        })
      ).rejects.toThrow('数量超限');
    }
  );
  it.each(['edit', 'extend'])(
    'submits %s with the documented constraints',
    async (action) => {
      const body = await wire({
        model,
        prompt: 'animate',
        duration: action === 'edit' ? -1 : 2,
        params: {
          reference_task_type: action,
          reference_videos: [video],
          ratio: 'adaptive',
        },
      });
      expect(body).toMatchObject({
        reference_task_type: action,
        reference_videos: [video],
      });
    }
  );
  it('passes current composer video/audio and ignores saved media and unsupported options', async () => {
    const clean = getTuziVideoComposerParams(model, {
      size: '480P',
      duration: '-1',
      audio: 'false',
      reference_task_type: 'reference',
      seed: '0',
      prompt_extend: 'true',
      video_media: 'old',
      first_frame: image,
    });
    const selection = {
      images: [image],
      graphics: [],
      texts: [],
      videos: [video],
      audios: [audio],
      audioDurations: [3],
      videoDurations: [10],
    };
    expect(
      validateCanvasAssociationCapability({
        modelId: model,
        generationType: 'video',
        content: [
          { type: 'video', url: video, name: 'v' },
          { type: 'audio', url: audio, name: 'a' },
        ],
      })
    ).toEqual([]);
    const parsed = parseAIInput('', selection, {
      modelId: model,
      generationType: 'video',
      params: clean,
    });
    const args = convertDirectGenerationToWorkflow(parsed, selection.images)
      .steps[0].args;
    const body = await wire({
      model,
      prompt: String(args.prompt),
      duration: args.seconds as string,
      size: args.size as string,
      referenceImages: args.referenceImages as string[],
      params: args.params as Record<string, unknown>,
    });
    expect(body).toMatchObject({
      reference_images: [image],
      reference_videos: [video],
      reference_audio: [audio],
      duration: -1,
      audio: false,
    });
    const tooLong = { ...selection, videoDurations: [46] };
    const invalid = convertDirectGenerationToWorkflow(
      parseAIInput('', tooLong, {
        modelId: model,
        generationType: 'video',
        params: clean,
      }),
      tooLong.images
    ).steps[0].args;
    await expect(
      buildTuziVideoRequest({
        model,
        prompt: '',
        referenceImages: invalid.referenceImages as string[],
        params: invalid.params as Record<string, unknown>,
      })
    ).rejects.toThrow('2–45 秒');

    for (const key of ['seed', 'prompt_extend', 'first_frame', 'video_media'])
      expect(body).not.toHaveProperty(key);
  });
});

describe('HappyWan failure boundaries', () => {
  it.each([
    { duration: 1 },
    { duration: 46 },
    { duration: 2.5 },
    { duration: 0 },
    { duration: '' },
    { size: '4k' },
    { params: { ratio: '2:1' } },
    { params: { audio: 'yes' } },
    { params: { output_format: 'webm' } },
    ...['seed', 'prompt_extend', 'file', 'link'].map((key) => ({
      params: { [key]: false },
    })),
    { prompt: '' },
    { prompt: 'a'.repeat(25001) },
    { params: { reference_task_type: 'edit', reference_videos: [video] } },
    {
      duration: -1,
      params: {
        reference_task_type: 'edit',
        reference_videos: [video],
        ratio: '16:9',
      },
    },
    {
      params: {
        reference_task_type: 'extend',
        reference_videos: [video],
        reference_audio: [audio],
      },
    },
    { params: { reference_task_type: 'reference', first_frame: image } },
    { params: { first_frame: image, reference_images: [image] } },
    { referenceImages: [image], params: { input_reference: image } },
    { referenceImages: Array(51).fill(image) },
    { params: { reference_videos: ['blob:video'] } },
    { params: { reference_videos: ['https://media.example.test/a.webm'] } },
    { params: { reference_audio: ['data:audio/mpeg;base64,YmFk'] } },
    { referenceImages: [png.split(',')[1]] },
    { params: { first_frame: video } },
    { params: { input: {} } },
    {
      params: {
        video_media: [{ type: 'reference_videos', url: video, duration: 1 }],
      },
    },
    {
      params: {
        video_media: [{ type: 'reference_audio', url: audio, duration: 46 }],
      },
    },
    {
      params: {
        video_media: Array(2).fill({
          type: 'reference_audio',
          url: audio,
          duration: 23,
        }),
      },
    },
    {
      params: {
        video_media: [
          { type: 'reference_videos', url: video, duration: 44 },
          { type: 'reference_videos', url: video },
        ],
      },
    },
    {
      params: {
        video_media: [{ type: 'reference_audio', url: audio, duration: '3' }],
      },
    },
    {
      params: {
        video_media: [
          { type: 'first_frame', url: image },
          { type: 'first_frame', url: image },
        ],
      },
    },
  ])('rejects invalid case %# before POST', async (invalid) => {
    const send = vi.fn();
    await expect(
      submitVideoGeneration(
        { model: 'happywan', prompt: 'animate', ...invalid },
        { ...endpoint, fetchImpl: send }
      )
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it('rejects oversized inline files before decoding or sending', async () => {
    for (const [key, prefix, bytes] of [
      ['first_frame', 'data:image/png;base64,', 20 * 1024 * 1024],
      ['reference_audio', 'data:audio/wav;base64,', 15 * 1024 * 1024],
    ] as const) {
      const value = prefix + 'A'.repeat(4 * Math.ceil(bytes / 3) + 256);
      const send = vi.fn();
      await expect(
        submitVideoGeneration(
          {
            model: 'happywan',
            prompt: '',
            params: { [key]: key === 'first_frame' ? value : [value] },
          },
          { ...endpoint, fetchImpl: send }
        )
      ).rejects.toThrow(/MiB/);
      expect(send).not.toHaveBeenCalled();
    }
  });
  it('enforces the aggregate memory budget before resolving a large list', async () => {
    const resolve = vi.fn();
    await expect(
      buildTuziVideoRequest(
        {
          model: 'happywan',
          prompt: '',
          referenceImages: ['x'.repeat(HAPPYWAN_REQUEST_MAX_BYTES + 1)],
        },
        resolve
      )
    ).rejects.toThrow('32 MiB');
    expect(resolve).not.toHaveBeenCalled();
  });
  it('does not assign unknown happywan suffixes this contract', async () => {
    expect(getTuziVideoModelConfig('happywan-next')).toBeUndefined();
    expect(
      await buildTuziVideoRequest({ model: 'happywan-next', prompt: 'a' })
    ).toBeNull();
  });
});

describe('HappyWan result recovery', () => {
  it('preserves MOV, fractional duration and a relative last-frame URL in shared polling', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        Response.json({
          id: 'task_existing',
          status: 'completed',
          model: 'happywan',
          video_url: 'https://media.example.test/result.mov',
          duration: 2.04,
          metadata: { last_frame_url: '/media/last.jpg' },
        })
      );
    const result = await resumeVideoPolling(
      'task_existing',
      {
        ...endpoint,
        defaultModel: 'happywan',
        params: { output_format: 'mov' },
        fetchImpl,
      },
      { interval: 1 }
    );
    expect(result).toMatchObject({
      format: 'mov',
      duration: 2.04,
      lastFrameUrl: 'https://video.example.test/media/last.jpg',
      url: 'https://media.example.test/result.mov',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1]?.method || 'GET').toBe('GET');
  });
  it('does not treat smart input duration or unsafe optional URLs as output metadata', () => {
    expect(
      getHappyWanResultMetadata(
        'happywan',
        { duration: -1, metadata: { last_frame_url: 'javascript:alert(1)' } },
        { output_format: 'mov' }
      )
    ).toEqual({ format: 'mov', duration: undefined });
    expect(getHappyWanResultMetadata('wan3.0-video', { duration: 5 })).toEqual(
      {}
    );
  });
});
