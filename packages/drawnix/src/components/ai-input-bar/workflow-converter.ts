import { isMuseVideoModel } from '../../constants/muse-video';
import { isHappyWanModel } from '../../constants/happywan-video-models';
import { KLING_45_MODEL, getTuziVideoModelConfig, type TuziVideoMedia } from '../../constants/tuzi-video-models';
import type { TaskError } from '../../types/shared/core.types';
import { isSunoNativeModel, getSunoNativeAction } from '../../services/suno-native';
/**
 * 场景转换器
 *
 * 将 AIInputBar 的4种发送场景转换为工作流定义
 *
 * 场景1: 只有选择元素，没有输入文字 -> 直接生成
 * 场景2: 输入内容有模型、参数 -> 解析后直接生成
 * 场景3: 输入内容指定了数量 -> 按数量生成
 * 场景4: 输入内容包含其他内容 -> 走 Agent 流程（调用文本模型获取工作流）
 */

import type { ParsedGenerationParams } from '../../utils/ai-input-parser';
import { getSunoV2Action, isSunoV2Model, isUnavailableSunoModel } from '../../services/suno-v2';
import { isSeedance2ModelId, isSeedance26ModelId, SEEDANCE_26_CAPABILITIES } from '../../utils/seedance-model';
import { isMiniMaxH3Model } from '../../services/video-binding-utils';
import {
  cleanLLMResponse,
  parseWorkflowJson,
} from '../../services/agent/tool-parser';
import {
  generateSystemPrompt,
  generateReferenceImagesPrompt,
  buildStructuredUserMessage,
} from '../../services/agent';
import { mcpRegistry } from '../../mcp/registry';
import type { SystemSkill } from '../../constants/skills';
import {
  SKILL_AUTO_ID,
  isSystemSkillId,
  findSystemSkillById,
} from '../../constants/skills';
import { SkillDSLParser } from './skill-dsl-parser';
import { SkillLLMParser } from './skill-llm-parser';
import type { SkillDSLVariables } from './skill-dsl.types';
import { preprocessExternalSkillContent } from '../../services/external-skill-parser';
import { applyMediaModelDefaultsToArgs } from '../../services/agent/media-model-routing';
import type { SkillOutputType } from './skill-media-type';
import { normalizeKnowledgeContextRefs } from '../../services/generation-context-service';
import type { KnowledgeContextRef } from '../../types/task.types';
import type { CanvasAssociationRef } from '../../types/shared/core.types';
import { snapshotCanvasAssociationRefs } from './canvas-association-state';
import type {
  WorkflowDefinition,
  WorkflowStep,
  WorkflowStepOptions,
} from './workflow-types';

export type {
  WorkflowDefinition,
  WorkflowStep,
  WorkflowStepOptions,
} from './workflow-types';

/**
 * 从 Markdown 卡片内容中解析 Suno 音乐生成字段。
 * 识别 `# 标题`、`标签: xxx` 行，剩余部分作为歌词/prompt。
 * 仅当 prompt 看起来像歌词格式（含 Suno 结构标签如 [Verse]）时才拆分。
 */
