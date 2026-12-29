import { isMuseVideoModel, museVideoDuration } from '../constants/muse-video';
import { KLING_45_MODEL, getTuziVideoModelConfig } from '../constants/tuzi-video-models';
import { getViduDurationOptions, getViduVideoContract } from '../constants/vidu-video-models';
import {
  getCompatibleParams,
  SORA_MODE_PARAM_ID,
  type ParamConfig,
} from '../constants/model-config';
import { getVideoModelConfig } from '../constants/video-model-config';
import type { VideoModelConfig } from '../types/video.types';
import type { ModelRef } from '../utils/settings-manager';
import { providerTransport } from './provider-routing/provider-transport';
import { resolveInvocationPlanFromRoute } from './provider-routing/settings-repository';
import type {
  ProviderModelBinding,
  ProviderVideoBindingMetadata,
  ResolvedProviderContext,
} from './provider-routing/types';
import { isSeedance2ModelId, usesSeedanceContentProxy } from '../utils/seedance-model';
import { getVeoPersonGenerationOptions } from '../utils/veo-parameters';

export {
  areSeedanceAudioDataUrlsWithinLimit,
  isPublicHttpMediaUrl,
  isSeedanceAudioReference,
} from '../utils/virtual-media-url';

const FIXED_SORA_DURATION_MODEL_PATTERN = /^sora-2-(\d+)s$/i;
const DEFAULT_VIDEO_POLL_PATH = '/videos/{taskId}';
const DEFAULT_VIDEO_DOWNLOAD_PATH = '/videos/{taskId}/content';
export const MINIMAX_H3_VIDEO_SUBMIT_PATH = '/v2/video_generation';
export const MINIMAX_H3_V1_VIDEO_SUBMIT_PATH = '/v1/videos';
const MINIMAX_H3_VIDEO_POLL_PATH = '/v2/query/video_generation/{taskId}';
export const MINIMAX_H3_V1_VIDEO_POLL_PATH = '/v1/videos/{taskId}';
export const MINIMAX_H3_API_VERSION_PARAM_ID = 'api_version';
const MINIMAX_H3_RESOLUTIONS = new Set(['768P', '2K']);
const MINIMAX_H3_RATIOS = new Set([
  '21:9',
  '16:9',
  '4:3',
  '1:1',
  '3:4',
  '9:16',
  'adaptive',
]);
const SORA_API_ALLOWED_DURATIONS = ['4', '8', '12'] as const;
const SORA_MODE_VALUES = new Set(['api', 'web']);
const KLING_ACTION_VALUES = new Set(['text2video', 'image2video']);
const KLING_CAMERA_PARAM_IDS = new Set([
  'camera_control_type',
  'camera_horizontal',
  'camera_vertical',
  'camera_pan',
  'camera_tilt',
  'camera_roll',
  'camera_zoom',
]);

function normalizeStringParams(
  params?: Record<string, unknown> | null
): Record<string, string> {
  if (!params) {
    return {};
  }

  return Object.entries(params).reduce<Record<string, string>>(
    (acc, [key, value]) => {
      if (value === undefined || value === null) {
        return acc;
      }

      const normalized = String(value).trim();
      if (normalized) {
        acc[key] = normalized;
      }
      return acc;
    },
    {}
  );
}

function normalizeDurationValue(
  value?: string | number | null
): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  const normalized = String(value).trim();
  return normalized ? normalized : undefined;
}

function resolveSelectedKlingAction(
  params?: Record<string, unknown> | null
): 'text2video' | 'image2video' | null {
  const action = normalizeStringParams(params).klingAction2?.toLowerCase();
  if (action && KLING_ACTION_VALUES.has(action)) {
    return action as 'text2video' | 'image2video';
  }

  return null;
}

function buildDynamicEnumOptions(
  param: ParamConfig,
  allowedValues: string[]
): NonNullable<ParamConfig['options']> {
  const optionLabels = new Map(
    (param.options || []).map((option) => [option.value, option.label])
  );

  return allowedValues.map((value) => ({
    value,
    label: optionLabels.get(value) || value,
  }));
}

function isSoraModel(modelId?: string | null): boolean {
  return Boolean(modelId && modelId.toLowerCase().includes('sora'));
}

