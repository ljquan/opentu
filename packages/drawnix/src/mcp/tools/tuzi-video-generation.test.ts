import { afterEach, describe, expect, it, vi } from 'vitest';
import { videoGenerationTool } from './video-generation';
import {
  validateGenerationParams,
  sanitizeGenerationParams,
} from '../../utils/validation-utils';

const mocks = vi.hoisted(() => ({ create: vi.fn(), generate: vi.fn() }));
vi.mock('../../services/task-queue', () => ({
  taskQueueService: { createTask: mocks.create },
}));
vi.mock('../../services/model-adapters', () => ({
  resolveAdapterForInvocation: () => ({
    kind: 'video',
    generateVideo: mocks.generate,
  }),
  getAdapterContextFromSettings: () => ({
    baseUrl: 'https://media.example.test/v1',
    apiKey: 'test',
  }),
}));
afterEach(() => vi.clearAllMocks());

describe('Tuzi MCP video generation', () => {
  it.each(['async', 'queue'] as const)('validates both Seedance 2.6 IDs before %s dispatch', async mode => {
    mocks.generate.mockResolvedValue({ url: 'https://example.test/result.mp4' });
    mocks.create.mockImplementation((params) => ({ id: 'local', params }));
    for (const model of ['doubao-seedance-2-6-261215', 'doubao-seedance-2-6-flash-261215']) {
      vi.clearAllMocks();
      for (const invalid of [
        { seconds: '0' }, { seconds: '1.5' }, { seconds: '30.9' }, { size: 'unknown' },
        ...(model.includes('flash') ? [] : [{ size: '480p' }]),
        { params: { resolution: '4k' } }, { params: { generate_audio: 'yes' } },
        { params: { generate_audio: false } }, { params: { generate_audio: 'false' } },
        { params: { return_last_frame: true } }, { params: { audio: false } },
        { referenceImages: ['one', 'two'] }, { params: { input_audios: ['audio'] } },
        { seconds: '1' }, { seconds: '3' }, { seconds: '4.5' }, { seconds: 'auto' },
        { seconds: '31' }, { size: '4k' }, { size: 720 }, { params: { ratio: '4:3' } },
        { params: { ratio: '16:9', aspect_ratio: '9:16' } },
        { params: { input_video: 'https://example.test/video.mp4' } },
        { params: { reference_audio: 'https://example.test/audio.mp3' } },
        { params: { seed: 4 } }, { params: { camera_fixed: true } },
        { params: { draft: true } }, { params: { output_format: 'mov' } },
      ]) {
        const result = await videoGenerationTool.execute({ model, prompt: 'animate', ...invalid }, { mode });
        expect(result.success, `${model} ${mode} ${JSON.stringify(invalid)}`).toBe(false);
      }
      expect(mocks.generate).not.toHaveBeenCalled();
      expect(mocks.create).not.toHaveBeenCalled();
      for (const [seconds, size] of [[undefined, undefined], ['4', model.includes('flash') ? '480p' : '720p'], ['8', '720p'], ['30', '1080p']]) {
        const result = await videoGenerationTool.execute({ model, prompt: 'animate', seconds, size }, { mode });
        expect(result.success).toBe(true);
        const sent = mode === 'async' ? mocks.generate.mock.calls.at(-1)![1] : mocks.create.mock.calls.at(-1)![0];
        expect(sent).toMatchObject({ model, duration: Number(seconds ?? '8'), size: size ?? '720p' });
      }
    }
  });
  it.each(['async', 'queue'] as const)('normalizes Muse auto duration before %s dispatch', async mode => {
    mocks.generate.mockResolvedValue({ url: 'https://example.test/result.mp4', duration: 6.5, videoTaskId: 'task_done' });
    mocks.create.mockImplementation((params, type) => {
      expect(validateGenerationParams(params, type).valid).toBe(true);
      expect(sanitizeGenerationParams(params).duration).toBe(-1);
      return { id: 'local', params };
    });
    const params = { previous_video: { video_id: 'task_previous' }, ratio: '9:16' };
    const result = await videoGenerationTool.execute({ model: 'muse-video-2.0', prompt: 'continue', seconds: 'auto', params }, { mode });
    expect(result.success).toBe(true);
    const submitted = mode === 'async' ? mocks.generate.mock.calls[0][1] : mocks.create.mock.calls[0][0];
    expect(submitted).toMatchObject({ model: 'muse-video-2.0', duration: -1, size: '720p', params });
    expect((await videoGenerationTool.execute({ model: 'muse-video-2.0', prompt: 'continue', seconds: '3' }, { mode })).success).toBe(false);
  });

  it.each(['async', 'queue'] as const)('validates Kling 4.5 before %s dispatch and supports promptless upgrade', async mode => {
    const model = 'kling-4.5-preview';
    mocks.generate.mockResolvedValue({ url: 'https://example.org/sample.mp4', videoTaskId: 'task_1' });
    mocks.create.mockImplementation((params, type) => {
      expect(validateGenerationParams(params, type).valid).toBe(true);
      return { id: 'local', params };
    });
    const invoke = (args: Record<string, unknown>) => videoGenerationTool.execute({ model, ...args }, { mode });
    expect((await invoke({ prompt: 'animate', seconds: '4.2' })).success).toBe(false);
    expect((await invoke({ params: { draft_task_id: 'task_1' }, count: 2 })).success).toBe(false);
    expect((await invoke({ prompt: 'animate', seconds: '4', params: { draft: true } })).success).toBe(true);
    expect((await invoke({ params: { draft_task_id: 'task_1' } })).success).toBe(true);
    const calls = mode === 'async' ? mocks.generate.mock.calls.map(call => call[1]) : mocks.create.mock.calls.map(call => call[0]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ model, duration: 4, size: '480p' });
    expect(calls[1]).toMatchObject({ model, prompt: '', size: '1080p', params: { draft_task_id: 'task_1' } });
  });
  it.each(['happywan', 'happywan-prime'])('preserves %s mixed media and smart duration in async and queue modes', async model => {
    const params = { reference_videos: ['https://media.example.test/a.mp4'], reference_task_type: 'edit', audio: false, return_last_frame: true, output_format: 'mov' };
    mocks.generate.mockResolvedValue({ url: 'https://media.example.test/result.mov', format: 'mov', duration: 7.5, lastFrameUrl: 'https://media.example.test/tail.png' });
    mocks.create.mockImplementation((input, type) => {
      expect(validateGenerationParams(input, type).valid).toBe(true);
      expect(sanitizeGenerationParams(input).duration).toBe(-1);
      return { id: 'local_task', params: input };
    });
    for (const mode of ['async', 'queue'] as const) {
      const result = await videoGenerationTool.execute({ model, prompt: '', seconds: '-1', size: '480P', params }, { mode });
      expect(result.success).toBe(true);
      const submitted = mode === 'async' ? mocks.generate.mock.calls[0][1] : mocks.create.mock.calls[0][0];
      expect(submitted).toMatchObject({ model, prompt: '', duration: -1, size: '480P', params });
      if (mode === 'async') expect(result.data).toMatchObject({ format: 'mov', duration: 7.5, lastFrameUrl: 'https://media.example.test/tail.png' });
    }
  });

  it.each(['async', 'queue'] as const)('preserves Vidu size, action and ordered images through the %s entry', async (mode) => {
    mocks.generate.mockResolvedValue({ url: 'https://media.example.test/result.mp4' });
    mocks.create.mockImplementation((params, type) => {
      expect(validateGenerationParams(params, type).valid).toBe(true);
      return { id: 'local_task', params };
    });
    const referenceImages = ['https://images.example.test/a.png', 'https://images.example.test/b.png'];
    const params = { vidu_action: 'referenceGenerate' };
    const result = await videoGenerationTool.execute({ model: 'viduq3-turbo', prompt: 'animate', seconds: '3', size: '540p', referenceImages, params }, { mode });
    expect(result.success).toBe(true);
    const submitted = mode === 'async' ? mocks.generate.mock.calls[0][1] : mocks.create.mock.calls[0][0];
    expect(submitted).toMatchObject({ model: 'viduq3-turbo', duration: 3, size: '540p', referenceImages, params });
  });
  it.each(['async', 'queue'] as const)(
    'allows image-only I2V through the %s tool entry',
    async (mode) => {
      mocks.generate.mockResolvedValue({
        url: 'https://media.example.test/result.mp4',
      });
      mocks.create.mockImplementation((params, type) => {
        expect(validateGenerationParams(params, type).valid).toBe(true);
        return { id: 'local_task', params: sanitizeGenerationParams(params) };
      });
      const result = await videoGenerationTool.execute(
        {
          model: 'happyhorse-1.1-i2v',
          referenceImages: ['https://media.example.test/a.png'],
        },
        { mode }
      );
      expect(result.success).toBe(true);
      if (mode === 'async')
        expect(mocks.generate.mock.calls[0][1]).toMatchObject({
          prompt: '',
          referenceImages: ['https://media.example.test/a.png'],
        });
      else expect(mocks.create.mock.calls[0][0].prompt).toBe('');
    }
  );
  it('preserves smart duration and media options while creating a task', async () => {
    mocks.create.mockImplementation((params, type) => {
      expect(validateGenerationParams(params, type).valid).toBe(true);
      expect(sanitizeGenerationParams(params).duration).toBe(-1);
      return { id: 'local_task', params };
    });
    const params = {
      reference_mode: 'mixed',
      audio: false,
      seed: 0,
      video_media: [
        { type: 'reference_videos', url: 'https://media.example.test/a.mp4' },
      ],
    };
    const result = await videoGenerationTool.execute(
      { model: 'wan3.0-video', prompt: 'animate', seconds: '-1', params },
      { mode: 'queue' }
    );
    expect(result.success).toBe(true);
    expect(mocks.create.mock.calls[0][0]).toMatchObject({
      duration: -1,
      params,
    });
  });
  it('restores the ratio encoded in a historical Gemini size before adapter execution', async () => {
    mocks.generate.mockResolvedValue({
      url: 'https://media.example.test/result.mp4',
    });
    await videoGenerationTool.execute(
      { model: 'gemini-omni-1.2-flash', prompt: 'animate', size: '2160x3840' },
      { mode: 'async' }
    );
    expect(mocks.generate.mock.calls[0][1]).toMatchObject({
      size: '4k',
      params: { ratio: '9:16' },
    });
  });
  it('allows native Gemini and Kling content through async and queue prompt checks', async () => {
    mocks.generate.mockResolvedValue({
      url: 'https://media.example.test/result.mp4',
    });
    mocks.create.mockImplementation((params, type) => {
      expect(validateGenerationParams(params, type).valid).toBe(true);
      return { id: 'local_task', params };
    });
    for (const mode of ['async', 'queue'] as const) {
      expect(
        (
          await videoGenerationTool.execute(
            {
              model: 'gemini-omni-1.2-flash',
              params: { input: [{ type: 'text', text: 'animate' }] },
            },
            { mode }
          )
        ).success
      ).toBe(true);
      expect(
        (
          await videoGenerationTool.execute(
            {
              model: 'kling-4.0',
              params: { contents: [{ type: 'prompt', text: 'animate' }] },
            },
            { mode }
          )
        ).success
      ).toBe(true);
    }
  });
  it.each(['async', 'queue'] as const)(
    'still requires prompt for text-only models in %s mode',
    async (mode) => {
      expect(
        (
          await videoGenerationTool.execute(
            { model: 'happyhorse-1.1-t2v', prompt: '' },
            { mode }
          )
        ).success
      ).toBe(false);
      expect(mocks.generate).not.toHaveBeenCalled();
      expect(mocks.create).not.toHaveBeenCalled();
    }
  );
});
