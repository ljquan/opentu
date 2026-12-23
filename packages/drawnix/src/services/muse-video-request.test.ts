import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTuziVideoRequest } from './tuzi-video-request';
import { MUSE_VIDEO_MODEL as model, MUSE_VIDEO_SIZES, MUSE_MEDIA_MIMES, getMuseFileMime } from '../constants/muse-video';
import { validateMimeType } from '../utils/asset-utils';
import { submitVideoGeneration, resumeVideoPolling } from './media-api/video-api';
import { getCompatibleParams, getStaticModelConfig } from '../constants/model-config';
import { getTuziVideoComposerParams } from '../constants/tuzi-video-models';
import { inferBindingsForProviderModel } from './provider-routing/binding-inference';
import { resolveCompletedVideoUrl } from './video-binding-utils';
import { getTuziVideoResultMetadata } from './tuzi-video-result';
import { parseAIInput } from '../utils/ai-input-parser';
import { convertDirectGenerationToWorkflow } from '../components/ai-input-bar/workflow-converter';
import { validateCanvasAssociationCapability } from '../components/ai-input-bar/canvas-association-resolver';
import { unifiedCacheService } from './unified-cache-service';

const image = 'https://media.example.test/a.png';
const video = 'https://media.example.test/a.mp4';
const audio = 'https://media.example.test/a.wav';
const endpoint = { baseUrl: 'https://video.example.test/v1', apiKey: 'test' };
const request = { model, prompt: 'animate' };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function wire(extra: Partial<Parameters<typeof submitVideoGeneration>[0]> = {}) {
  const fetchImpl = vi.fn().mockResolvedValue(Response.json({ task_id: 'task_accepted', status: 'queued' }));
  await expect(submitVideoGeneration({ ...request, ...extra }, { ...endpoint, fetchImpl })).resolves.toBe('task_accepted');
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [url, init] = fetchImpl.mock.calls[0];
  expect(String(url)).toBe(endpoint.baseUrl + '/videos');
  expect(init.method).toBe('POST');
  expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  return JSON.parse(String(init.body));
}