function supportsSoraFrontendMode(modelId?: string | null): boolean {
  if (!modelId) {
    return false;
  }

  const normalized = modelId.toLowerCase();
  return normalized === 'sora-2' || normalized === 'sora-2-pro';
}

function inferDefaultSoraMode(
  binding?: ProviderModelBinding | null
): 'api' | 'web' {
  const allowedDurations = binding?.metadata?.video?.allowedDurations || [];
  if (
    allowedDurations.length === SORA_API_ALLOWED_DURATIONS.length &&
    allowedDurations.every(
      (value, index) => value === SORA_API_ALLOWED_DURATIONS[index]
    )
  ) {
    return 'api';
  }
  return 'web';
}

function resolveSoraMode(
  modelId?: string | null,
  binding?: ProviderModelBinding | null,
  params?: Record<string, unknown> | null
): 'api' | 'web' | null {
  if (!supportsSoraFrontendMode(modelId)) {
    return null;
  }

  const selectedMode =
    normalizeStringParams(params)[SORA_MODE_PARAM_ID]?.toLowerCase();
  if (selectedMode && SORA_MODE_VALUES.has(selectedMode)) {
    return selectedMode as 'api' | 'web';
  }

  return inferDefaultSoraMode(binding);
}

function getExplicitSoraMode(
  params?: Record<string, unknown> | null
): 'api' | 'web' | null {
  const selectedMode =
    normalizeStringParams(params)[SORA_MODE_PARAM_ID]?.toLowerCase();
  if (selectedMode && SORA_MODE_VALUES.has(selectedMode)) {
    return selectedMode as 'api' | 'web';
  }

  return null;
}

function buildStaticSoraMetadata(
  modelId?: string | null
): ProviderVideoBindingMetadata | null {
  if (!isSoraModel(modelId)) {
    return null;
  }

  const config = getVideoModelConfig(modelId || 'sora-2');
  const fixedDurationMatch = (modelId || '').match(
    FIXED_SORA_DURATION_MODEL_PATTERN
  );
  const allowedDurations = config.durationOptions.map((option) => option.value);

  return {
    allowedDurations,
    defaultDuration:
      config.defaultDuration || fixedDurationMatch?.[1] || allowedDurations[0],
    durationMode: fixedDurationMatch ? 'model-alias' : 'request-param',
    durationField: 'seconds',
    durationToModelMap: fixedDurationMatch?.[1]
      ? {
          [fixedDurationMatch[1]]: modelId || 'sora-2',
        }
      : undefined,
    strictDurationValidation: Boolean(fixedDurationMatch?.[1]),
    resultMode: 'inline-url',
  };
}

function buildFrontendSoraMetadata(
  modelId?: string | null,
  binding?: ProviderModelBinding | null,
  params?: Record<string, unknown> | null
): ProviderVideoBindingMetadata | null {
  const soraMode = getExplicitSoraMode(params);
  if (!soraMode) {
    return null;
  }

  if (soraMode === 'api') {
    return {
      allowedDurations: [...SORA_API_ALLOWED_DURATIONS],
      defaultDuration: '8',
      durationMode: 'request-param',
      durationField: 'seconds',
      strictDurationValidation: false,
    };
  }

  const staticMetadata = buildStaticSoraMetadata(modelId);
  if (!staticMetadata) {
    return null;
  }

  return {
    // Runtime video defaults contain only one duration. The web selector
    // advertises the full set for the two configurable Sora models.
    allowedDurations: modelId && supportsSoraFrontendMode(modelId)
      ? getCompatibleParams(modelId.toLowerCase())
          .find(param => param.id === 'duration')?.options?.map(option => String(option.value))
          ?? staticMetadata.allowedDurations
      : staticMetadata.allowedDurations,
    defaultDuration: staticMetadata.defaultDuration,
    durationMode: staticMetadata.durationMode,
    durationField: staticMetadata.durationField,
    durationToModelMap: staticMetadata.durationToModelMap,
    strictDurationValidation: false,
  };
}

