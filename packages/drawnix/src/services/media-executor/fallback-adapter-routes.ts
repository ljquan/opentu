import { isMuseVideoModel, museVideoDuration } from '../../constants/muse-video';
import { KLING_45_MODEL } from '../../constants/tuzi-video-models';
import { NANO_BANANA_3_MODEL_ID } from '../../constants/nano-banana';
import { isHappyWanModel } from '../../constants/happywan-video-models';
import { preferredImageEditSchema } from '../model-adapters/image-request-schemas';
import { MUSE_IMAGE_20_MODEL_ID, MUSE_IMAGE_EDIT_SCHEMA } from '../../constants/muse-image';
import { FLUX_31_MODEL_ID, FLUX_31_EDIT_SCHEMA } from '../../constants/flux-31-image';
import { isWanImageModel } from '../../constants/wan-image';
/**
 * Adapter routes for FallbackMediaExecutor
 *
 * 将专用 adapter（mj-imagine、kling 等）的执行逻辑从 fallback-executor 中提取出来，
 * 保持 LLM 日志、任务存储、认证错误检测等基础设施。
 */

import { toImageTaskError } from '../../utils/image-error-details';
import { SEEDREAM_55_MODEL_ID } from '../../constants/model-config';
import { isPublicHttpMediaUrl, isVirtualMediaUrl } from '../../utils/virtual-media-url';
import { isSeedance26ModelId } from '../../utils/seedance-model';

import type { ModelRef } from '../../utils/settings-manager';
import type {
  GenerationParams,
  TaskResultVisibility,
} from '../../types/shared/core.types';
import type { CacheWarning } from '../../types/cache-warning.types';
import type { ExecutionOptions } from './types';
import { taskStorageWriter } from './task-storage-writer';
import { SubmissionPersistenceError } from '../submission-persistence';
import { createTaskInvocationRouteSnapshot } from '../task-invocation-route';
import { SEEDREAM_FLASH_MODEL_ID } from '../../constants/seedream-flash';
import {
  startLLMApiLog,
  completeLLMApiLog,
  failLLMApiLog,
  LLMReferenceImage,
} from './llm-api-logger';
import {
  classifyApiCredentialError,
  dispatchApiAuthError,
} from '../../utils/api-auth-error-event';
import {
  getAdapterContextFromSettings,
  getTuziGPTImageRequestPath,
  isGPTImageEditRequestSchema,
} from '../model-adapters';
import type { ImageModelAdapter, VideoModelAdapter } from '../model-adapters';
import {
  materializeReferenceImagesSequentially,
  cacheRemoteUrl,
  cacheRemoteUrls,
} from './fallback-utils';
import { isImageSubmissionOutcomeUnknownError } from '../provider-routing';
import {
  attachImageRecoveryRequestId,
  buildImageRecoveryUrl,
  readImageRecoveryRequestId,
} from '../image-generation-recovery-metadata';

type ImageGenerationMode = 'text_to_image' | 'image_to_image' | 'image_edit';
type ImageInputFidelity = 'high' | 'low';
type ImageBackground = 'transparent' | 'opaque' | 'auto';
type ImageOutputFormat = 'png' | 'jpeg' | 'webp';

const supportsRemoteImageReferences = (requestSchema?: string): boolean =>
  requestSchema === 'tuzi.image.gpt-generation-json' ||
  requestSchema === 'tuzi.image.gpt-edit-json';

function isCurrentExecutionAttempt(options?: ExecutionOptions): boolean {
  return !options?.signal?.aborted && options?.isCurrentAttempt?.() !== false;
}

function assertCurrentExecutionAttempt(options?: ExecutionOptions): void {
  if (!isCurrentExecutionAttempt(options)) {
    const error = new Error('任务执行已被取消或替代');
    error.name = 'AbortError';
    throw error;
  }
}

function createStorageWriteGuard(options?: ExecutionOptions): {
  shouldUpdate: () => boolean;
} {
  return { shouldUpdate: () => isCurrentExecutionAttempt(options) };
}