describe('Muse 2.0 contract', () => {
  it('registers the exact model, JSON binding and parameter controls', async () => {
    const config = getStaticModelConfig(model)!;
    expect(config.type).toBe('video');
    const binding = inferBindingsForProviderModel({ id: 'p', name: 'Tuzi', providerType: 'openai-compatible', ...endpoint, enabled: true }, config)[0];
    expect(binding).toMatchObject({ protocol: 'openai.async.video', requestSchema: 'tuzi.video.generation-json', submitPath: '/videos', metadata: { video: { durationField: 'duration' } } });
    expect(getCompatibleParams(model).map(p => p.id)).toEqual(expect.arrayContaining(['duration', 'size', 'ratio', 'muse_previous_video']));
    expect(await wire()).toEqual({ ...request, duration: 10, resolution: '720p', ratio: '16:9' });
  });
  it.each([4, 30, '4', '30', 'auto', -1, '-1'])('preserves duration %s', async duration => {
    expect((await wire({ duration })).duration).toBe(['auto', -1, '-1'].includes(duration) ? 'auto' : Number(duration));
  });
  it.each(Object.entries(MUSE_VIDEO_SIZES))('normalizes %s to %s', async (size, ratio) => {
    expect(await wire({ size })).toMatchObject({ resolution: '720p', ratio });
  });
  it('combines ordered media, strict inline data and continuation', async () => {
    const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
    const resolve = vi.fn(async () => gif);
    const body = await buildTuziVideoRequest({ ...request, prompt: '@Image1 @Video1 @Audio1', referenceImages: ['blob:local'], params: {
      video_media: [{ type: 'video', url: video, duration: 4 }, { type: 'audio', url: audio }],
      previous_video: { video_id: 'task_owned' },
    } }, resolve);
    expect(body).toMatchObject({ reference_images: [{ image_url: gif }], reference_videos: [{ video_url: video }], reference_audios: [{ audio_url: audio }], previous_video: { video_id: 'task_owned' } });
    expect(resolve).toHaveBeenCalledExactlyOnceWith('blob:local');
  });
  it.each(MUSE_MEDIA_MIMES.audio)('stores and submits supported local audio %s', async mime => {
    const detectedMime = getMuseFileMime({ type: mime, name: 'reference' });
    expect(detectedMime).toBe(mime);
    expect(validateMimeType(detectedMime!)).toEqual({ valid: true });
    const audio_url = `data:${mime};base64,YWJj`;
    expect(await wire({ params: { reference_audios: [{ audio_url }] } })).toMatchObject({ reference_audios: [{ audio_url }] });
  });
  it('builds repeatable requests without modifying any input media arrays', async () => {
    const input = { ...request, params: {
      reference_images: [{ image_url: image }],
      reference_videos: [{ video_url: video }],
      reference_audios: [{ audio_url: audio }],
      video_media: [
        { type: 'image', url: 'https://media.example.test/b.png' },
        { type: 'video', url: 'https://media.example.test/b.mp4', duration: 4 },
        { type: 'audio', url: 'https://media.example.test/b.wav' },
      ],
    } };
    const original = structuredClone(input);
    const first = await buildTuziVideoRequest(input);
    const second = await buildTuziVideoRequest(input);
    expect(second).toEqual(first);
    expect(input).toEqual(original);
    expect(first).toMatchObject({
      reference_images: [{ image_url: image }, { image_url: 'https://media.example.test/b.png' }],
      reference_videos: [{ video_url: video }, { video_url: 'https://media.example.test/b.mp4' }],
      reference_audios: [{ audio_url: audio }, { audio_url: 'https://media.example.test/b.wav' }],
    });
  });
  it.each([video, 'task_owned', 'video_owned'])('supports the explicit continuation control %s', async value => {
    expect(await wire({ params: { muse_previous_video: value } })).toMatchObject({ previous_video: /^(?:task|video)_/.test(value) ? { video_id: value } : { video_url: value } });
  });
  it.each([['reference_images', 'image_url', 20, image], ['reference_videos', 'video_url', 5, video], ['reference_audios', 'audio_url', 5, audio]] as const)('enforces %s count', async (key, field, count, url) => {
    expect(await wire({ params: { [key]: Array(count).fill({ [field]: url }) } })).toHaveProperty(key);
    await expect(buildTuziVideoRequest({ ...request, params: { [key]: Array(count + 1).fill({ [field]: url }) } })).rejects.toThrow('数量超限');
  });
  it('carries current canvas image/video/audio through workflow conversion', async () => {
    const selection = { images: [image], graphics: [], texts: [], videos: [video], audios: [audio], videoDurations: [4], audioDurations: [3] };
    const params = getTuziVideoComposerParams(model, { duration: '-1', size: '720p', ratio: '9:16', reference_images: 'old', video_media: 'old', muse_previous_video: 'task_owned' });
    expect(validateCanvasAssociationCapability({ modelId: model, generationType: 'video', content: [{ type: 'video', url: video, name: 'v' }, { type: 'audio', url: audio, name: 'a' }] })).toEqual([]);
    const parsed = parseAIInput('@Image1 @Video1 @Audio1', selection, { modelId: model, generationType: 'video', params });
    const args = convertDirectGenerationToWorkflow(parsed, selection.images).steps[0].args;
    expect(await wire({ prompt: String(args.prompt), duration: args.seconds as string, size: args.size as string, referenceImages: args.referenceImages as string[], params: args.params as Record<string, unknown> })).toMatchObject({ duration: 'auto', ratio: '9:16', reference_images: [{ image_url: image }], reference_videos: [{ video_url: video }], reference_audios: [{ audio_url: audio }], previous_video: { video_id: 'task_owned' } });
  });
  it('counts Unicode characters rather than UTF-16 units', async () => {
    expect(await buildTuziVideoRequest({ ...request, prompt: '😀'.repeat(32000) })).toHaveProperty('prompt');
    await expect(buildTuziVideoRequest({ ...request, prompt: '😀'.repeat(32001) })).rejects.toThrow('32000');
  });
});