function mergeVideoMetadata(
  baseMetadata?: ProviderVideoBindingMetadata | null,
  overrideMetadata?: ProviderVideoBindingMetadata | null
): ProviderVideoBindingMetadata | null {
  if (!baseMetadata && !overrideMetadata) {
    return null;
  }

  return {
    ...(baseMetadata || {}),
    ...(overrideMetadata || {}),
    allowedDurations:
      overrideMetadata?.allowedDurations || baseMetadata?.allowedDurations,
    durationToModelMap:
      overrideMetadata?.durationToModelMap || baseMetadata?.durationToModelMap,
    strictDurationValidation:
      overrideMetadata?.strictDurationValidation ??
      baseMetadata?.strictDurationValidation,
  };
}

function buildDurationOptions(
  baseConfig: VideoModelConfig,
  allowedDurations: string[]
) {
  const baseLabels = new Map(
    baseConfig.durationOptions.map((option) => [option.value, option.label])
  );

  return allowedDurations.map((value) => ({
    value,
    label:
      (baseConfig.id === 'wan3.0-video' && value === '-1' ? '智能时长' : baseLabels.get(value)) ||
      `${value}秒${allowedDurations.length === 1 ? '（固定）' : ''}`,
  }));
}

function getVideoExtensionFromMimeType(mimeType?: string): string {
  const normalized = mimeType?.toLowerCase() || '';
  if (normalized.includes('quicktime')) return 'mov';
  if (normalized.includes('webm')) return 'webm';
  if (normalized.includes('ogg')) return 'ogv';
  return 'mp4';
}

export interface ResolvedVideoSubmission {
  model: string;
  duration?: string;
  durationField: string;
  bindingMetadata: ProviderVideoBindingMetadata | null;
}

export function isMiniMaxH3Model(modelId?: string | null): boolean {
  return modelId?.trim().toLowerCase() === 'minimax-h3';
}

export type MiniMaxH3ApiVersion = 'v1' | 'v2';

export function resolveMiniMaxH3ApiVersion(
  params?: Record<string, unknown> | null
): MiniMaxH3ApiVersion {
  return String(params?.[MINIMAX_H3_API_VERSION_PARAM_ID] || '')
    .trim()
    .toLowerCase() === 'v2'
    ? 'v2'
    : 'v1';
}

export function resolveMiniMaxH3VideoSubmitPath(
  _params?: Record<string, unknown> | null
): string {
  return MINIMAX_H3_VIDEO_SUBMIT_PATH;
}

export function buildMiniMaxH3VideoRequest(params: {
  prompt: string;
  duration?: string | number | null;
  size?: string | null;
  ratio?: unknown;
  referenceImages?: string[];
  referenceVideos?: string[];
}): Record<string, unknown> {
  const parsedDuration = Number(params.duration);
  const duration =
    Number.isInteger(parsedDuration) &&
    parsedDuration >= 4 &&
    parsedDuration <= 15
      ? parsedDuration
      : 5;
  const requestedResolution = String(params.size || '')
    .trim()
    .toUpperCase();
  const resolution = MINIMAX_H3_RESOLUTIONS.has(requestedResolution)
    ? requestedResolution
    : '768P';
  const requestedRatio = String(params.ratio || '').trim();
  const referenceImages = (params.referenceImages || [])
    .map((url) => url?.trim())
    .filter((url): url is string => Boolean(url));
  const referenceVideos = (params.referenceVideos || [])
    .map((url) => url?.trim())
    .filter((url): url is string => Boolean(url));
  if (referenceVideos.length > 3) {
    throw new Error('MiniMax-H3 参考视频最多支持 3 个');
  }
  if (referenceVideos.length > 0 && referenceImages.length > 9) {
    throw new Error('MiniMax-H3 参考图片最多支持 9 张');
  }
  if (referenceVideos.length === 0 && referenceImages.length > 2) {
    throw new Error('MiniMax-H3 首帧/尾帧图片最多支持 2 张');
  }
  const hasReferenceImages = referenceImages.length > 0;
  const ratio =
    MINIMAX_H3_RATIOS.has(requestedRatio) &&
    (requestedRatio !== 'adaptive' || hasReferenceImages || referenceVideos.length > 0)
      ? requestedRatio
      : hasReferenceImages || referenceVideos.length > 0
      ? 'adaptive'
      : '16:9';
  const content: Array<Record<string, unknown>> = [
    { type: 'text', text: params.prompt },
  ];

  if (referenceVideos.length > 0) {
    for (const url of referenceImages) {
      content.push({ type: 'image_url', role: 'reference_image', image_url: { url } });
    }
    for (const referenceVideo of referenceVideos) {
      content.push({
        type: 'video_url',
        role: 'reference_video',
        video_url: { url: referenceVideo },
      });
    }
  } else if (referenceImages.length > 0) {
    content.push({
      type: 'image_url',
      role: 'first_frame',
      image_url: { url: referenceImages[0] },
    });
    if (referenceImages.length === 2) {
      content.push({
        type: 'image_url',
        role: 'last_frame',
        image_url: { url: referenceImages[1] },
      });
    }
  }

  return {
    model: 'MiniMax-H3',
    content,
    duration,
    resolution,
    ratio,
  };
}