function parseSunoFieldsFromMarkdown(prompt: string): {
  title?: string;
  tags?: string;
  lyrics: string;
} {
  // 快速判断：没有 Suno 结构标签则不拆分
  if (
    !/\[(?:Intro|Verse|Chorus|Pre-Chorus|Bridge|Outro|Hook|Fade|Instrumental|Interlude)/i.test(
      prompt
    )
  ) {
    return { lyrics: prompt };
  }

  const lines = prompt.split('\n');
  let title: string | undefined;
  let tags: string | undefined;
  const lyricsLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();

    // # 标题（仅取第一个）
    if (!title && /^#\s+(.+)/.test(trimmed)) {
      title = trimmed.replace(/^#\s+/, '').trim();
      continue;
    }

    // 标签: xxx 或 Tags: xxx
    if (!tags && /^(?:标签|tags)\s*[:：]\s*(.+)/i.test(trimmed)) {
      tags = trimmed.replace(/^(?:标签|tags)\s*[:：]\s*/i, '').trim();
      continue;
    }

    lyricsLines.push(line);
  }

  // 去掉首尾空行
  while (lyricsLines.length > 0 && lyricsLines[0].trim() === '')
    lyricsLines.shift();
  while (
    lyricsLines.length > 0 &&
    lyricsLines[lyricsLines.length - 1].trim() === ''
  )
    lyricsLines.pop();

  return { title, tags, lyrics: lyricsLines.join('\n') };
}

/**
 * 生成唯一的工作流 ID
 *
 * 注意：之前使用基于内容哈希的 ID 来实现幂等性，但这会导致用户无法用相同提示词重复生成。
 * 防重复逻辑应该在 AI 输入框层面做（让用户确认），而不是在 SW 层面静默跳过。
 * 现在改为使用时间戳 + 随机字符串，确保每次提交都是唯一的工作流。
 */
function generateWorkflowId(): string {
  return `wf-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
}

const GENERATION_CONTEXT_MCP_TOOLS = new Set([
  'generate_image',
  'generate_video',
  'generate_long_video',
  'generate_audio',
  'generate_text',
]);
const CANVAS_ASSOCIATION_MCP_TOOLS = new Set([
  ...GENERATION_CONTEXT_MCP_TOOLS,
  'ai_analyze',
]);

function normalizeWorkflowKnowledgeContextRefs(
  refs?: KnowledgeContextRef[] | null
): KnowledgeContextRef[] {
  return normalizeKnowledgeContextRefs(refs);
}

function withKnowledgeContextRefs<T extends Record<string, unknown>>(
  args: T,
  refs: KnowledgeContextRef[]
): T {
  if (refs.length === 0) {
    return args;
  }
  return {
    ...args,
    knowledgeContextRefs: refs,
  };
}

function applyKnowledgeContextToWorkflowSteps(
  steps: WorkflowStep[],
  refs: KnowledgeContextRef[]
): WorkflowStep[] {
  if (refs.length === 0) {
    return steps;
  }

  return steps.map((step) => {
    if (
      !GENERATION_CONTEXT_MCP_TOOLS.has(step.mcp) ||
      step.args.knowledgeContextRefs
    ) {
      return step;
    }
    return {
      ...step,
      args: withKnowledgeContextRefs(step.args, refs),
    };
  });
}

function normalizeWorkflowCanvasAssociations(
  refs?: CanvasAssociationRef[] | null
): CanvasAssociationRef[] {
  return snapshotCanvasAssociationRefs(refs || []);
}

function applyCanvasAssociationsToWorkflowSteps(
  steps: WorkflowStep[],
  refs: CanvasAssociationRef[]
): WorkflowStep[] {
  return steps.map((step) => {
    if (!CANVAS_ASSOCIATION_MCP_TOOLS.has(step.mcp)) {
      return step;
    }
    const args = { ...step.args };
    if (refs.length === 0) {
      delete args.canvasAssociations;
    } else {
      args.canvasAssociations = refs.map((reference) => ({ ...reference }));
    }
    return {
      ...step,
      args,
    };
  });
}

function applyMediaDefaultsToWorkflowSteps(
  steps: WorkflowStep[],
  params: Pick<
    ParsedGenerationParams,
    | 'defaultModels'
    | 'defaultModelRefs'
    | 'modelId'
    | 'modelRef'
    | 'generationType'
  >,
  overrideSpecifiedModel = false
): WorkflowStep[] {
  return steps.map((step) => ({
    ...step,
    args: applyMediaModelDefaultsToArgs(
      step.mcp,
      { ...step.args },
      {
        defaultModels: params.defaultModels,
        defaultModelRefs: params.defaultModelRefs,
        contextModel: {
          id: params.modelId,
          type:
            params.generationType === 'agent'
              ? 'text'
              : (params.generationType as 'text' | 'image' | 'video' | 'audio'),
        },
        contextModelRef: params.modelRef,
        overrideSpecifiedModel,
      }
    ),
  }));
}

function applyReferenceImagesToWorkflowSteps(
  steps: WorkflowStep[],
  referenceImages: string[]
): WorkflowStep[] {
  if (referenceImages.length === 0) {
    return steps;
  }

  return steps.map((step) => {
    if (step.args.referenceImages) {
      return step;
    }

    const tool = mcpRegistry.getTool(step.mcp);
    const acceptsReferenceImages =
      step.mcp === 'generate_ppt' ||
      Boolean(tool?.inputSchema.properties?.referenceImages);

    if (!acceptsReferenceImages) {
      return step;
    }

    return {
      ...step,
      args: {
        ...step.args,
        referenceImages,
      },
    };
  });
}

/**
 * 场景1-3: 将直接生成场景转换为工作流定义
 *
 * 这些场景通过正则解析用户输入，直接生成图片/视频/音频/文本
 * 步骤中包含完整的工具调用信息（mcp、args、options），调用方可直接执行
 */
export function convertDirectGenerationToWorkflow(
  params: ParsedGenerationParams,
  referenceImages: string[] = []
): WorkflowDefinition {
  const {
    generationType,
    modelId,
    modelRef,
    isModelExplicit,
    prompt,
    userInstruction,
    rawInput,
    count,
    size,
    duration,
    extraParams,
    selection,
    defaultModels,
    defaultModelRefs,
    knowledgeContextRefs,
    canvasAssociations,
  } = params;
  const normalizedKnowledgeContextRefs =
    normalizeWorkflowKnowledgeContextRefs(knowledgeContextRefs);
  const normalizedCanvasAssociations =
    normalizeWorkflowCanvasAssociations(canvasAssociations);

  const steps: WorkflowStep[] = [];

  // 使用唯一 ID（每次提交都是新的工作流）
  const workflowId = generateWorkflowId();

  // 生成批次 ID（用于区分同一批次中的不同任务）
  const batchId = `wf_batch_${workflowId}`;

  // 根据数量创建多个生成步骤
  for (let i = 0; i < count; i++) {
    const stepId = `${workflowId}-step-${i + 1}`;

    // 通用的执行选项
    const options: WorkflowStepOptions = {
      mode: 'queue',
      batchId,
      batchIndex: i + 1,
      batchTotal: count,
      globalIndex: i + 1,
    };

    if (generationType === 'image') {
      // 构建图片生成参数，size 为 undefined 时不传（让模型自动决定）
      // 注意：batchId 等参数直接放在 args 中，确保传输时不会丢失
      const imageArgs: Record<string, unknown> = withKnowledgeContextRefs(
        {
          prompt,
          model: modelId,
          modelRef,
          workflowId,
          // 批量生成参数直接放在 args 中
          batchId,
          batchIndex: i + 1,
          batchTotal: count,
          globalIndex: i + 1,
        },
        normalizedKnowledgeContextRefs
      );
      if (size) {
        imageArgs.size = size;
      }
      if (referenceImages.length > 0) {
        const hasMaskImage =
          typeof selection?.maskImage === 'string' &&
          selection.maskImage.trim().length > 0 &&
          referenceImages.length === 1;
        imageArgs.referenceImages = hasMaskImage
          ? [referenceImages[0]]
          : referenceImages;
        if (hasMaskImage) {
          imageArgs.generationMode = 'image_edit';
          imageArgs.maskImage = selection.maskImage;
        }
      }
      const {
        generationMode,
        referenceImages: targetReferenceImages,
        maskImage: targetMaskImage,
        replaceElementId,
        targetElementId,
        anchorId,
        sourceTaskId,
        sourcePrompt,
        boundTargetFollowControlled,
        semanticReplacement,
        semanticReplacementOldName,
        semanticReplacementOldDescription,
        semanticReplacementBackgroundUrl,
        semanticReplacementReferenceUrl,
        semanticReplacementBackgroundElementId,
        semanticReplacementForegroundUrl,
        ...adapterExtraParams
      } = extraParams || {};
      if (
        generationMode === 'text_to_image' ||
        generationMode === 'image_to_image' ||
        generationMode === 'image_edit'
      ) {
        imageArgs.generationMode = generationMode;
      }
      if (
        Array.isArray(targetReferenceImages) &&
        targetReferenceImages.every((url) => typeof url === 'string') &&
        targetReferenceImages.length > 0
      ) {
        imageArgs.referenceImages = targetReferenceImages;
      }
      if (typeof targetMaskImage === 'string' && targetMaskImage.trim()) {
        imageArgs.maskImage = targetMaskImage;
      }
      if (replaceElementId) imageArgs.replaceElementId = replaceElementId;
      if (targetElementId) imageArgs.targetElementId = targetElementId;
      if (anchorId) imageArgs.anchorId = anchorId;
      if (sourceTaskId) imageArgs.sourceTaskId = sourceTaskId;
      if (sourcePrompt) imageArgs.sourcePrompt = sourcePrompt;
      if (boundTargetFollowControlled === true) {
        imageArgs.boundTargetFollowControlled = true;
      }
      if (semanticReplacement === true) {
        imageArgs.semanticReplacement = true;
      }
      if (typeof semanticReplacementOldName === 'string') {
        imageArgs.semanticReplacementOldName = semanticReplacementOldName;
      }
      if (typeof semanticReplacementOldDescription === 'string') {
        imageArgs.semanticReplacementOldDescription =
          semanticReplacementOldDescription;
      }
      if (typeof semanticReplacementBackgroundUrl === 'string') {
        imageArgs.semanticReplacementBackgroundUrl =
          semanticReplacementBackgroundUrl;
      }
      if (typeof semanticReplacementReferenceUrl === 'string') {
        imageArgs.semanticReplacementReferenceUrl =
          semanticReplacementReferenceUrl;
      }
      if (typeof semanticReplacementBackgroundElementId === 'string') {
        imageArgs.semanticReplacementBackgroundElementId =
          semanticReplacementBackgroundElementId;
      }
      if (typeof semanticReplacementForegroundUrl === 'string') {
        imageArgs.semanticReplacementForegroundUrl =
          semanticReplacementForegroundUrl;
      }
      // 透传额外参数（如 seedream_quality）
      if (Object.keys(adapterExtraParams).length > 0) {
        imageArgs.params = adapterExtraParams;
      }

      steps.push({
        id: stepId,
        mcp: 'generate_image',
        args: imageArgs,
        options,
        description: count > 1 ? `生成图片 (${i + 1}/${count})` : '生成图片',
        status: 'pending',
      });
    } else if (generationType === 'video') {
      // 构建视频生成参数，size 为 undefined 时不传（让模型自动决定）
      // 注意：batchId 等参数直接放在 args 中，确保传输时不会丢失
      const videoArgs: Record<string, unknown> = withKnowledgeContextRefs(
        {
          prompt,
          model: modelId,
          modelRef,
          seconds: duration || (isSeedance26ModelId(modelId) ? String(SEEDANCE_26_CAPABILITIES.defaultDuration) : '5'),
          workflowId,
          // 批量生成参数直接放在 args 中
          batchId,
          batchIndex: i + 1,
          batchTotal: count,
          globalIndex: i + 1,
        },
        normalizedKnowledgeContextRefs
      );
      if (size) {
        videoArgs.size = size;
      }
      if (referenceImages.length > 0) {
        videoArgs.referenceImages = referenceImages;
      }
      const {
        replaceElementId,
        sourcePrompt,
        boundTargetFollowControlled,
        ...adapterVideoParams
      } = extraParams || {};
      if (replaceElementId) {
        videoArgs.replaceElementId = replaceElementId;
      }
      if (sourcePrompt) {
        videoArgs.sourcePrompt = sourcePrompt;
      }
      if (boundTargetFollowControlled === true) {
        videoArgs.boundTargetFollowControlled = true;
      }
      // 透传额外参数（如 ratio）
      const videoParams: Record<string, unknown> = getTuziVideoModelConfig(modelId) || isSeedance26ModelId(modelId) ? { ...adapterVideoParams } : Object.fromEntries(
        Object.entries(extraParams || {}).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      );
      if (
        modelId === 'happyhorse-1.0-video-edit' &&
        selection?.videos?.[0] &&
        !videoParams.input_video
      ) {
        videoParams.input_video = selection.videos[0];
      }
      if (
        isSeedance2ModelId(modelId) &&
        selection?.videos?.[0] &&
        !videoParams.input_video
      ) {
        videoParams.input_video = selection.videos[0];
      }
      if (
        isMiniMaxH3Model(modelId) &&
        selection?.videos?.length &&
        !videoParams.input_videos
      ) {
        videoParams.input_videos = selection.videos;
      }
      if (isSeedance2ModelId(modelId)) {
        if (selection?.videos?.length && !videoParams.input_videos) {
          videoParams.input_videos = selection.videos;
        }
        if (selection?.audios?.length && !videoParams.input_audios) {
          videoParams.input_audios = selection.audios;
        }
      }
      if (modelId === 'wan3.0-video' && !videoParams.reference_mode) {
        videoParams.reference_mode = referenceImages.length > 2 ||
          selection?.videos?.length || selection?.audios?.length ||
          videoParams.file || videoParams.link ? 'mixed' : 'frames';
      }
      if (getTuziVideoModelConfig(modelId) && (selection?.videos?.length || selection?.audios?.length)) {
        let entries: TuziVideoMedia[] = [];
        try {
          const rawMedia = videoParams.video_media;
          const saved = typeof rawMedia === 'string' ? JSON.parse(rawMedia || '[]') : rawMedia ?? [];
          if (!Array.isArray(saved)) throw new Error('参考素材必须是列表');
          entries = [...saved];
        } catch { throw new Error('参考素材格式无效'); }
        if (modelId === 'gemini-omni-1.2-flash') {
          if (selection?.audios?.length) throw new Error('Gemini Omni 视频入口不支持音频参考');
          entries.push(...(selection?.videos || []).map((url) => ({ type: 'video', url })));
        } else if (isMuseVideoModel(modelId)) {
          entries.push(...(selection?.videos || []).map((url, index) => ({ type: 'video', url, duration: selection?.videoDurations?.[index] })), ...(selection?.audios || []).map((url) => ({ type: 'audio', url })));
        } else if (isHappyWanModel(modelId)) {
          entries.push(...(selection?.videos || []).map((url, index) => ({ type: 'reference_videos', url, duration: selection?.videoDurations?.[index] })), ...(selection?.audios || []).map((url, index) => ({ type: 'reference_audio', url, duration: selection?.audioDurations?.[index] })));
        } else if (modelId === 'wan3.0-video') {
          if (videoParams.reference_mode === 'frames') throw new Error('视频或音频参考需要切换到混合参考模式');
          videoParams.reference_mode = 'mixed';
          entries.push(...(selection?.videos || []).map((url) => ({ type: 'reference_videos', url })), ...(selection?.audios || []).map((url) => ({ type: 'reference_audio', url })));
        } else if (modelId === KLING_45_MODEL) {
          throw new Error('Kling 4.5 仅支持首尾帧图片，不支持视频或音频参考');
        } else if (modelId === 'kling-4.0') {
          if (selection?.audios?.length) throw new Error('Kling 音色参考需要填写已有音色 ID');
          entries.push(...(selection?.videos || []).map((url) => ({ type: 'feature_video', url })));
        } else if (getTuziVideoModelConfig(modelId)?.provider === 'vidu') {
          if (selection?.videos?.length) throw new Error('Vidu 当前不支持视频参考');
          if (modelId !== 'viduq3-mix') throw new Error('此 Vidu 型号当前不支持音频参考');
          entries.push(...(selection?.audios || []).map((url) => ({ type: 'audio', url })));
        } else throw new Error('此 HappyHorse 型号不支持视频或音频参考');
        videoParams.video_media = JSON.stringify(entries);
      }
      if (Object.keys(videoParams).length > 0) {
        videoArgs.params = videoParams;
      }

      steps.push({
        id: stepId,
        mcp: 'generate_video',
        args: videoArgs,
        options,
        description: count > 1 ? `生成视频 (${i + 1}/${count})` : '生成视频',
        status: 'pending',
      });
    } else if (generationType === 'audio') {
      if (isUnavailableSunoModel(modelId)) throw new Error('该 Suno 动作当前不可用');
      const nativeSuno = isSunoV2Model(modelRef?.modelId || modelId) || isSunoNativeModel(modelRef?.modelId || modelId);
      const { replaceElementId, sourcePrompt, ...adapterAudioParams } =
        extraParams || {};
      const sunoAction =
        isSunoNativeModel(modelRef?.modelId || modelId) ? getSunoNativeAction(modelRef?.modelId || modelId, adapterAudioParams).action : nativeSuno ? getSunoV2Action(modelRef?.modelId || modelId)?.action : typeof adapterAudioParams.sunoAction === 'string'
          ? adapterAudioParams.sunoAction
          : 'music';
      const isLyricsAction = sunoAction === 'lyrics';
      const audioArgs: Record<string, unknown> = withKnowledgeContextRefs(
        {
          prompt,
          model: modelId,
          modelRef,
          sunoAction,
          workflowId,
          batchId,
          batchIndex: i + 1,
          batchTotal: count,
          globalIndex: i + 1,
        },
        normalizedKnowledgeContextRefs
      );
      if (replaceElementId) {
        audioArgs.replaceElementId = replaceElementId;
      }
      if (sourcePrompt) {
        audioArgs.sourcePrompt = sourcePrompt;
      }

      // 从 Markdown 卡片内容解析 title/tags/lyrics（仅 music 动作且用户未手动设置时）
      if (!nativeSuno && !isLyricsAction && prompt) {
        const parsed = parseSunoFieldsFromMarkdown(prompt);
        if (parsed.title || parsed.tags) {
          audioArgs.prompt = parsed.lyrics;
          if (parsed.title && !adapterAudioParams.title) {
            audioArgs.title = parsed.title;
          }
          if (parsed.tags && !adapterAudioParams.tags) {
            audioArgs.tags = parsed.tags;
          }
        }
      }

      if (Object.keys(adapterAudioParams).length > 0) {
        audioArgs.params = adapterAudioParams;
        if (adapterAudioParams.notifyHook) {
          audioArgs.notifyHook = adapterAudioParams.notifyHook;
        }
        if (!isLyricsAction && adapterAudioParams.mv) {
          audioArgs.mv = adapterAudioParams.mv;
        }
        if (!isLyricsAction && adapterAudioParams.title) {
          audioArgs.title = adapterAudioParams.title;
        }
        if (!isLyricsAction && adapterAudioParams.tags) {
          audioArgs.tags = adapterAudioParams.tags;
        }
        if (!isLyricsAction && adapterAudioParams.continueClipId) {
          audioArgs.continueClipId = adapterAudioParams.continueClipId;
        }
        if (
          !isLyricsAction &&
          adapterAudioParams.continueAt !== undefined &&
          adapterAudioParams.continueAt !== null &&
          adapterAudioParams.continueAt !== ''
        ) {
          audioArgs.continueAt = Number(adapterAudioParams.continueAt);
        }
      }

      steps.push({
        id: stepId,
        mcp: 'generate_audio',
        args: audioArgs,
        options,
        description:
          count > 1
            ? `${isLyricsAction ? '生成歌词' : '生成音频'} (${i + 1}/${count})`
            : isLyricsAction
            ? '生成歌词'
            : '生成音频',
        status: 'pending',
      });
    } else {
      const textArgs: Record<string, unknown> = withKnowledgeContextRefs(
        {
          prompt,
          model: modelId,
          modelRef,
          rawInput,
          workflowId,
          batchId,
          batchIndex: i + 1,
          batchTotal: count,
          globalIndex: i + 1,
        },
        normalizedKnowledgeContextRefs
      );
      if (referenceImages.length > 0) {
        textArgs.referenceImages = referenceImages;
      }
      const {
        replaceElementId,
        sourcePrompt,
        boundTargetFollowControlled,
        ...adapterTextParams
      } = extraParams || {};
      if (replaceElementId) {
        textArgs.replaceElementId = replaceElementId;
      }
      if (sourcePrompt) {
        textArgs.sourcePrompt = sourcePrompt;
      }
      if (boundTargetFollowControlled === true) {
        textArgs.boundTargetFollowControlled = true;
      }
      if (Object.keys(adapterTextParams).length > 0) {
        textArgs.params = adapterTextParams;
      }

      steps.push({
        id: stepId,
        mcp: 'generate_text',
        args: textArgs,
        options,
        description: '生成文本',
        status: 'pending',
      });
    }
  }

  const isLyricsWorkflow =
    generationType === 'audio' &&
    steps.every((step) => step.args.sunoAction === 'lyrics');

  return {
    id: workflowId,
    name:
      generationType === 'image'
        ? '图片生成'
        : generationType === 'video'
        ? '视频生成'
        : generationType === 'text'
        ? '文本生成'
        : isLyricsWorkflow
        ? '歌词生成'
        : '音频生成',
    description: `使用 ${modelId} 模型${
      count > 1 ? `生成 ${count} 个` : '生成'
    }${
      generationType === 'image'
        ? '图片'
        : generationType === 'video'
        ? '视频'
        : generationType === 'text'
        ? '文本'
        : isLyricsWorkflow
        ? '歌词'
        : '音频'
    }`,
    scenarioType: 'direct_generation',
    generationType,
    steps: applyCanvasAssociationsToWorkflowSteps(
      steps,
      normalizedCanvasAssociations
    ),
    metadata: {
      prompt,
      userInstruction,
      rawInput,
      modelId,
      modelRef,
      defaultModels,
      defaultModelRefs,
      isModelExplicit,
      count,
      size,
      duration,
      referenceImages: referenceImages.length > 0 ? referenceImages : undefined,
      selection,
      knowledgeContextRefs:
        normalizedKnowledgeContextRefs.length > 0
          ? normalizedKnowledgeContextRefs
          : undefined,
      canvasAssociations:
        normalizedCanvasAssociations.length > 0
          ? normalizedCanvasAssociations
          : undefined,
    },
    createdAt: Date.now(),
  };
}

/**
 * 场景4: 将 Agent 流程转换为工作流定义
 *
 * 这个场景需要先调用文本模型分析用户意图，然后根据分析结果执行工具
 * 初始只创建一个 ai_analyze 步骤，后续步骤由 AI 动态生成
 * 步骤中包含完整的工具调用信息，调用方可直接执行
 */
export function convertAgentFlowToWorkflow(
  params: ParsedGenerationParams,
  referenceImages: string[] = []
): WorkflowDefinition {
  const {
    generationType,
    modelId,
    modelRef,
    isModelExplicit,
    prompt,
    userInstruction,
    rawInput,
    count,
    size,
    duration,
    extraParams,
    selection,
    defaultModels,
    defaultModelRefs,
    knowledgeContextRefs,
    canvasAssociations,
  } = params;
  const normalizedKnowledgeContextRefs =
    normalizeWorkflowKnowledgeContextRefs(knowledgeContextRefs);
  const normalizedCanvasAssociations =
    normalizeWorkflowCanvasAssociations(canvasAssociations);

  // 使用唯一 ID（每次提交都是新的工作流）
  const workflowId = generateWorkflowId();

  // 构建 Agent 执行上下文（与 AgentExecutionContext 类型一致）
  const agentContext = {
    userInstruction,
    rawInput,
    model: {
      id: modelId,
      type:
        generationType === 'agent'
          ? 'text'
          : (generationType as 'image' | 'video' | 'audio' | 'text'),
      isExplicit: isModelExplicit,
    },
    params: {
      count,
      size,
      duration,
      ...extraParams,
    },
    defaultModels,
    defaultModelRefs,
    selection,
    finalPrompt: prompt,
    knowledgeContextRefs:
      normalizedKnowledgeContextRefs.length > 0
        ? normalizedKnowledgeContextRefs
        : undefined,
    canvasAssociations:
      normalizedCanvasAssociations.length > 0
        ? normalizedCanvasAssociations
        : undefined,
  };

  // 收集所有参考图片 URL
  const allReferenceImages = [
    ...(selection.images || []),
    ...(selection.graphics || []),
  ];

  // 构建系统提示词（在应用层构建，传递给 SW）
  let systemPrompt = generateSystemPrompt();
  if (allReferenceImages.length > 0) {
    systemPrompt += generateReferenceImagesPrompt(
      allReferenceImages.length,
      selection.imageDimensions
    );
  }

  // 构建用户消息
  const userMessage = buildStructuredUserMessage(agentContext);

  // 构建 messages 数组（传递给 SW 的 ai_analyze）
  const messages = [
    { role: 'system' as const, content: systemPrompt },
    { role: 'user' as const, content: userMessage },
  ];

  // Agent 流程初始只有一个 ai_analyze 步骤
  // 后续步骤会在 AI 分析后动态添加
  const steps: WorkflowStep[] = [
    {
      id: `${workflowId}-step-analyze`,
      mcp: 'ai_analyze',
      args: {
        // 主线程 MCP 工具必需：Agent 执行上下文
        context: agentContext,
        // 传递预构建的 messages（SW 直接使用，不重复生成提示词）
        messages,
        // 传递参考图片 URL（用于占位符替换）
        referenceImages:
          allReferenceImages.length > 0 ? allReferenceImages : undefined,
        // 传递用户选择的文本模型（优先于系统配置）
        textModel: modelId,
        modelRef,
        knowledgeContextRefs:
          normalizedKnowledgeContextRefs.length > 0
            ? normalizedKnowledgeContextRefs
            : undefined,
      },
      options: {
        mode: 'async',
      },
      description: 'AI 分析用户意图',
      status: 'pending',
    },
  ];

  return {
    id: workflowId,
    name: 'AI 智能生成',
    description: 'AI 分析用户请求并执行相应操作',
    scenarioType: 'agent_flow',
    generationType,
    steps: applyCanvasAssociationsToWorkflowSteps(
      steps,
      normalizedCanvasAssociations
    ),
    metadata: {
      prompt,
      userInstruction,
      rawInput,
      modelId,
      modelRef,
      isModelExplicit,
      count,
      size,
      duration,
      defaultModels,
      defaultModelRefs,
      referenceImages: referenceImages.length > 0 ? referenceImages : undefined,
      selection,
      knowledgeContextRefs:
        normalizedKnowledgeContextRefs.length > 0
          ? normalizedKnowledgeContextRefs
          : undefined,
      canvasAssociations:
        normalizedCanvasAssociations.length > 0
          ? normalizedCanvasAssociations
          : undefined,
    },
    createdAt: Date.now(),
  };
}

/**
 * 根据提取到的工具名列表，生成精准过滤后的工具描述字符串
 *
 * 只包含 Skill 笔记中实际引用的工具描述，减少无关上下文干扰。
 * 若工具名在 registry 中不存在，则跳过（容错）。
 *
 * @param toolNames - 从 Skill 笔记中提取的工具名列表
 * @returns 精准工具描述字符串（Markdown 格式）
 */
function generateFilteredToolsDescription(toolNames: string[]): string {
  const descriptions: string[] = [];

  for (const name of toolNames) {
    const tool = mcpRegistry.getTool(name);
    if (!tool) continue;

    const params = tool.inputSchema.properties || {};
    const required = tool.inputSchema.required || [];
    const guidance = tool.promptGuidance;

    const paramDescriptions = Object.entries(params)
      .map(([pName, schema]) => {
        const isRequired = required.includes(pName);
        const reqStr = isRequired ? '（必填）' : '（可选）';
        const details: string[] = [];
        if (schema.type) details.push(`类型: ${schema.type}`);
        if (schema.enum && Array.isArray(schema.enum)) {
          details.push(
            `可选值: ${schema.enum.map((v: unknown) => `"${v}"`).join(' | ')}`
          );
        }
        if (schema.default !== undefined)
          details.push(`默认: "${schema.default}"`);
        const detailStr = details.length > 0 ? ` [${details.join(', ')}]` : '';
        const paramGuidance = guidance?.parameterGuidance?.[pName];
        const guidanceStr = paramGuidance ? `\n    💡 ${paramGuidance}` : '';
        return `  - **${pName}**${reqStr}: ${
          schema.description || '无描述'
        }${detailStr}${guidanceStr}`;
      })
      .join('\n');

    let toolDesc = `### ${tool.name}\n${tool.description}\n\n**参数:**\n${
      paramDescriptions || '  无参数'
    }`;
    if (guidance?.whenToUse)
      toolDesc += `\n\n**使用场景:** ${guidance.whenToUse}`;
    descriptions.push(toolDesc);
  }

  return descriptions.length > 0 ? descriptions.join('\n\n---\n\n') : '';
}

/**
 * 场景5: 将 Skill 流程转换为工作流定义
 *
 * 系统内置 Skill 和用户自定义 Skill 统一走以下三条路径：
 *
 * - 路径 A（DSL 正则解析）：Skill 笔记内容能被正则解析器成功提取出工具名和参数
 *   → 直接构建 WorkflowStep 执行 MCP 工具，用户输入自动注入主要文本参数
 *
 * - 路径 B（Agent 精准注入）：正则解析失败，但笔记中包含工具名引用
 *   → 只注入相关工具描述 + Skill 笔记作为前置上下文，走 ai_analyze
 *
 * - 路径 C（角色扮演）：正则解析失败且笔记中无工具名引用
 *   → Skill 笔记直接作为 systemPrompt，用户输入作为 userMessage，直接调用 LLM
 *
 * @param params - 解析后的生成参数
 * @param skill - Skill 定义（系统内置或用户自定义）
 * @param referenceImages - 参考图片 URL 列表
 * @param onLLMParsing - LLM 解析路径触发时的回调（用于 UI 显示加载状态）
 */
export async function convertSkillFlowToWorkflow(
  params: ParsedGenerationParams,
  skill:
    | SystemSkill
    | {
        id: string;
        name: string;
        type: 'user' | 'external';
        content: string;
        outputType?: SkillOutputType;
      },
  referenceImages: string[] = [],
  onLLMParsing?: () => void
): Promise<WorkflowDefinition> {
  const {
    generationType,
    modelRef,
    modelId,
    isModelExplicit,
    prompt,
    userInstruction,
    rawInput,
    count,
    size,
    duration,
    selection,
    defaultModels,
    defaultModelRefs,
    knowledgeContextRefs,
    canvasAssociations,
  } = params;
  const normalizedKnowledgeContextRefs =
    normalizeWorkflowKnowledgeContextRefs(knowledgeContextRefs);
  const normalizedCanvasAssociations =
    normalizeWorkflowCanvasAssociations(canvasAssociations);

  const workflowId = generateWorkflowId();

  // 统一获取 Skill 内容：系统 Skill 使用 description，自定义/外部 Skill 使用 content
  const skillId = skill.id;
  const skillName = skill.name;
  const skillContent =
    skill.type === 'system'
      ? (skill as SystemSkill).description
      : (
          skill as {
            id: string;
            name: string;
            type: 'user' | 'external';
            content: string;
          }
        ).content;

  // 用户输入文本（用于自动注入到工具的主要文本参数）
  const userInputText = userInstruction || prompt || rawInput;

  // 构建 DSL 变量（保留兼容性）
  const dslVariables: SkillDSLVariables = {
    input: userInputText,
    count,
    size,
    model: modelId,
  };

  // ─── 路径 A：正则解析（SkillDSLParser）───────────────────────────────────
  // 传入 userInputText，解析器会自动将其注入到缺失的主要文本参数（theme/prompt 等）
  const regexResult = SkillDSLParser.parse(
    skillContent,
    dslVariables,
    workflowId,
    userInputText
  );
  if (regexResult) {
    const steps = applyCanvasAssociationsToWorkflowSteps(
      applyKnowledgeContextToWorkflowSteps(
        applyReferenceImagesToWorkflowSteps(
          applyMediaDefaultsToWorkflowSteps(regexResult.steps, params, true),
          referenceImages
        ),
        normalizedKnowledgeContextRefs
      ),
      normalizedCanvasAssociations
    );
    return {
      id: workflowId,
      name: skillName,
      description: `使用「${skillName}」Skill 生成内容`,
      scenarioType: 'skill_flow',
      skillId,
      generationType,
      steps,
      metadata: {
        prompt,
        userInstruction,
        rawInput,
        modelId,
        modelRef,
        defaultModels,
        defaultModelRefs,
        isModelExplicit,
        count,
        size,
        duration,
        referenceImages:
          referenceImages.length > 0 ? referenceImages : undefined,
        selection,
        knowledgeContextRefs:
          normalizedKnowledgeContextRefs.length > 0
            ? normalizedKnowledgeContextRefs
            : undefined,
        canvasAssociations:
          normalizedCanvasAssociations.length > 0
            ? normalizedCanvasAssociations
            : undefined,
        parseMethod: 'regex',
      },
      createdAt: Date.now(),
    };
  }

  // ─── 路径 B / C 公共变量 ──────────────────────────────────────────────────
  const allReferenceImages = [
    ...(selection.images || []),
    ...(selection.graphics || []),
  ];

  const agentContext = {
    userInstruction,
    rawInput,
    model: {
      id: modelId,
      type:
        generationType === 'agent'
          ? 'text'
          : (generationType as 'image' | 'video' | 'audio' | 'text'),
      isExplicit: isModelExplicit,
    },
    params: { count, size, duration },
    defaultModels,
    defaultModelRefs,
    selection,
    finalPrompt: prompt,
    knowledgeContextRefs:
      normalizedKnowledgeContextRefs.length > 0
        ? normalizedKnowledgeContextRefs
        : undefined,
    canvasAssociations:
      normalizedCanvasAssociations.length > 0
        ? normalizedCanvasAssociations
        : undefined,
  };

  // Skill 内容预处理：对图片类 Skill 进行 content 适配（外部 Skill 和配置了 outputType 的用户 Skill 均适用）
  const isExternalSkill = skill.type === 'external';
  const isUserSkill = skill.type === 'user';

  // 确定 outputType：优先使用显式配置
  const skillOutputType = (skill as { outputType?: SkillOutputType })
    .outputType;
  const externalOutputType: 'image' | 'text' =
    skillOutputType === 'image' ? 'image' : 'text';

  // 用户 Skill 配置了 outputType 时，也需要进行内容预处理（用户复制外部 Skill 内容时，需要适配 aitu 环境）
  const needsPreprocess =
    isExternalSkill || (isUserSkill && externalOutputType === 'image');
  const processedSkillContent = needsPreprocess
    ? preprocessExternalSkillContent(skillContent, externalOutputType)
    : skillContent;
  // 从 Skill 笔记中提取工具名引用，用于判断走路径 B 还是路径 C
  const referencedToolNames = SkillDSLParser.extractToolNamesFromContent(
    processedSkillContent
  );
  // 过滤出在 registry 中实际存在的工具名
  const validToolNames = referencedToolNames.filter((name) =>
    mcpRegistry.hasTool(name)
  );

  // 图片类 Skill 强制注入 generate_image 工具，确保走路径 B
  if (externalOutputType === 'image') {
    if (
      !validToolNames.includes('generate_image') &&
      mcpRegistry.hasTool('generate_image')
    ) {
      validToolNames.push('generate_image');
    }
  }

  // 判断是否包含 generate_image（用于后续路径 B/C 的图片生成指引）
  const hasGenerateImage = validToolNames.includes('generate_image');
  // ─── 路径 B：Agent 模式，精准注入相关工具描述 ─────────────────────────────
  if (validToolNames.length > 0) {
    // 只注入 Skill 笔记中引用的工具描述
    const filteredToolsDesc = generateFilteredToolsDescription(validToolNames);

    // Skill 笔记内容作为前置上下文，工具描述紧随其后
    // 外部 Skill 和配置了 outputType 的用户 Skill 均使用预处理后的内容
    const pathBContent = processedSkillContent;
    let systemPrompt = `## 当前激活的 Skill：${skillName}\n\n${pathBContent}`;
    if (filteredToolsDesc) {
      systemPrompt += `\n\n## 可用工具\n\n${filteredToolsDesc}`;
    }
    if (allReferenceImages.length > 0) {
      systemPrompt += generateReferenceImagesPrompt(
        allReferenceImages.length,
        selection.imageDimensions
      );
    }

    // 添加响应格式约束（与 generateSystemPrompt 保持一致）
    systemPrompt += `\n\n## 响应格式（严格遵守）\n\n你的响应必须是一个有效的 JSON 对象：\n{"content": "你的分析内容", "next": [{"mcp": "工具名称", "args": {"参数名": "参数值"}}]}`;

    // 图片类 Skill（outputType 为 image）：追加执行要求
    if (hasGenerateImage) {
      systemPrompt += `\n\n## 执行要求\n\n你必须严格按照以上 Skill 工作流指令执行。最终目标是：\n1. 基于用户输入内容，按照 Skill 中的步骤分析并构建高质量的图片描述 prompt\n2. 调用 generate_image 工具生成图片，将构建好的 prompt 作为参数传入\n3. 不要仅输出文字描述，必须实际调用工具生成图片\n\n你的回复必须包含对 generate_image 工具的调用，例如：\n{"content": "分析与 prompt 构建过程", "next": [{"mcp": "generate_image", "args": {"prompt": "完整的图片描述 prompt"}}]}`;
    }

    const userMessage = buildStructuredUserMessage(agentContext);

    const messages = [
      { role: 'system' as const, content: systemPrompt },
      { role: 'user' as const, content: userMessage },
    ];

    const steps: WorkflowStep[] = [
      {
        id: `${workflowId}-step-analyze`,
        mcp: 'ai_analyze',
        args: {
          context: agentContext,
          messages,
          referenceImages:
            allReferenceImages.length > 0 ? allReferenceImages : undefined,
          textModel: modelId,
          modelRef,
          knowledgeContextRefs:
            normalizedKnowledgeContextRefs.length > 0
              ? normalizedKnowledgeContextRefs
              : undefined,
        },
        options: { mode: 'async' },
        description: `AI 分析用户意图（Skill: ${skillName}）`,
        status: 'pending',
      },
    ];

    return {
      id: workflowId,
      name: skillName,
      description: `使用「${skillName}」Skill 生成内容`,
      scenarioType: 'skill_flow',
      skillId,
      generationType,
      steps: applyCanvasAssociationsToWorkflowSteps(
        steps,
        normalizedCanvasAssociations
      ),
      metadata: {
        prompt,
        userInstruction,
        rawInput,
        modelId,
        modelRef,
        defaultModels,
        defaultModelRefs,
        isModelExplicit,
        count,
        size,
        duration,
        referenceImages:
          referenceImages.length > 0 ? referenceImages : undefined,
        selection,
        knowledgeContextRefs:
          normalizedKnowledgeContextRefs.length > 0
            ? normalizedKnowledgeContextRefs
            : undefined,
        canvasAssociations:
          normalizedCanvasAssociations.length > 0
            ? normalizedCanvasAssociations
            : undefined,
        parseMethod: 'agent_fallback',
      },
      createdAt: Date.now(),
    };
  }

  // ─── 路径 C：角色扮演模式，Skill 笔记直接作为 systemPrompt ────────────────
  // 正则解析失败且笔记中无工具名引用 → 纯 LLM 角色扮演，不注入任何 MCP 工具描述
  // 外部 Skill 和配置了 mcpTools 的用户 Skill 均使用预处理后的内容
  let roleSystemPrompt = processedSkillContent || '';
  if (allReferenceImages.length > 0) {
    roleSystemPrompt += generateReferenceImagesPrompt(
      allReferenceImages.length,
      selection.imageDimensions
    );
  }

  // 图片类 Skill 降级到路径 C 时，追加图片生成指引（outputType 为 image）
  if (hasGenerateImage) {
    roleSystemPrompt += `\n\n## 重要执行指引\n\n请基于以上 Skill 指令构建详细的图片描述 prompt，并使用以下 JSON 格式回复以调用图片生成工具：\n{"content": "你的分析", "next": [{"mcp": "generate_image", "args": {"prompt": "你构建的完整 prompt"}}]}\n\n你必须实际调用 generate_image 工具生成图片，不要仅输出文字描述。`;
  }

  // 用户输入直接作为 userMessage（不经过 buildStructuredUserMessage，避免注入工具上下文）
  const roleUserMessage = userInputText;

  const roleMessages = [
    { role: 'system' as const, content: roleSystemPrompt },
    { role: 'user' as const, content: roleUserMessage },
  ];

  const roleSteps: WorkflowStep[] = [
    {
      id: `${workflowId}-step-analyze`,
      mcp: 'ai_analyze',
      args: {
        context: agentContext,
        messages: roleMessages,
        referenceImages:
          allReferenceImages.length > 0 ? allReferenceImages : undefined,
        textModel: modelId,
        modelRef,
        knowledgeContextRefs:
          normalizedKnowledgeContextRefs.length > 0
            ? normalizedKnowledgeContextRefs
            : undefined,
      },
      options: { mode: 'async' },
      description: `AI 以「${skillName}」角色回复`,
      status: 'pending',
    },
  ];

  return {
    id: workflowId,
    name: skillName,
    description: `使用「${skillName}」Skill 生成内容`,
    scenarioType: 'skill_flow',
    skillId,
    generationType,
    steps: applyCanvasAssociationsToWorkflowSteps(
      roleSteps,
      normalizedCanvasAssociations
    ),
    metadata: {
      prompt,
      userInstruction,
      rawInput,
      modelId,
      modelRef,
      defaultModels,
      defaultModelRefs,
      isModelExplicit,
      count,
      size,
      duration,
      referenceImages: referenceImages.length > 0 ? referenceImages : undefined,
      selection,
      knowledgeContextRefs:
        normalizedKnowledgeContextRefs.length > 0
          ? normalizedKnowledgeContextRefs
          : undefined,
      canvasAssociations:
        normalizedCanvasAssociations.length > 0
          ? normalizedCanvasAssociations
          : undefined,
      parseMethod: 'agent_fallback',
    },
    createdAt: Date.now(),
  };
}

