import { describe, expect, it, vi } from 'vitest';
import { KLING_45_MODEL as model } from '../constants/tuzi-video-models';
import { taskStorageReader } from '../services/task-storage-reader';
import type { Task } from '../types/task.types';
import {
  buildBatchVideoReferenceImages,
  prepareKling45Batch,
  waitForBatchVideoTask,
  getNonRetryableBatchVideoFailureReason,
} from './batch-video-generation';

function buildFailedTask(
  message: string,
  code = 'VIDEO_GENERATION_ERROR'
): Pick<Task, 'error'> {
  return {
    error: {
      code,
      message,
    },
  };
}

describe('batch-video-generation retry classification', () => {
  it('treats parameter HTTP failures as non-retryable', () => {
    const reason = getNonRetryableBatchVideoFailureReason(
      buildFailedTask(
        'Video submission failed: 400 - Invalid parameters: duration must be 5 or 10'
      )
    );

    expect(reason).toBe(
      'Video submission failed: 400 - Invalid parameters: duration must be 5 or 10'
    );
  });

  it('treats provider validation messages as non-retryable', () => {
    const reason = getNonRetryableBatchVideoFailureReason(
      buildFailedTask(
        'Kling image2video requires a reference image',
        'INVALID_ARGUMENT'
      )
    );

    expect(reason).toBe('Kling image2video requires a reference image');
  });

  it('treats Chinese parameter errors as non-retryable', () => {
    const reason = getNonRetryableBatchVideoFailureReason(
      buildFailedTask('参数错误：视频时长必须是 3~15 的整数')
    );

    expect(reason).toBe('参数错误：视频时长必须是 3~15 的整数');
  });

  it('treats IP infringement safety failures as non-retryable', () => {
    const reason = getNonRetryableBatchVideoFailureReason(
      buildFailedTask(
        'Input data is suspected of being involved in IP infringement.'
      )
    );

    expect(reason).toBe(
      'Input data is suspected of being involved in IP infringement.'
    );
  });

  it('keeps transient failures retryable', () => {
    const reason = getNonRetryableBatchVideoFailureReason(
      buildFailedTask('Video generation timeout'),
      'Polling timeout'
    );

    expect(reason).toBeNull();
  });

  it('keeps provider reCAPTCHA blocks retryable', () => {
    const reason = getNonRetryableBatchVideoFailureReason(
      buildFailedTask(
        '供应商风控拦截：当前视频模型触发 reCAPTCHA/异常流量校验，请换用 Seedance/Veo 其他模型或稍后重试。',
        'PROVIDER_RECAPTCHA_BLOCKED'
      )
    );

    expect(reason).toBeNull();
  });
});

describe('buildBatchVideoReferenceImages', () => {
  it('describes frame-mode references as first and last frames', () => {
    const result = buildBatchVideoReferenceImages({
      model: 'seedance-1.5-pro',
      firstFrameUrl: 'first-url',
      lastFrameUrl: 'last-url',
      extraReferenceUrls: ['style-url'],
      characterReferenceUrls: ['char-url'],
    });

    expect(result.referenceImages).toEqual(['first-url', 'last-url']);
    expect(result.referenceImageDescriptions).toEqual([
      '首帧图：只表示视频起始画面状态，视频必须从这张图开始，优先于故事上下文。',
      '尾帧图：只表示视频结束画面状态，视频应自然过渡到这张图，优先于故事上下文。',
    ]);
    expect(result.unusedCharacterReferenceUrls).toEqual(['char-url']);
  });

  it('keeps character references separate from global extras outside frame mode', () => {
    const result = buildBatchVideoReferenceImages({
      model: 'kling_video',
      firstFrameUrl: 'first-url',
      extraReferenceUrls: ['style-url'],
      characterReferenceUrls: ['char-url'],
    });

    expect(result.referenceImages?.[0]).toBe('char-url');
    expect(result.referenceImageDescriptions?.[0]).toContain('角色参考图');
    expect(result.referenceImageDescriptions?.[0]).toContain(
      '不表示时间顺序、动作或剧情'
    );
    expect(result.referenceImageDescriptions?.[1]).toContain(
      '优先于故事上下文'
    );
    expect(result.referenceImageDescriptions?.[2]).toContain('全局/补充参考图');
  });
});

describe('Kling 4.5 batch', () => {
  const first = 'https://img.example.org/start.png';
  const last = 'https://img.example.org/end.png';
  const cached = '/__aitu_cache__/image/1';
  const shot = { id: 'one', generated_first_frame_url: first };

  it('keeps both frame roles for loops', () => {
    const result = buildBatchVideoReferenceImages({ model, firstFrameUrl: first, lastFrameUrl: first });
    expect(result.referenceImages).toEqual([first, first]);
    expect(result.referenceImageDescriptions?.[1]).toContain('尾帧');
  });

  it.each([cached, 'http://192.168.1.1/img', 'blob:local', 'https://img.example.org/a.mp4', ''])(
    'rejects invalid frames across the entire batch before generation (%s)', url => {
      expect(() => prepareKling45Batch([
        { ...shot, generated_last_frame_url: last },
        { id: 'two', generated_first_frame_url: url },
      ], {})).toThrow(/分镜 2.*首帧/);
    }
  );

  it('requires a public ending frame when requested', () => {
    expect(() => prepareKling45Batch([{ ...shot, last_frame_prompt: 'end' }], {})).toThrow(/尾帧/);
    expect(() => prepareKling45Batch([{ ...shot, generated_last_frame_url: cached }], {})).toThrow(/尾帧/);
  });

  it('skips completed shots and uses the next public start for transitions', () => {
    const batch = prepareKling45Batch([
      { id: 'done', generated_video_url: 'done' }, shot,
      { id: 'two', generated_first_frame_url: last },
    ], {});
    expect(batch.has('done')).toBe(false);
    expect(batch.get('one')).toMatchObject({ firstFrameUrl: first, lastFrameUrl: last });
    expect(batch.get('two')?.lastFrameUrl).toBeUndefined();
  });

  it('uses explicit common frames once, without passing duplicate URL parameters', () => {
    const batch = prepareKling45Batch([{ id: 'one', generated_first_frame_url: cached }], {
      first_frame: first, last_frame: last, ratio: '16:9',
    });
    expect(batch.get('one')).toEqual({ firstFrameUrl: first, lastFrameUrl: last, extraParams: { ratio: '16:9' } });
  });

  it.each([33, 91])('waits for a single task for %i minutes or stops safely', async minutes => {
    vi.useFakeTimers();
    const start = Date.now();
    const read = vi.spyOn(taskStorageReader, 'getTask').mockImplementation(async () => (
      Date.now() - start >= minutes * 60000
        ? { status: 'completed', result: { url: 'done' } }
        : { status: 'processing' }
    ) as Task);
    try {
      const pending = waitForBatchVideoTask('original', undefined, model);
      const check = minutes === 33 ? expect(pending).resolves.toMatchObject({ success: true })
        : expect(pending).rejects.toThrow(/任务列表/);
      await vi.advanceTimersByTimeAsync(minutes * 60000);
      await check;
      expect(new Set(read.mock.calls.map(([id]) => id))).toEqual(new Set(['original']));
    } finally {
      read.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each(['failed', 'cancelled'])('ends the batch loop on %s without retry', async status => {
    const read = vi.spyOn(taskStorageReader, 'getTask').mockResolvedValue({ status } as Task);
    try {
      await expect(waitForBatchVideoTask('original', undefined, model)).rejects.toThrow(/任务列表/);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
    }
  });
});