export function normalizeMiniMaxH3VideoResponse(
  payload: Record<string, any>,
  fallbackId?: string
): Record<string, any> {
  const task =
    payload?.task && typeof payload.task === 'object' ? payload.task : payload;
  const rawStatus = String(
    task?.status || payload?.status || 'queued'
  ).toLowerCase();
  const status =
    rawStatus === 'running'
      ? 'in_progress'
      : rawStatus === 'succeeded'
      ? 'completed'
      : rawStatus === 'cancelled' || rawStatus === 'canceled'
      ? 'failed'
      : rawStatus;
  const id = payload?.task_id || task?.id || fallbackId;
  const videoUrl = task?.content?.url || task?.video_url || task?.url;
  const duration = task?.duration;
  const businessCode = payload?.base_resp?.status_code;
  const businessMessage = String(
    payload?.base_resp?.status_msg || payload?.message || ''
  ).trim();

  // Tuzi may return provider/business errors in a successful HTTP response.
  // Convert them to a terminal failure so the shared poller cannot spin on a
  // response without a task status.
  if (businessCode !== undefined && String(businessCode) !== '0') {
    return {
      ...task,
      id,
      model: task?.model || 'MiniMax-H3',
      status: 'failed',
      error: {
        code: String(businessCode),
        message: businessMessage || `MiniMax-H3 请求失败（${businessCode}）`,
      },
    };
  }

  return {
    ...task,
    id,
    model: task?.model || 'MiniMax-H3',
    status,
    ...(videoUrl ? { url: videoUrl, video_url: videoUrl } : {}),
    ...(duration !== undefined ? { seconds: String(duration) } : {}),
  };
}

export function appendVideoOutputParams(
  formData: FormData,
  model: string,
  size?: string,
  params?: Record<string, unknown>
): void {
  const isMiniMaxH3 = isMiniMaxH3Model(model);

  if (size) {
    const normalizedSize = isMiniMaxH3 ? size.trim().toUpperCase() : size;
    formData.append(isMiniMaxH3 ? 'resolution' : 'size', normalizedSize);
  }

  if (isMiniMaxH3) {
    const ratio = params?.ratio;
    if (ratio !== undefined && ratio !== null && String(ratio).trim()) {
      formData.append('ratio', String(ratio).trim());
    }
  }
}

export function getResolvedVideoBindingMetadata(
  modelId?: string | null,
  binding?: ProviderModelBinding | null,
  params?: Record<string, unknown> | null
): ProviderVideoBindingMetadata | null {
  const staticMetadata = buildStaticSoraMetadata(modelId);
  const bindingMetadata = binding?.metadata?.video || null;
  const frontendMetadata = buildFrontendSoraMetadata(modelId, binding, params);
  return mergeVideoMetadata(
    mergeVideoMetadata(staticMetadata, bindingMetadata),
    frontendMetadata
  );
}

export function getEffectiveVideoModelConfig(
  modelId: string,
  binding?: ProviderModelBinding | null,
  params?: Record<string, unknown> | null
): VideoModelConfig {
  const baseConfig = getVideoModelConfig(modelId);
  if (getViduVideoContract(modelId)) {
    const durationOptions = getViduDurationOptions(modelId, params?.vidu_action);
    return { ...baseConfig, durationOptions };
  }
  const metadata = getResolvedVideoBindingMetadata(modelId, binding, params);

  if (!metadata?.allowedDurations?.length) {
    return baseConfig;
  }

  const allowedDurations = metadata.allowedDurations;
  const durationOptions = buildDurationOptions(baseConfig, allowedDurations);
  const defaultDuration = allowedDurations.includes(
    metadata.defaultDuration || ''
  )
    ? (metadata.defaultDuration as string)
    : allowedDurations.includes(baseConfig.defaultDuration)
    ? baseConfig.defaultDuration
    : allowedDurations[0];

  return {
    ...baseConfig,
    durationOptions,
    defaultDuration,
  };
}