/**
 * 根据解析结果自动选择转换方法
 */
export function convertToWorkflow(
  params: ParsedGenerationParams,
  referenceImages: string[] = []
): WorkflowDefinition {
  if (params.scenario === 'direct_generation') {
    return convertDirectGenerationToWorkflow(params, referenceImages);
  } else {
    return convertAgentFlowToWorkflow(params, referenceImages);
  }
}

/**
 * AI 响应解析结果
 */
export interface AIResponseParseResult {
  /** AI 分析内容（对用户请求的理解和计划） */
  content: string;
  /** 工作流步骤列表 */
  steps: WorkflowStep[];
}

/**
 * 从 AI 响应解析工作流步骤和分析内容
 *
 * AI 返回的格式：
 * {"content": "分析结果", "next": [{"mcp": "工具名", "args": {...}}]}
 */
export function parseAIResponse(
  response: string,
  existingStepCount = 0
): AIResponseParseResult {
  try {
    let parsed = parseWorkflowJson(response);
    if (!parsed) {
      const cleaned = cleanLLMResponse(response);
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        parsed = parseWorkflowJson(cleaned.slice(firstBrace, lastBrace + 1));
      }
    }

    if (!parsed) {
      return { content: '', steps: [] };
    }

    // 提取 content 字段
    const content = typeof parsed.content === 'string' ? parsed.content : '';

    // 提取 steps
    if (!Array.isArray(parsed.next) || parsed.next.length === 0) {
      return { content, steps: [] };
    }

    const steps = parsed.next
      .filter(
        (item: any) =>
          typeof item.mcp === 'string' && typeof item.args === 'object'
      )
      .map((item: any, index: number) => ({
        id: `step-${existingStepCount + index + 1}`,
        mcp: item.mcp,
        args: item.args,
        description: getStepDescription(item.mcp, item.args),
        status: 'pending' as const,
      }));

    return { content, steps };
  } catch {
    return { content: '', steps: [] };
  }
}

