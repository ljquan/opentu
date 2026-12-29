import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TaskType,
  type CanvasAssociationRef,
  type KnowledgeContextRef,
} from '../../types/task.types';

const createdTasks: Array<{ id: string; params: any; type: TaskType }> = [];

vi.mock('../../services/task-queue', () => ({
  taskQueueService: {
    createTask: vi.fn((params: any, type: TaskType) => {
      const task = {
        id: `task-${createdTasks.length + 1}`,
        params,
        type,
      };
      createdTasks.push(task);
      return task;
    }),
  },
}));

vi.mock('../../utils/settings-manager', () => ({
  geminiSettings: {
    get: vi.fn(() => ({})),
  },
  providerPricingCacheSettings: {
    get: vi.fn(() => []),
    update: vi.fn(),
  },
  createModelRef: (profileId: string, modelId: string) => ({
    profileId,
    modelId,
  }),
}));

vi.mock('../../utils/gemini-api', () => ({
  defaultGeminiClient: {
    sendChat: vi.fn(async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              segments: [
                {
                  duration: 8,
                  index: 1,
                  prompt: 'A continuous cinematic scene',
                },
              ],
            }),
          },
        },
      ],
    })),
  },
}));

vi.mock('../../services/model-adapters', () => ({
  getAdapterContextFromSettings: vi.fn(() => ({})),
  resolveAdapterForInvocation: vi.fn(() => null),
  GPT_IMAGE_EDIT_REQUEST_SCHEMAS: undefined,
  isGPTImageEditRequestSchema: vi.fn(() => false),
}));

vi.mock('../../services/audio-api-service', () => ({
  audioAPIService: {},
  extractAudioGenerationResult: vi.fn(),
}));

vi.mock('../../services/video-analysis-service', () => ({
  DEFAULT_ANALYSIS_PROMPT: '默认视频分析',
  executeVideoAnalysis: vi.fn(),
}));