export function getEffectiveVideoModelConfigForSelection(
  modelId: string,
  modelRef?: ModelRef | string | null,
  params?: Record<string, unknown> | null
): VideoModelConfig {
  const plan = resolveInvocationPlanFromRoute('video', modelRef || modelId);
  return getEffectiveVideoModelConfig(modelId, plan?.binding || null, params);
}

export function getEffectiveVideoDefaultParams(
  modelId: string,
  modelRef?: ModelRef | string | null,
  params?: Record<string, unknown> | null
): {
  duration: string;
  size: string;
} {
  const config = getEffectiveVideoModelConfigForSelection(
    modelId,
    modelRef,
    params
  );
  return {
    duration: config.defaultDuration,
    size: config.defaultSize,
  };
}

export function getEffectiveVideoCompatibleParams(
  modelId: string,
  modelRef?: ModelRef | string | null,
  params?: Record<string, unknown> | null,
  localBinding?: ProviderModelBinding | null
): ParamConfig[] {
  const compatibleParams = getCompatibleParams(modelId);
  const binding = localBinding !== undefined ? localBinding : resolveInvocationPlanFromRoute('video', modelRef || modelId)?.binding || null;
  const metadata = getResolvedVideoBindingMetadata(
    modelId,
    binding,
    params
  );
  const selectedKlingAction = resolveSelectedKlingAction(params);
  const effectiveConfig = getEffectiveVideoModelConfig(
    modelId,
    binding,
    params
  );

  return compatibleParams
    .filter((param) => {
      if (
        binding?.protocol === 'kling.video' &&
        selectedKlingAction === 'image2video' &&
        KLING_CAMERA_PARAM_IDS.has(param.id)
      ) {
        return false;
      }

      return true;
    })
    .map((param) => {
      if (modelId === 'veo3.1' && param.id === 'seed') {
        return {
          ...param,
          max: binding?.metadata?.video?.veoAdvancedParameters?.seedMax ?? Number.MAX_SAFE_INTEGER,
        };
      }
      if (modelId === 'veo3.1' && param.id === 'person_generation') {
        return {
          ...param,
          options: getVeoPersonGenerationOptions(binding?.metadata?.video)
            .map((value) => ({ value, label: value })),
        };
      }
      if (
        binding?.protocol === 'kling.video' &&
        metadata?.versionField === param.id &&
        param.valueType === 'enum'
      ) {
        const actionScopedOptions =
          (selectedKlingAction &&
            metadata.versionOptionsByAction?.[selectedKlingAction]) ||
          metadata.versionOptions ||
          [];
        const options =
          actionScopedOptions.length > 0
            ? buildDynamicEnumOptions(param, actionScopedOptions)
            : param.options;
        const defaultValue =
          actionScopedOptions.length > 0
            ? actionScopedOptions.includes(metadata.defaultVersion || '')
              ? metadata.defaultVersion
              : actionScopedOptions.includes(param.defaultValue || '')
              ? param.defaultValue
              : actionScopedOptions[0]
            : param.defaultValue;

        return {
          ...param,
          options,
          defaultValue,
        };
      }

      if (param.id === 'size') {
        return {
          ...param,
          options: effectiveConfig.sizeOptions.map((option) => ({
            value: option.value,
            label: option.label,
          })),
          defaultValue: effectiveConfig.defaultSize,
        };
      }

      if (param.id !== 'duration') {
        return param;
      }

      return {
        ...param,
        options: [...effectiveConfig.durationOptions, ...(modelId === 'wan3.0-video' && !effectiveConfig.durationOptions.some((option) => option.value === '-1') ? [{ value: '-1', label: '智能时长' }] : [])].map((option) => ({
          value: option.value,
          label: option.label,
        })),
        defaultValue: effectiveConfig.defaultDuration,
      };
    });
}