describe('Muse rejects invalid requests before POST', () => {
  it.each([
    { duration: 3 }, { duration: 31 }, { duration: 4.5 }, { duration: '4x' }, { duration: '' }, { duration: NaN },
    { prompt: '' }, { size: '1080p' }, { params: { ratio: '2:1' } }, { params: { resolution: '1080p' } },
    { duration: 4, params: { seconds: 5 } }, { size: '720x1280', params: { ratio: '16:9' } },
    { params: { seed: 1 } }, { params: { audio: false } },
    { prompt: '@Image1' }, { prompt: '@Video0' }, { prompt: '@Audio2', params: { reference_audios: [{ audio_url: audio }] } },
    { referenceImages: [image], params: { reference_images: [{ image_url: image }] } },
    { referenceImages: [image], params: { input_reference: image } },
    { params: { reference_videos: [{ video_url: video, video_id: 'task_owned' }] } },
    { params: { reference_videos: [{ video_id: 'foreign_id' }] } },
    { params: { previous_video: { video_id: 'task_' + 'x'.repeat(252) } } },
    { params: { previous_video: { video_id: 'video_' + 'x'.repeat(252) } } },
    { params: { previous_video: { video_url: video }, muse_previous_video: 'task_owned' } },
    { params: { video_media: [{ type: 'video', url: video, duration: 3 }] } },
    { params: { video_media: [{ type: 'video', url: video, duration: 20 }, { type: 'video', url: video, duration: 11 }] } },
    { params: { reference_videos: [{ video_url: 'https://api.example.test/v1/videos/task_x/content' }] } },
    { referenceImages: ['http://localhost/test.png'] }, { referenceImages: ['https://name:password@example.test/a.png'] },
    { referenceImages: ['data:image/png;base64,YQ='] }, { referenceImages: ['data:image/png;base64,YR=='] },
    { referenceImages: ['data:image/bmp;base64,YWJj'] },
  ])('rejects case %#', async invalid => {
    const send = vi.fn();
    await expect(submitVideoGeneration({ ...request, ...invalid }, { ...endpoint, fetchImpl: send })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it('does not POST when local media cannot be read', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('missing local file'));
    await expect(submitVideoGeneration({ ...request, referenceImages: ['blob:missing'] }, { ...endpoint, fetchImpl })).rejects.toThrow('missing');
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith('blob:missing', expect.objectContaining({ signal: undefined }));
  });
  it('rejects oversized pictures before Base64 decoding', async () => {
    await expect(buildTuziVideoRequest({ ...request, referenceImages: ['data:image/png;base64,' + 'A'.repeat(4 * Math.ceil(50 * 1024 * 1024 / 3) + 4)] })).rejects.toThrow('大小');
  });
});

describe('Muse polling and content delivery', () => {
  it('resumes with GET only and keeps actual output duration and task ID', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(Response.json({ id: 'task_existing', status: 'in_progress' })).mockResolvedValueOnce(Response.json({ id: 'task_existing', status: 'completed', duration: 7.4, size: '1280x720', metadata: { url: '/output/result.mp4' } })).mockResolvedValueOnce(new Response('', { status: 404 }));
    expect(await resumeVideoPolling('task_existing', { ...endpoint, fetchImpl, defaultModel: model }, { interval: 1 })).toMatchObject({ url: 'https://video.example.test/output/result.mp4', duration: 7.4, width: 1280, height: 720, videoTaskId: 'task_existing' });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchImpl.mock.calls) expect(init?.method || 'GET').toBe('GET');
  });
  it('surfaces a terminal failure without reposting', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({ id: 'task_failed', status: 'failed', error: { message: 'rejected input' } }));
    await expect(resumeVideoPolling('task_failed', { ...endpoint, fetchImpl, defaultModel: model })).rejects.toThrow('rejected input');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('downloads same-origin content with the original authorization', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(new Blob(['video'], { type: 'video/mp4' })));
    vi.spyOn(unifiedCacheService, 'cacheMediaFromBlob').mockResolvedValue(undefined);
    const provider = { profileId: 'p', profileName: 'Tuzi', providerType: 'openai-compatible', authType: 'bearer' as const, ...endpoint };
    await resolveCompletedVideoUrl({ video_url: '/v1/videos/task_existing/content' }, { videoId: 'task_existing', modelId: model, provider, fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe(endpoint.baseUrl + '/videos/task_existing/content');
    expect(new Headers(fetcher.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer test');
  });
  it('caches provider content even when the response includes a cross-origin video URL', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(new Blob(['video'], { type: 'video/mp4' })));
    const cache = vi.spyOn(unifiedCacheService, 'cacheMediaFromBlob').mockResolvedValue(undefined);
    const provider = { profileId: 'p', profileName: 'ePhone', providerType: 'openai-compatible', authType: 'bearer' as const, ...endpoint };
    const result = await resolveCompletedVideoUrl({ video_url: 'https://cdn.example.test/video.mp4' }, { videoId: 'video_existing', modelId: model, provider, fetcher });
    expect(result).toBe('/__aitu_cache__/video/video_existing.mp4');
    expect(cache).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe(endpoint.baseUrl + '/videos/video_existing/content');
    expect(new Headers(fetcher.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer test');
  });
  it('does not replace aborted content downloads with a remote URL', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => {
      controller.abort();
      throw new DOMException('cancelled', 'AbortError');
    });
    const provider = { profileId: 'p', profileName: 'ePhone', providerType: 'openai-compatible', ...endpoint };
    await expect(resolveCompletedVideoUrl({ video_url: 'https://cdn.example.test/video.mp4' }, { videoId: 'video_existing', modelId: model, provider, fetcher, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('falls back to external content when /content is unavailable without sending credentials to the CDN', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('', { status: 404 }));
    const provider = { profileId: 'p', profileName: 'Tuzi', providerType: 'openai-compatible', ...endpoint };
    expect(await resolveCompletedVideoUrl({ video_url: 'https://cdn.example.test/v1/videos/x/content' }, { videoId: 'task_existing', modelId: model, provider, fetcher })).toBe('https://cdn.example.test/v1/videos/x/content');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe(endpoint.baseUrl + '/videos/task_existing/content');
    expect(getTuziVideoResultMetadata(model, {})).toEqual({ duration: undefined });
    expect(getTuziVideoResultMetadata(model, { duration: 'auto' })).toEqual({ duration: undefined });
  });
});