describe('generation queue context passthrough', () => {
  const refs: KnowledgeContextRef[] = [
    {
      noteId: 'note-1',
      title: '品牌设定',
      updatedAt: 123,
    },
  ];
  const canvasAssociations: CanvasAssociationRef[] = [
    {
      referenceId: 'ref-image-1',
      boardId: 'board-1',
      elementId: 'image-1',
      kind: 'image',
      label: '产品主图',
    },
  ];
  const workflowGenerationTarget = {
    documentId: 'workflow-document-1',
    frameId: 'workflow-frame-1',
    inputReferences: [],
  };

  beforeEach(() => {
    createdTasks.length = 0;
  });

  it('accepts an empty prompt only for the Nano Banana 3 upscale image task', async () => {
    const { createImageTask } = await import('./image-generation');
    const { validateGenerationParams } = await import('../../utils/validation-utils');
    const model = 'gemini-nano-banana-3';
    const input = { model, modelRef: { modelId: model, profileId: 'gw-b' }, prompt: '', size: 'auto',
      referenceImages: ['data:image/png;base64,AAAA'], params: { bananaOperation: 'UPSCALE', imageSize: '4K' } };
    const result = await createImageTask(input);
    expect(result.success).toBe(true);
    expect(createdTasks[0].params).toMatchObject(input);
    expect(validateGenerationParams(createdTasks[0].params, TaskType.IMAGE).valid).toBe(true);
    expect((await createImageTask({ ...input, params: {} })).success).toBe(false);
  });

  it('keeps lightweight refs on image queue tasks', async () => {
    const { createImageTask } = await import('./image-generation');

    await createImageTask({
      prompt: '生成品牌海报',
      knowledgeContextRefs: refs,
      canvasAssociations,
    });

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.IMAGE,
      params: {
        prompt: '生成品牌海报',
        knowledgeContextRefs: refs,
        canvasAssociations,
      },
    });
  });

  it('keeps lightweight refs on video queue tasks', async () => {
    const { createVideoTask } = await import('./video-generation');

    await createVideoTask({
      prompt: '生成品牌短片',
      model: 'veo3',
      knowledgeContextRefs: refs,
      canvasAssociations,
    });

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.VIDEO,
      params: {
        prompt: '生成品牌短片',
        knowledgeContextRefs: refs,
        canvasAssociations,
      },
    });
  });

  it('preserves MiniMax-H3 2K resolution on video queue tasks', async () => {
    const { createVideoTask } = await import('./video-generation');

    await createVideoTask({
      prompt: '生成高清品牌短片',
      model: 'MiniMax-H3',
      size: '2k',
    });

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.VIDEO,
      params: {
        model: 'MiniMax-H3',
        size: '2K',
      },
    });
  });

  it('uses MiniMax-H3 model defaults on video queue tasks', async () => {
    const { createVideoTask } = await import('./video-generation');

    await createVideoTask({
      prompt: '生成默认规格品牌短片',
      model: 'MiniMax-H3',
    });

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.VIDEO,
      params: {
        model: 'MiniMax-H3',
        size: '768P',
        duration: 5,
      },
    });
  });

  it('keeps taskbar follow control metadata on video queue tasks', async () => {
    const { createVideoTask } = await import('./video-generation');

    await createVideoTask({
      prompt: '生成新视频',
      model: 'veo3',
      replaceElementId: 'video-target',
      sourcePrompt: '原视频',
      boundTargetFollowControlled: true,
    });

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.VIDEO,
      params: {
        replaceElementId: 'video-target',
        boundTargetFollowControlled: true,
      },
    });
  });

  it('snapshots canvas refs into long-video chain metadata', async () => {
    const { createLongVideoTask } = await import('./long-video-generation');
    const submittedAssociations = canvasAssociations.map((association) => ({
      ...association,
    }));

    await createLongVideoTask({
      prompt: '生成连续的品牌长片',
      totalDuration: 8,
      segmentDuration: 8,
      canvasAssociations: submittedAssociations,
    });
    submittedAssociations[0].label = '提交后修改';

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.VIDEO,
      params: {
        longVideoMeta: {
          canvasAssociations,
        },
      },
    });
  });

  it('keeps the workflow target in long-video chain metadata without exposing it on segment tasks', async () => {
    const { createLongVideoTask } = await import('./long-video-generation');

    await createLongVideoTask({
      prompt: '生成连续的工作流长片',
      totalDuration: 8,
      segmentDuration: 8,
      workflowGenerationTarget,
    });

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.VIDEO,
      params: {
        longVideoMeta: {
          workflowGenerationTarget,
        },
      },
    });
    expect(createdTasks[0].params.workflowGenerationTarget).toBeUndefined();
  });

  it('keeps lightweight refs on audio queue tasks', async () => {
    const { generateAudio } = await import('./audio-generation');

    await generateAudio(
      {
        prompt: '生成品牌音乐',
        knowledgeContextRefs: refs,
        canvasAssociations,
      },
      { mode: 'queue' }
    );

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.AUDIO,
      params: {
        prompt: '生成品牌音乐',
        knowledgeContextRefs: refs,
        canvasAssociations,
      },
    });
  });

  it('passes native v2 arrays and booleans to the audio task without requiring unrelated prompt text', async () => {
    const { generateAudio } = await import('./audio-generation');
    const params = { sunoV2Body: { music_id: 'm', formats: ['mp3', 'wav'] }, sunoV2Resources: [{ id: 'm', kind: 'music_id', profileId: 'p' }] };
    const result = await generateAudio({ prompt: '', model: 'suno/download', params }, { mode: 'queue' });
    expect(result.success).toBe(true);
    expect(createdTasks[0]).toMatchObject({ type: TaskType.AUDIO, params: { model: 'suno/download', params } });
    expect(createdTasks[0].params.prompt).toBe('多格式导出');
  });

  it('does not queue unavailable Suno aliases', async () => {
    const { generateAudio } = await import('./audio-generation');
    expect((await generateAudio({ prompt: 'test', model: 'suno_persona_unknown' }, { mode: 'queue' })).success).toBe(false);
    expect(createdTasks).toHaveLength(0);
  });

  it.each([
    ['suno/create-voice', { audio_url: 'https://cdn.test/voice.wav' }, []],
    ['suno/add-instrumental', { custom: true, music_id: 'm' }, [{ id: 'm', kind: 'music_id', profileId: 'p' }]],
    ['suno/add-vocals', { custom: true, music_id: 'm' }, [{ id: 'm', kind: 'music_id', profileId: 'p' }]],
  ])('queues catalogued v2 model %s', async (model, sunoV2Body, sunoV2Resources) => {
    const { generateAudio } = await import('./audio-generation');
    expect((await generateAudio({ prompt: '', model, params: { sunoV2Body, sunoV2Resources } }, { mode: 'queue' })).success).toBe(true);
    expect(createdTasks).toHaveLength(1);
  });

  it('does not replace a missing native music prompt with an action label without an explicit body', async () => {
    const { generateAudio } = await import('./audio-generation');
    expect((await generateAudio({ prompt: '', model: 'suno/music' }, { mode: 'queue' })).success).toBe(false);
    expect(createdTasks).toHaveLength(0);
  });

  it('keeps lightweight canvas refs on text queue tasks', async () => {
    const { generateText } = await import('./text-generation');

    await generateText(
      {
        prompt: '生成品牌文案',
        knowledgeContextRefs: refs,
        canvasAssociations,
      },
      { mode: 'queue' }
    );

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.CHAT,
      params: {
        prompt: '生成品牌文案',
        knowledgeContextRefs: refs,
        canvasAssociations,
      },
    });
  });

  it('keeps taskbar follow control metadata on text queue tasks', async () => {
    const { generateText } = await import('./text-generation');

    await generateText(
      {
        prompt: '生成新文案',
        replaceElementId: 'text-target',
        sourcePrompt: '原文案',
        boundTargetFollowControlled: true,
      },
      { mode: 'queue' }
    );

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.CHAT,
      params: {
        replaceElementId: 'text-target',
        boundTargetFollowControlled: true,
      },
    });
  });

  it('keeps refs on video prompt-start tasks without requiring a video file', async () => {
    const { videoAnalyzeTool } = await import('./video-analyze');

    await videoAnalyzeTool.execute(
      {
        prompt: '为新品生成爆款视频提示词',
        videoAnalyzerAction: 'prompt-generate',
        videoAnalyzerProductInfo: {
          prompt: '为新品生成爆款视频提示词',
          videoStyle: '电影感光影',
          videoModel: 'happy-horse-1.0-r2v',
          segmentDuration: 5,
        },
        knowledgeContextRefs: refs,
      },
      { mode: 'queue' }
    );

    expect(createdTasks[0]).toMatchObject({
      type: TaskType.CHAT,
      params: {
        videoAnalyzerAction: 'prompt-generate',
        videoAnalyzerPrompt: '为新品生成爆款视频提示词',
        videoAnalyzerProductInfo: {
          prompt: '为新品生成爆款视频提示词',
          videoStyle: '电影感光影',
          videoModel: 'happy-horse-1.0-r2v',
          segmentDuration: 5,
        },
        knowledgeContextRefs: refs,
      },
    });
  });
});
