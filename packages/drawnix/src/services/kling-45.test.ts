import { describe, expect, it, vi } from 'vitest';
import {
  getStaticModelConfig,
  getCompatibleParams,
} from '../constants/model-config';
import {
  KLING_45_MODEL as model,
  KLING_45_RATIOS,
} from '../constants/tuzi-video-models';
import { buildTuziVideoRequest as build } from './tuzi-video-request';
import { getTuziVideoResultMetadata } from './tuzi-video-result';
import {
  getKlingDraftUpgrade,
  buildKlingDraftUpgradeParams,
} from './kling-45-upgrade';
import { TaskStatus, TaskType, type Task } from '../types/task.types';
import { inferBindingsForProviderModel } from './provider-routing/binding-inference';
import {
  submitVideoGeneration,
  resumeVideoPolling,
} from './media-api/video-api';
import { buildBatchVideoReferenceImages } from '../utils/batch-video-generation';

const prompt = 'open the flower';
const first = 'https://assets.example.org/bud.png';
const last = 'https://assets.example.org/flower.png';
const config = {
  defaultModel: model,
  baseUrl: 'https://api.tu-zi.com',
  apiKey: 'test',
};
const source = {
  id: 'local',
  type: TaskType.VIDEO,
  status: TaskStatus.COMPLETED,
  remoteId: 'task_draft',
  params: {
    model,
    size: '480p',
    prompt,
    duration: 4,
    referenceImages: [first],
    params: { ratio: '9:16' },
    modelRef: { modelId: model, profileId: 'source' },
  },
} as Task;