export function getDefaultVideoExtraParams(
  modelId: string,
  modelRef?: ModelRef | string | null,
  params?: Record<string, unknown> | null
): Record<string, string> {
  const compatibleParams = getEffectiveVideoCompatibleParams(
    modelId,
    modelRef,
    params
  );
  const normalizedParams = normalizeStringParams(params);

  return compatibleParams.reduce<Record<string, string>>((acc, param) => {
    if (param.id === 'duration' || param.id === 'size') {
      return acc;
    }

    const nextValue = normalizedParams[param.id] || param.defaultValue;
    if (nextValue) {
      acc[param.id] = nextValue;
    }
    return acc;
  }, {});
}

export function resolveVideoSubmission(
  modelId: string,
  requestedDuration?: string | number | null,
  binding?: ProviderModelBinding | null,
  params?: Record<string, unknown> | null
): ResolvedVideoSubmission {
  if (isMuseVideoModel(modelId)) {
    const duration = museVideoDuration(requestedDuration ?? params?.duration ?? params?.seconds ?? 10);
    return { model: modelId, duration: String(duration), durationField: 'duration', bindingMetadata: binding?.metadata?.video ?? null };
  }
  const metadata = getResolvedVideoBindingMetadata(modelId, binding, params);
  const durationField = metadata?.durationField || 'seconds';
  const duration =
    normalizeDurationValue(requestedDuration) || metadata?.defaultDuration;

  if (
    duration &&
    metadata?.allowedDurations?.length &&
    metadata.strictDurationValidation !== false &&
    !metadata.allowedDurations.includes(duration)
  ) {
    throw new Error(
      `视频时长 ${duration}s 不受支持，可选时长：${metadata.allowedDurations.join(
        '/'
      )} 秒`
    );
  }

  if (metadata?.durationMode === 'model-alias' && duration) {
    return {
      model: metadata.durationToModelMap?.[duration] || modelId,
      duration: undefined,
      durationField,
      bindingMetadata: metadata,
    };
  }

  return {
    model: modelId,
    duration,
    durationField,
    bindingMetadata: metadata,
  };
}

export function extractInlineVideoUrl(
  payload: Record<string, any> | null | undefined
): string | undefined {
  return payload?.video_url || payload?.url || payload?.output?.url || payload?.metadata?.url;
}

function resolveTemplatePath(
  template: string,
  taskId: string,
  params?: Record<string, unknown> | null
): string {
  return template.replace(/\{([^}]+)\}/g, (placeholder, key) => {
    const value = key === 'taskId' || key === 'id' ? taskId : params?.[key];
    if (value === undefined || value === null || value === '') {
      return placeholder;
    }

    return encodeURIComponent(String(value));
  });
}

export function resolveVideoPollPath(
  videoId: string,
  binding?: ProviderModelBinding | null,
  params?: Record<string, unknown> | null
): string {
  const template = binding?.pollPathTemplate || DEFAULT_VIDEO_POLL_PATH;
  return resolveTemplatePath(template, videoId, params);
}

export function resolveVideoPollPathForModel(
  videoId: string,
  modelId?: string | null,
  binding?: ProviderModelBinding | null,
  params?: Record<string, unknown> | null
): string {
  if (isMiniMaxH3Model(modelId)) {
    return resolveTemplatePath(MINIMAX_H3_VIDEO_POLL_PATH, videoId);
  }
  return resolveVideoPollPath(videoId, binding, params);
}

export function shouldDownloadVideoContent(
  modelId?: string | null,
  binding?: ProviderModelBinding | null,
  payload?: Record<string, any> | null
): boolean {
  const metadata = getResolvedVideoBindingMetadata(modelId, binding);
  const inlineUrl = extractInlineVideoUrl(payload);
  if (metadata?.resultMode === 'download-content') {
    return true;
  }

  if (!inlineUrl && Boolean(metadata?.downloadPathTemplate)) {
    return true;
  }

  const status = String(payload?.status || payload?.state || '').toLowerCase();
  return (
    !inlineUrl &&
    (isSoraModel(modelId) || Boolean(modelId && getTuziVideoModelConfig(modelId))) &&
    (status === 'completed' || status === 'succeeded')
  );
}