function getStringParam(
  params: { params?: Record<string, unknown> },
  keys: string[]
): string | undefined {
  const rawParams = params as unknown as Record<string, unknown>;
  const nestedParams = params.params;

  for (const key of keys) {
    const value = rawParams[key] ?? nestedParams?.[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  return undefined;
}

function resolvePreferredRequestSchema(params: {
  model: string;
  modelRef?: ModelRef | null;
  generationMode?: ImageGenerationMode;
  maskImage?: string;
  referenceImages?: string[];
  params?: Record<string, unknown>;
  preferredRequestSchema?: string | readonly string[];
}): string | readonly string[] | undefined {
  const generationMode =
    params.generationMode ||
    getStringParam(params, ['generationMode', 'generation_mode']);

  if (
    params.referenceImages?.length ||
    generationMode === 'image_to_image' ||
    generationMode === 'image_edit' ||
    params.maskImage ||
    getStringParam(params, ['maskImage', 'mask_image'])
  ) {
    return params.preferredRequestSchema || preferredImageEditSchema(params.modelRef?.modelId || params.model);
  }

  return params.preferredRequestSchema;
}

/**
 * 通过专用 adapter 生成图片（mj-imagine 等非 gemini 模型）
 * 复用 LLM 日志、任务存储、认证错误检测
 */
export async function executeImageViaAdapter(
  taskId: string,
  adapter: ImageModelAdapter,
  params: {
    requestId?: string;
    prompt: string;
    model: string;
    modelRef?: ModelRef | null;
    size?: string;
    resolution?: '1k' | '2k' | '4k';
    quality?: string;
    count?: number;
    referenceImages?: string[];
    generationMode?: ImageGenerationMode;
    maskImage?: string;
    inputFidelity?: ImageInputFidelity;
    background?: ImageBackground;
    outputFormat?: ImageOutputFormat;
    outputCompression?: number;
    params?: Record<string, unknown>;
    assetMetadata?: GenerationParams['assetMetadata'];
    resultVisibility?: TaskResultVisibility;
    preferredRequestSchema?: string | readonly string[];
  },
  options?: ExecutionOptions,
  startTime?: number
): Promise<void> {
  const logStartTime = startTime || Date.now();
  const submissionRequestId = params.requestId || taskId;
  const preferredRequestSchema = resolvePreferredRequestSchema(params);
  const adapterContext = getAdapterContextFromSettings(
    'image',
    params.modelRef || params.model,
    {
      preferredRequestSchema,
    }
  );
  const invocationRoute = createTaskInvocationRouteSnapshot(
    'image',
    params.modelRef || params.model,
    { bindingId: adapterContext.binding?.id }
  );
  const requestModel =
    adapterContext.binding?.modelId || params.modelRef?.modelId || params.model;

  const logId = startLLMApiLog({
    endpoint:
      adapter.id === 'tuzi-gpt-image-adapter'
        ? getTuziGPTImageRequestPath({
            prompt: params.prompt,
            model: requestModel,
            referenceImages: params.referenceImages,
            maskImage: params.maskImage,
            params: params.params,
          })
        : `adapter:${adapter.id}`,
    model: requestModel,
    taskType: 'image',
    prompt: params.prompt,
    hasReferenceImages:
      !!params.referenceImages && params.referenceImages.length > 0,
    referenceImageCount: params.referenceImages?.length,
    referenceImages: params.referenceImages?.map(
      (url) => ({ url, size: 0, width: 0, height: 0 } as LLMReferenceImage)
    ),
    taskId,
  });
  let recoveryRequestId: string | undefined;
  let recoveryUrl: string | undefined;

  try {
    let processedImages: string[] | undefined;
    if (params.referenceImages && params.referenceImages.length > 0) {
      processedImages = await materializeReferenceImagesSequentially(
        params.referenceImages,
        {
          ...options,
          preserveUrl: (imgUrl) =>
            // These adapters read the original files themselves.
            requestModel === MUSE_IMAGE_20_MODEL_ID || requestModel === SEEDREAM_FLASH_MODEL_ID || requestModel === FLUX_31_MODEL_ID || requestModel === NANO_BANANA_3_MODEL_ID || isWanImageModel(requestModel) ||
            // Mask coordinates require the original image dimensions.
            (adapter.id === 'tuzi-gpt-image-adapter' &&
              !!(params.maskImage?.trim() ||
                getStringParam(params, ['maskImage', 'mask_image']))) ||
            // Native Seedream accepts signed URLs directly; fetching them here
            // fails for display-only CDN responses without CORS headers.
            (adapter.id === 'seedream-image-adapter' &&
              requestModel === SEEDREAM_55_MODEL_ID &&
              isPublicHttpMediaUrl(imgUrl) && !isVirtualMediaUrl(imgUrl)) ||
            (supportsRemoteImageReferences(
              adapterContext.binding?.requestSchema
            ) && /^https?:\/\//i.test(imgUrl)),
        }
      );
    }

    options?.onProgress?.({ progress: 10, phase: 'submitting' });

    const result = await adapter.generateImage(
      {
        ...adapterContext,
        requestId: submissionRequestId,
        onSubmissionAttempt: async () => {
          await options?.onSubmissionAttempt?.(invocationRoute);
        },
        signal: options?.signal,
        onResponse: (response) => {
          recoveryRequestId =
            readImageRecoveryRequestId(response) || recoveryRequestId;
          // Keep diagnostic IDs, but Flash has no documented v1 recovery endpoint.
          if (requestModel === SEEDREAM_FLASH_MODEL_ID) return;
          recoveryUrl =
            buildImageRecoveryUrl(
              adapterContext.baseUrl,
              submissionRequestId
            ) || recoveryUrl;
          if (recoveryRequestId) {
            void taskStorageWriter.updateImageRecovery(taskId, {
              requestId: recoveryRequestId,
              url: recoveryUrl,
              status: 'idle',
              checkedAt: Date.now(),
            });
          }
        },
      },
      {
        prompt: params.prompt,
        model: requestModel,
        modelRef: params.modelRef || null,
        size: params.size,
        generationMode:
          params.generationMode ||
          (preferredRequestSchema === MUSE_IMAGE_EDIT_SCHEMA || preferredRequestSchema === FLUX_31_EDIT_SCHEMA || isGPTImageEditRequestSchema(preferredRequestSchema)
            ? 'image_to_image'
            : 'text_to_image'),
        referenceImages: processedImages,
        maskImage: params.maskImage,
        inputFidelity: params.inputFidelity,
        background: params.background,
        outputFormat: params.outputFormat,
        outputCompression: params.outputCompression,
        params: {
          resolution: params.resolution,
          quality: params.quality,
          n: params.count,
          ...params.params,
        },
      }
    );
    assertCurrentExecutionAttempt(options);

    const duration = Date.now() - logStartTime;

    completeLLMApiLog(logId, {
      httpStatus: 200,
      duration,
      resultType: 'image',
      resultCount: 1,
      resultUrl: result.url,
    });

    options?.onProgress?.({ progress: 100 });

    // 缓存远程签名 URL 到本地，避免 Referer 校验导致 403
    const fmt = result.format || 'png';
    const allUrls = result.urls?.length ? result.urls : [result.url];
    let cacheWarning: CacheWarning | undefined;
    const cachedUrls = await cacheRemoteUrls(allUrls, taskId, 'image', result.formats || fmt, {
      forceRemoteCache: true,
      returnLocalCacheUrl: true,
      cacheKey: submissionRequestId,
      extraMetadata: params.assetMetadata
        ? { ...params.assetMetadata }
        : undefined,
      resultVisibility: params.resultVisibility,
      onCacheWarning: (warning) => {
        cacheWarning ||= warning;
      },
    });
    assertCurrentExecutionAttempt(options);
    const cachedPrimary = cachedUrls[0];

    await taskStorageWriter.updateImageRecovery(taskId, {
      requestId: recoveryRequestId || submissionRequestId,
      url:
        requestModel === SEEDREAM_FLASH_MODEL_ID
          ? undefined
          : recoveryUrl || buildImageRecoveryUrl(adapterContext.baseUrl, submissionRequestId),
      status: 'succeeded',
      urls: requestModel === FLUX_31_MODEL_ID || requestModel === NANO_BANANA_3_MODEL_ID ? cachedUrls : allUrls,
      checkedAt: Date.now(),
    });

    const completed = await taskStorageWriter.completeTask(
      taskId,
      {
        url: cachedPrimary,
        urls: cachedUrls.length > 1 ? cachedUrls : undefined,
        format: fmt,
        size: 0,
        width: result.width,
        height: result.height,
        ...(cacheWarning ? { cacheWarning } : {}),
      },
      submissionRequestId,
      createStorageWriteGuard(options)
    );
    if (completed === false) {
      const staleAttemptError = new Error('图片提交已被取消或替代');
      staleAttemptError.name = 'AbortError';
      throw staleAttemptError;
    }
  } catch (error: any) {
    attachImageRecoveryRequestId(error, recoveryRequestId);
    const duration = Date.now() - logStartTime;
    const errorMessage = error.message || 'Image generation failed (adapter)';
    if (error instanceof SubmissionPersistenceError) throw error;

    if (options?.isCurrentAttempt?.() === false) {
      failLLMApiLog(logId, { duration, errorMessage });
      throw error;
    }

    const credentialErrorKind = classifyApiCredentialError(error);
    if (credentialErrorKind) {
      dispatchApiAuthError({
        message: errorMessage,
        source: 'image',
        reason: credentialErrorKind,
      });
    }

    failLLMApiLog(logId, { duration, errorMessage });
    if (isImageSubmissionOutcomeUnknownError(error)) {
      throw error;
    }
    await taskStorageWriter.failTask(
      taskId,
      toImageTaskError(error, error.code || 'IMAGE_GENERATION_ERROR', params.model),
      submissionRequestId,
      createStorageWriteGuard(options)
    );
    throw error;
  }
}

const isVirtualPath = (u: string) =>
  u.startsWith('/__aitu_cache__/') || u.startsWith('/asset-library/');

/**
 * 通过专用 adapter 生成视频（kling 等非 gemini 模型）
 * 复用 LLM 日志、任务存储、认证错误检测
 */
export async function executeVideoViaAdapter(
  taskId: string,
  adapter: VideoModelAdapter,
  params: {
    prompt: string;
    model: string;
    modelRef?: ModelRef | null;
    size?: string;
    duration?: string;
    referenceImages?: string[];
    inputReference?: string;
    params?: Record<string, unknown>;
    resultVisibility?: TaskResultVisibility;
  },
  options?: ExecutionOptions,
  startTime?: number
): Promise<void> {
  const logStartTime = startTime || Date.now();

  const refUrls =
    (params.referenceImages && params.referenceImages.length > 0
      ? params.referenceImages
      : undefined) ||
    (params.inputReference ? [params.inputReference] : undefined);

  const logId = startLLMApiLog({
    endpoint: `adapter:${adapter.id}`,
    model: params.model,
    taskType: 'video',
    prompt: params.prompt,
    taskId,
    hasReferenceImages: !!refUrls && refUrls.length > 0,
    referenceImageCount: refUrls?.length,
    referenceImages: refUrls?.map(
      (url) => ({ url, size: 0, width: 0, height: 0 } as LLMReferenceImage)
    ),
  });

  try {
    let processedImages: string[] | undefined;
    if (refUrls && refUrls.length > 0) {
      processedImages = await materializeReferenceImagesSequentially(refUrls, {
        ...options,
        preserveUrl: (url) => isHappyWanModel(params.model) || isMuseVideoModel(params.model) || !isVirtualPath(url),
      });
    }
    assertCurrentExecutionAttempt(options);

    options?.onProgress?.({ progress: 10, phase: 'submitting' });

    const museDuration = isMuseVideoModel(params.model) ? museVideoDuration(params.duration ?? params.params?.duration ?? params.params?.seconds ?? 10) : undefined;
    const durationNum = museDuration !== undefined ? (museDuration === 'auto' ? -1 : museDuration) : params.duration
      ? isSeedance26ModelId(params.model)
        ? Number(params.duration)
        : parseInt(params.duration, 10)
      : undefined;

    const result = await adapter.generateVideo(
      getAdapterContextFromSettings('video', params.modelRef || params.model),
      {
        prompt: params.prompt,
        model: params.model,
        modelRef: params.modelRef || null,
        size: params.size,
        duration: durationNum,
        referenceImages: processedImages,
        params: {
          ...params.params,
          onProgress: (progress: number) => {
            if (
              options?.signal?.aborted ||
              options?.isCurrentAttempt?.() === false
            ) {
              return;
            }
            const safeProgress = Math.min(100, Math.max(10, progress));
            options?.onProgress?.({
              progress: safeProgress,
              phase: safeProgress <= 10 ? 'submitting' : 'polling',
            });
          },
          onSubmitted: async (videoId: string, apiRequestId?: string) => {
            // Accepted video tasks can attach a late receipt to a cancelled attempt.
            if (params.model !== KLING_45_MODEL && !isMuseVideoModel(params.model) &&
                (options?.signal?.aborted || options?.isCurrentAttempt?.() === false)) return;
            const route = createTaskInvocationRouteSnapshot(
              'video',
              params.modelRef || params.model
            );
            options?.onVideoSubmitted?.(videoId, route, apiRequestId);
            if (
              options?.signal?.aborted ||
              options?.isCurrentAttempt?.() === false
            ) {
              return;
            }
            await taskStorageWriter.updateRemoteId(
              taskId,
              videoId,
              route,
              undefined,
              { ...createStorageWriteGuard(options), apiRequestId }
            );
          },
        },
      }
    );
    assertCurrentExecutionAttempt(options);

    const duration = Date.now() - logStartTime;

    completeLLMApiLog(logId, {
      httpStatus: 200,
      duration,
      resultType: 'video',
      resultCount: 1,
      resultUrl: result.url,
    });

    options?.onProgress?.({ progress: 100 });

    // 缓存远程签名 URL 到本地
    const videoFmt = result.format || 'mp4';
    let cacheWarning: CacheWarning | undefined;
    const cachedVideoUrl = await cacheRemoteUrl(
      result.url,
      taskId,
      'video',
      videoFmt,
      undefined,
      {
        signal: options?.signal,
        forceRemoteCache: true,
        returnLocalCacheUrl: true,
        resultVisibility: params.resultVisibility,
        onCacheWarning: (warning) => {
          cacheWarning ||= warning;
        },
      }
    );
    assertCurrentExecutionAttempt(options);

    await taskStorageWriter.completeTask(
      taskId,
      {
        url: cachedVideoUrl,
        format: videoFmt,
        size: 0,
        duration: result.duration,
        ...(result.videoTaskId != null ? { videoTaskId: result.videoTaskId } : {}),
        ...(result.upgradeExpiresAt != null ? { upgradeExpiresAt: result.upgradeExpiresAt } : {}),
        ...(result.lastFrameUrl ? { lastFrameUrl: result.lastFrameUrl } : {}),
        ...(cacheWarning ? { cacheWarning } : {}),
      },
      undefined,
      createStorageWriteGuard(options)
    );
  } catch (error: any) {
    const duration = Date.now() - logStartTime;
    const errorMessage = error.message || 'Video generation failed (adapter)';
    if (error instanceof SubmissionPersistenceError) throw error;

    if (options?.signal?.aborted || options?.isCurrentAttempt?.() === false) {
      failLLMApiLog(logId, { duration, errorMessage });
      throw error;
    }

    const credentialErrorKind = classifyApiCredentialError(error);
    if (credentialErrorKind) {
      dispatchApiAuthError({
        message: errorMessage,
        source: 'video',
        reason: credentialErrorKind,
      });
    }

    failLLMApiLog(logId, { duration, errorMessage });
    await taskStorageWriter.failTask(
      taskId,
      toImageTaskError(error, error.code || 'VIDEO_GENERATION_ERROR', params.model),
      undefined,
      createStorageWriteGuard(options)
    );
    throw error;
  }
}