describe('Kling 4.5 Preview', () => {
  it('binds to unified JSON without the legacy Kling endpoint and controls', () => {
    const entry = getStaticModelConfig(model)!;
    expect(entry.videoDefaults).toEqual({
      duration: '5',
      size: '1080p',
      aspectRatio: '16:9',
    });
    const bindings = inferBindingsForProviderModel(
      {
        ...config,
        id: 'test',
        name: 'test',
        providerType: 'openai-compatible',
        enabled: true,
      },
      entry
    );
    expect(bindings.some((b) => b.protocol === 'kling.video')).toBe(false);
    expect(
      bindings.find((b) => b.protocol === 'openai.async.video')
    ).toMatchObject({
      submitPath: '/videos',
      pollPathTemplate: '/videos/{taskId}',
      requestSchema: 'tuzi.video.generation-json',
      metadata: { video: { durationField: 'duration', defaultDuration: '5' } },
    });
    expect(getCompatibleParams(model).map((p) => p.id)).toEqual([
      'duration',
      'size',
      'ratio',
      'first_frame',
      'last_frame',
    ]);
  });
  it('defaults to final output and preserves ordered batch frames', async () => {
    const { referenceImages } = buildBatchVideoReferenceImages({
      model,
      firstFrameUrl: first,
      lastFrameUrl: last,
    });
    expect(await build({ model, prompt, referenceImages })).toEqual({
      model,
      prompt,
      first_frame: first,
      last_frame: last,
      ratio: '16:9',
      draft: false,
      resolution: '1080p',
      duration: 5,
    });
    expect(() =>
      buildBatchVideoReferenceImages({ model, lastFrameUrl: last })
    ).toThrow('首帧');
  });
  it.each(KLING_45_RATIOS)(
    'supports %s, aliases, both duration boundaries and structured frames',
    async (ratio) => {
      expect(
        await build({
          model,
          prompt,
          params: { ratio, first_image: first, seconds: 4, draft: true },
        })
      ).toMatchObject({
        duration: 4,
        ratio,
        first_frame: first,
        draft: true,
        resolution: '480p',
      });
      expect(
        await build({
          model,
          prompt: '',
          duration: 45,
          params: {
            ratio,
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                role: 'first_frame',
                image_url: { url: first },
              },
              {
                type: 'image_url',
                role: 'last_frame',
                image_url: { url: last },
              },
            ],
          },
        })
      ).toEqual({
        model,
        prompt,
        duration: 45,
        ratio,
        first_frame: first,
        last_frame: last,
        draft: false,
        resolution: '1080p',
      });
    }
  );
  it.each([
    { duration: 3 },
    { duration: 46 },
    { duration: 4.2 },
    { prompt: ' ' },
    { size: '720p' },
    { params: { ratio: 'adaptive' } },
    { params: { draft: true, resolution: '1080p' } },
    { params: { draft: false, resolution: '480p' } },
    { params: { last_frame: last } },
    { params: { first_image: first, first_frame: first } },
    { params: { first_frame: 'http://10.0.0.2/file' } },
    { params: { first_frame: 'data:image/png;base64,AQID' } },
    { params: { first_frame: 'https://example.org/a.mp4' } },
    { prompt: '', duration: 5, params: { draft_task_id: 'task_a' } },
    { params: { draft_task_id: 'task_a' } },
    { params: { contents: [] } },
    { referenceImages: [first, last, first] },
    { params: { content: [{ type: 'text', text: prompt }] } },
    { params: { seconds: 5, duration: 5 } },
  ])('rejects invalid input before POST %#', async (input) => {
    const fetchImpl = vi.fn();
    await expect(
      submitVideoGeneration(
        { model, prompt, ...input },
        { ...config, fetchImpl }
      )
    ).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('creates a distinct upgrade preserving the original provider and no draft generation inputs', async () => {
    const upgrade = buildKlingDraftUpgradeParams(source);
    expect(upgrade.modelRef).toEqual(source.params.modelRef);
    expect(upgrade.sourceLocalTaskId).toBe('local');
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        Response.json({ task_id: 'task_new', status: 'queued' })
      );
    expect(await submitVideoGeneration(upgrade, { ...config, fetchImpl })).toBe(
      'task_new'
    );
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      model,
      draft_task_id: 'task_draft',
      resolution: '1080p',
    });
    expect(
      await build({
        model,
        prompt: '',
        params: {
          content: [{ type: 'draft_task', draft_task: { id: 'task_draft' } }],
        },
      })
    ).toEqual({ model, draft_task_id: 'task_draft', resolution: '1080p' });
    expect(source.params.referenceImages).toEqual([first]);
    expect(
      getKlingDraftUpgrade({ ...source, params: upgrade })
    ).toBeUndefined();
  });
  it('checks expiry and remote ID even for older results', () => {
    expect(getKlingDraftUpgrade(source)?.reason).toBeUndefined();
    expect(
      getKlingDraftUpgrade({ ...source, remoteId: undefined })?.reason
    ).toContain('ID');
    const result = {
      url: first,
      size: 0,
      format: 'mp4',
      ...getTuziVideoResultMetadata(model, {
        metadata: { upgrade_expires_at: '2023-01-01T00:00:00Z' },
      }),
    };
    expect(() => buildKlingDraftUpgradeParams({ ...source, result })).toThrow(
      '期限'
    );
  });
  it('surfaces provider failure on recovery and does not create another video', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        Response.json({
          id: 'task_draft',
          status: 'failed',
          error: { message: 'failed at provider' },
        })
      );
    await expect(
      resumeVideoPolling('task_draft', { ...config, fetchImpl })
    ).rejects.toThrow('failed at provider');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1].method).toBe('GET');
  });
  it('resumes using only GET and preserves actual seconds, relative URL and deadline', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        Response.json({
          id: 'task_draft',
          status: 'completed',
          seconds: '4.5',
          metadata: {
            url: '/media/sample.mp4',
            upgrade_expires_at: 1900000000,
          },
        })
      );
    const result = await resumeVideoPolling('task_draft', {
      ...config,
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new URL(fetchImpl.mock.calls[0][0]).pathname).toBe(
      '/v1/videos/task_draft'
    );
    expect(fetchImpl.mock.calls[0][1].method ?? 'GET').toBe('GET');
    expect(result).toMatchObject({
      duration: 4.5,
      url: config.baseUrl + '/media/sample.mp4',
      upgradeExpiresAt: 1900000000000,
      videoTaskId: 'task_draft',
    });
  });
});
