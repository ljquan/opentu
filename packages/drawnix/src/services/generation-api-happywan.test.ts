import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskType } from '../types/task.types';
import { generationAPIService } from './generation-api-service';

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  poll: vi.fn(),
  image: vi.fn(),
  cache: vi.fn(),
}));
vi.mock('./model-adapters', () => ({
  resolveAdapterForInvocation: () => ({
    kind: 'video',
    generateVideo: mocks.generate,
  }),
  getAdapterContextFromSettings: () => ({
    baseUrl: 'https://video.example.test/v1',
    apiKey: 'test',
  }),
  GPT_IMAGE_EDIT_REQUEST_SCHEMAS: [],
}));
vi.mock('./video-api-service', () => ({
  videoAPIService: { resumePolling: mocks.poll },
}));
vi.mock('./task-queue', () => ({
  legacyTaskQueueService: {
    getTask: () => undefined,
    updateTaskStatus: vi.fn(),
    updateTaskProgress: vi.fn(),
  },
}));
vi.mock('./unified-cache-service', () => ({
  unifiedCacheService: { getImageForAI: mocks.image },
}));
vi.mock('./media-executor/fallback-utils', () => ({
  cacheRemoteUrl: mocks.cache,
  cacheRemoteUrls: vi.fn(),
}));
vi.mock('../utils/umami-analytics', () => ({
  analytics: {
    trackModelCall: vi.fn(),
    trackModelSuccess: vi.fn(),
    trackModelFailure: vi.fn(),
  },
}));
afterEach(() => {
  vi.clearAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe.each(['happywan', 'happywan-prime'])(
  '%s task generation results',
  (model) => {
    it('keeps original cached references and stores MOV metadata with the cached video', async () => {
      mocks.generate.mockResolvedValue({
        url: 'https://media.example.test/out.mov',
        format: 'mov',
        duration: 7.5,
        lastFrameUrl: 'https://media.example.test/tail.png',
      });
      mocks.cache.mockResolvedValue('/__aitu_cache__/video/task.mov');
      const result = await generationAPIService.generate(
        'task',
        {
          prompt: '',
          model,
          duration: -1,
          uploadedImages: [{ url: '/asset-library/original.png', type: 'url' }],
        },
        TaskType.VIDEO
      );
      expect(mocks.image).not.toHaveBeenCalled();
      expect(mocks.generate.mock.calls[0][1]).toMatchObject({
        model,
        duration: -1,
        referenceImages: ['/asset-library/original.png'],
      });
      expect(result).toMatchObject({
        url: '/__aitu_cache__/video/task.mov',
        format: 'mov',
        duration: 7.5,
        lastFrameUrl: 'https://media.example.test/tail.png',
      });
    });
    it('resumes the existing task and preserves fractional output duration and tail URL', async () => {
      vi.useFakeTimers();
      mocks.poll.mockResolvedValue({
        video_url: 'https://media.example.test/out.mov',
        seconds: '7.5',
        metadata: { last_frame_url: '/tail.png' },
      });
      expect(
        await generationAPIService.resumeVideoGeneration(
          'task',
          'existing',
          model
        )
      ).toMatchObject({
        format: 'mov',
        duration: 7.5,
        lastFrameUrl: 'https://video.example.test/tail.png',
      });
      expect(mocks.poll).toHaveBeenCalledOnce();
      expect(mocks.poll.mock.calls[0][0]).toBe('existing');
      expect(mocks.generate).not.toHaveBeenCalled();
    });
  }
);