export function resolveVideoDownloadPath(
  videoId: string,
  modelId?: string | null,
  binding?: ProviderModelBinding | null
): string {
  const metadata = getResolvedVideoBindingMetadata(modelId, binding);
  const template =
    metadata?.downloadPathTemplate || DEFAULT_VIDEO_DOWNLOAD_PATH;
  return resolveTemplatePath(template, videoId);
}

export class VideoContentHttpError extends Error {
  constructor(public readonly status: number, detail: string) {
    super(`视频内容下载失败: ${status}${detail ? ` - ${detail}` : ''}`);
    this.name = 'VideoContentHttpError';
  }
}

interface VideoContentDownload {
  videoId: string;
  provider: ResolvedProviderContext;
  binding?: ProviderModelBinding | null;
  modelId?: string | null;
  cacheKey?: string;
  resultVisibility?: 'user' | 'internal';
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  fallbackToObjectUrl?: boolean;
}

export function waitForVideoRetry(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Video generation cancelled', 'AbortError'));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Video generation cancelled', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isTransientContentError(error: unknown): boolean {
  if (error instanceof VideoContentHttpError) {
    return (
      error.status === 408 ||
      error.status === 425 ||
      error.status === 429 ||
      error.status >= 500
    );
  }
  return (
    error instanceof Error &&
    error.name !== 'AbortError' &&
    (error instanceof TypeError ||
      error.name === 'NetworkError' ||
      error.name === 'TimeoutError')
  );
}

export function resolveKling45OutputUrl(payload: Record<string, unknown>, baseUrl: string) {
  const value = extractInlineVideoUrl(payload);
  if (!value) return;
  const output = new URL(value, baseUrl);
  if (!['https:', 'http:'].includes(output.protocol) || output.username || output.password)
    throw new Error('返回的视频链接无效');
  // Authenticated /content downloads must use the original provider and remote task ID.
  if (output.origin === new URL(baseUrl).origin && /\/videos\/[^/]+\/content\/?$/.test(output.pathname)) return;
  return output.href;
}

/** Older polling paths prefer inline URLs, except for authenticated content delivery. */
export async function resolveCompletedVideoUrl(
  payload: Record<string, unknown>,
  params: VideoContentDownload
): Promise<string | undefined> {
  const inlineUrl = extractInlineVideoUrl(payload);
  const requestedModel = params.modelId || params.binding?.modelId;
  if (isMuseVideoModel(requestedModel)) {
    const fallbackUrl = resolveKling45OutputUrl(payload, params.provider.baseUrl);
    try {
      // Muse storage URLs may play in <video> while disallowing fetch via CORS.
      // Use the original provider's authenticated content endpoint for caching.
      return await downloadVideoContentToLocalUrl({ ...params, modelId: requestedModel });
    } catch (error) {
      params.signal?.throwIfAborted();
      if ((error as Error)?.name === 'AbortError' || !fallbackUrl) throw error;
      // Providers without /content still expose a usable completed video URL.
      return fallbackUrl;
    }
  }
  if (requestedModel === KLING_45_MODEL)
    return resolveKling45OutputUrl(payload, params.provider.baseUrl) ||
      downloadVideoContentToLocalUrl({ ...params, modelId: requestedModel });
  const modelId = usesSeedanceContentProxy(requestedModel) || typeof payload.model !== 'string'
    ? requestedModel
    : payload.model;
  const download = shouldDownloadVideoContent(modelId, params.binding, payload);
  if (inlineUrl && !(usesSeedanceContentProxy(modelId) && download)) return inlineUrl;
  return download ? downloadVideoContentToLocalUrl({ ...params, modelId }) : undefined;
}

const VIDEO_CONTENT_PART_BYTES = 1024 * 1024;

async function fetchVideoContentPart(params: VideoContentDownload, range?: string): Promise<Response> {
  params.signal?.throwIfAborted();
  const response = await providerTransport.send(params.provider, {
    path: resolveVideoDownloadPath(params.videoId, params.modelId, params.binding),
    baseUrlStrategy: params.modelId && getTuziVideoModelConfig(params.modelId)
      ? 'ensure-v1' : params.binding?.baseUrlStrategy,
    method: 'GET',
    headers: { Accept: 'video/*,application/octet-stream', ...(range && { Range: range }) },
    signal: params.signal,
    fetcher: params.fetcher,
  });
  if (!response.ok) {
    throw new VideoContentHttpError(response.status, await response.text().catch(() => ''));
  }
  return response;
}

async function readVideoContentPart(params: VideoContentDownload, range?: string) {
  const modelId = params.modelId || params.binding?.modelId;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetchVideoContentPart(params, range);
      return { response, blob: await response.blob() };
    } catch (error) {
      params.signal?.throwIfAborted();
      const waitForProxy = usesSeedanceContentProxy(modelId) &&
        error instanceof VideoContentHttpError && error.status === 502;
      if (!isSeedance2ModelId(modelId) || !isTransientContentError(error) ||
          attempt >= (waitForProxy ? 7 : 3)) throw error;
      await waitForVideoRetry(1000 * 2 ** (attempt - 1), params.signal);
    }
  }
}