/**
 * 从 AI 响应解析工作流步骤（兼容旧接口）
 *
 * AI 返回的格式：
 * {"content": "分析结果", "next": [{"mcp": "工具名", "args": {...}}]}
 */
export function parseAIResponseToSteps(
  response: string,
  existingStepCount = 0
): WorkflowStep[] {
  return parseAIResponse(response, existingStepCount).steps;
}

/**
 * 根据工具名称和参数生成步骤描述
 */
function getStepDescription(
  mcp: string,
  args: Record<string, unknown>
): string {
  switch (mcp) {
    case 'generate_image':
      return `生成图片: ${(args.prompt as string)?.substring(0, 30) || ''}...`;
    case 'generate_video':
      return `生成视频: ${(args.prompt as string)?.substring(0, 30) || ''}...`;
    case 'generate_ppt_explainer_video':
      return `生成PPT讲解视频: ${
        (args.topic as string)?.substring(0, 30) || ''
      }...`;
    case 'generate_audio':
      return `生成音频: ${(args.prompt as string)?.substring(0, 30) || ''}...`;
    case 'generate_text':
      return `生成文本: ${(args.prompt as string)?.substring(0, 30) || ''}...`;
    case 'ai_analyze':
      return 'AI 分析用户意图';
    case 'format_markdown':
      return '格式化输出';
    case 'show_result':
      return '展示结果';
    default:
      return `执行 ${mcp}`;
  }
}

/**
 * 更新工作流步骤状态
 */
export function updateStepStatus(
  workflow: WorkflowDefinition,
  stepId: string,
  status: WorkflowStep['status'],
  result?: unknown,
  error?: string,
  duration?: number,
    errorDetails?: TaskError
): WorkflowDefinition {
  return {
    ...workflow,
    steps: workflow.steps.map((step) =>
      step.id === stepId
        ? {
            ...step,
            status,
            // Preserve existing result (e.g. taskId) when new result is undefined
            result: result !== undefined ? result : step.result,
            error,
            errorDetails: status === 'failed' ? errorDetails : undefined,
            duration,
          }
        : step
    ),
  };
}

/**
 * 向工作流添加新步骤（自动去重）
 */
export function addStepsToWorkflow(
  workflow: WorkflowDefinition,
  newSteps: WorkflowStep[]
): WorkflowDefinition {
  // Filter out steps that already exist (by ID)
  const existingIds = new Set(workflow.steps.map((s) => s.id));
  const uniqueNewSteps = newSteps.filter((step) => !existingIds.has(step.id));

  if (uniqueNewSteps.length === 0) {
    return workflow; // No new steps to add
  }

  return {
    ...workflow,
    steps: [...workflow.steps, ...uniqueNewSteps],
  };
}

/**
 * 获取工作流当前状态
 */
export function getWorkflowStatus(workflow: WorkflowDefinition): {
  status: 'pending' | 'running' | 'completed' | 'failed';
  completedSteps: number;
  totalSteps: number;
  currentStep?: WorkflowStep;
} {
  const completedSteps = workflow.steps.filter(
    (s) => s.status === 'completed'
  ).length;
  const failedSteps = workflow.steps.filter(
    (s) => s.status === 'failed'
  ).length;
  const runningStep = workflow.steps.find((s) => s.status === 'running');
  const pendingSteps = workflow.steps.filter(
    (s) => s.status === 'pending'
  ).length;

  let status: 'pending' | 'running' | 'completed' | 'failed';

  if (failedSteps > 0) {
    status = 'failed';
  } else if (runningStep) {
    status = 'running';
  } else if (pendingSteps === 0 && completedSteps > 0) {
    status = 'completed';
  } else {
    status = 'pending';
  }

  return {
    status,
    completedSteps,
    totalSteps: workflow.steps.length,
    currentStep:
      runningStep || workflow.steps.find((s) => s.status === 'pending'),
  };
}