async function readFullVideoContent(params: VideoContentDownload): Promise<Blob> {
  const full = await readVideoContentPart(params);
  if (full.response.status !== 200) throw new Error('视频下载未返回完整文件');
  return full.blob;
}

async function readSeedanceProxyVideo(params: VideoContentDownload): Promise<Blob> {
  // Bound each transfer: a proxy may send 200 headers then close a long response mid-body.
  const parts: Blob[] = [];
  let offset = 0;
  let total: number | undefined;
  let etag: string | null = null;
  do {
    const end = Math.min(offset + VIDEO_CONTENT_PART_BYTES, total ?? Infinity) - 1;
    let part: Awaited<ReturnType<typeof readVideoContentPart>>;
    try {
      part = await readVideoContentPart(params, `bytes=${offset}-${end}`);
    } catch (error) {
      if (offset === 0 && error instanceof VideoContentHttpError && error.status === 416) {
        return readFullVideoContent(params);
      }
      throw error;
    }
    const { response, blob } = part;
    // CORS can hide Content-Range even when the server supports range requests.
    if (response.status === 206 && !response.headers.has('Content-Range') && offset === 0) {
      return readFullVideoContent(params);
    }
    if (response.status === 200) {
      if (total !== undefined && total !== blob.size) throw new Error('视频下载期间文件长度改变');
      return blob;
    }
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') || '');
    const size = Number(match?.[3]);
    const last = Number(match?.[2]);
    const partTag = response.headers.get('ETag');
    if (response.status !== 206 || !match || !Number.isSafeInteger(size) ||
        Number(match[1]) !== offset || last !== Math.min(end, size - 1) ||
        !blob.size || blob.size !== last - offset + 1 ||
        (total !== undefined && (size !== total || partTag !== etag))) {
      throw new Error('视频下载分段响应无效或文件已改变');
    }
    parts.push(blob);
    offset = last + 1;
    total = size;
    etag = partTag;
  } while (offset < total);
  return new Blob(parts, { type: parts[0].type });
}

export async function downloadVideoContentToLocalUrl(params: VideoContentDownload): Promise<string> {
  const modelId = params.modelId || params.binding?.modelId;
  let blob: Blob;
  if (usesSeedanceContentProxy(modelId)) {
    try {
      blob = await readSeedanceProxyVideo(params);
    } catch (error) {
      if (params.signal?.aborted) throw error;
      if (error instanceof Error && error.name !== 'AbortError') {
        throw Object.assign(error, { code: 'VIDEO_CONTENT_PROXY_UNAVAILABLE', remoteId: params.videoId });
      }
      throw error;
    }
  } else {
    ({ blob } = await readVideoContentPart(params));
  }
  if (!blob.size) {
    throw new Error('视频内容下载为空');
  }

  const format = getVideoExtensionFromMimeType(blob.type);
  const cacheKey = params.cacheKey || params.videoId;
  const localUrl = `/__aitu_cache__/video/${cacheKey}.${format}`;

  try {
    const { unifiedCacheService } = await import('./unified-cache-service');
    await unifiedCacheService.cacheMediaFromBlob(localUrl, blob, 'video', {
      taskId: cacheKey,
      model: params.modelId || undefined,
      ...(params.resultVisibility
        ? { resultVisibility: params.resultVisibility }
        : {}),
    });
    return localUrl;
  } catch (error) {
    if (params.fallbackToObjectUrl === false) {
      throw error;
    }
    return URL.createObjectURL(blob);
  }
}
