import { isMuseVideoModel, museVideoDuration } from '../../constants/muse-video';
import { getTuziVideoResultMetadata } from '../tuzi-video-result';
import { FLUX_31_MODEL_ID } from '../../constants/flux-31-image';
import { tuziFlux31ImageAdapter } from './tuzi-flux-31-image-adapter';
import { NANO_BANANA_3_MODEL_ID } from '../../constants/nano-banana';
import { registerWanImageAdapter } from './wan-image-adapter';
import { KLING_45_MODEL, getTuziVideoModelConfig } from '../../constants/tuzi-video-models';
import { defaultGeminiClient, generateImageDirect } from '../../utils/gemini-api';
import { asyncImageAPIService } from '../async-image-api-service';
import {
  audioAPIService,
  extractAudioGenerationResult,
} from '../audio-api-service';
import { videoAPIService } from '../video-api-service';
import { getFileExtension, normalizeImageDataUrl } from '@aitu/utils';
import {
  DEFAULT_AUDIO_MODEL_ID,
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_VIDEO_MODEL_ID,
  AUDIO_MODELS,
  IMAGE_MODEL_MORE_OPTIONS,
  IMAGE_MODEL_VIP_OPTIONS,
  VIDEO_MODELS,
  ModelVendor,
  isGPTImage26ModelId,
} from '../../constants/model-config';
import type { UploadedVideoImage } from '../../types/video.types';
import type {
  AudioModelAdapter,
  AudioGenerationRequest,
  AdapterContext,
  ImageModelAdapter,
  VideoModelAdapter,
  ImageGenerationRequest,
  VideoGenerationRequest,
} from './types';
import { registerModelAdapter } from './registry';
import { registerKlingAdapter } from './kling-adapter';
import { registerHappyHorseAdapter } from './happyhorse-adapter';
import { registerMJImageAdapter } from './mj-image-adapter';
import { registerFluxAdapter } from './flux-adapter';
import { registerSeedreamAdapter } from './seedream-adapter';
import { registerSeedreamFlashAdapter } from './seedream-flash-adapter';
import { registerSeedanceAdapter } from './seedance-adapter';
import {
  registerGPTImageAdapter,
  parseGPTImageResponse,
  resolveGeneratedImageDimensions,
} from './gpt-image-adapter';
import { normalizeGPTImage26Request, validateGPTImage26Output } from './gpt-image-26-request';
import { buildImageRequestPrompt } from './image-request-prompt';
import { registerTuziGPTImageAdapter, tuziGPTImageAdapter } from './tuzi-gpt-image-adapter';
import { registerTuziFlux3ImageAdapter } from './tuzi-flux-3-image-adapter';
import { registerCustomHttpAdapters } from './custom-http-adapter';
import { registerSeedance2Adapter } from './seedance2-adapter';
import {
  isGPTImage2Model,
  resolveImageResolutionTier,
} from './image-size-quality-resolver';

const imageModelIds = [...IMAGE_MODEL_VIP_OPTIONS, ...IMAGE_MODEL_MORE_OPTIONS]
  .map((model) => model.id)
  .filter(
    (modelId) =>
      !modelId.startsWith('mj-') &&
      !modelId.startsWith('bfl-flux-') &&
      !modelId.startsWith('flux-kontext-') &&
      modelId !== 'flux-3-image' && modelId !== FLUX_31_MODEL_ID &&
      !modelId.includes('seedream') // 所有 Seedream 统一由 seedream-adapter 处理
  );

const videoModelIds = VIDEO_MODELS.map((model) => model.id).filter(
  (modelId) =>
    (!modelId.startsWith('kling') || getTuziVideoModelConfig(modelId)?.provider === 'kling') &&
    !modelId.startsWith('seedance') &&
    !modelId.includes('happyhorse')
);

const audioModelIds = AUDIO_MODELS.map((model) => model.id);

function isGptImageModel(model: string): boolean {
  const lowerId = model.toLowerCase();
  return lowerId.startsWith('gpt-image') || lowerId.includes('gpt-image');
}

const extractImageUrl = (
  response: any,
  prompt: string,
  model: string
): { url: string; urls?: string[]; formats?: string[]; format: string; raw?: unknown } => {
  if (
    response?.data &&
    Array.isArray(response.data) &&
    response.data.length > 0
  ) {
    const imageData = response.data[0];
    const urls = response.data
      .map(
        (item: any) =>
          item?.url ||
          (item?.b64_json
            ? normalizeImageDataUrl(item.b64_json)
            : undefined)
      )
      .filter(Boolean) as string[];
    const formats = model === NANO_BANANA_3_MODEL_ID && response.data.some((item: { mime_type?: string }) => item?.mime_type)
      ? response.data.filter((item: { url?: string; b64_json?: string }) => item?.url || item?.b64_json)
          .map((item: { mime_type?: string }, i: number) =>
            (item.mime_type && getFileExtension('', item.mime_type)) || getFileExtension(urls[i]))
      : undefined;
    const format = formats?.[0] || getFileExtension(urls[0]) || 'png';
    if (imageData.url) {
      return {
        url: normalizeImageDataUrl(imageData.url),
        urls,
        ...(formats ? { formats } : {}),
        format: format === 'bin' ? 'png' : format,
        raw: response,
      };
    }
    if (imageData.b64_json) {
      const normalizedUrl = normalizeImageDataUrl(imageData.b64_json);
      return {
        url: normalizedUrl,
        urls,
        ...(formats ? { formats } : {}),
        format: format === 'bin' ? 'png' : format,
        raw: response,
      };
    }
  }

  const message = response?.revised_prompt
    ? String(response.revised_prompt).replace(
        `Generate an image: ${prompt}: `,
        ''
      )
    : JSON.stringify(response);

  throw new Error(`API 未返回有效的图片数据: ${message}`);
};

const toUploadedVideoImages = (
  referenceImages?: string[]
): UploadedVideoImage[] | undefined => {
  if (!referenceImages || referenceImages.length === 0) {
    return undefined;
  }

  return referenceImages.map((url, index) => ({
    slot: index,
    url,
    name: `reference-${index + 1}.png`,
  }));
};

function shouldUseAsyncImageEndpoint(
  context: AdapterContext,
  _model: string
): boolean {
  return (
    context.binding?.protocol === 'openai.async.media' ||
    context.binding?.requestSchema === 'openai.async.image.form'
  );
}

export const geminiImageAdapter: ImageModelAdapter = {
  id: 'gemini-image-adapter',
  label: 'Gemini Image',
  kind: 'image',
  docsUrl: 'https://tuzi-api.apifox.cn',
  matchProtocols: [
    'openai.images.generations',
    'openai.async.media',
    'google.generateContent',
  ],
  matchRequestSchemas: [
    'openai.image.basic-json',
    'openai.async.image.form',
    'google.generate-content.image-inline',
  ],
  matchVendors: [ModelVendor.GEMINI],
  supportedModels: imageModelIds,
  defaultModel: DEFAULT_IMAGE_MODEL_ID,
  async generateImage(context, request: ImageGenerationRequest) {
    request = normalizeGPTImage26Request(
      request,
      context.binding?.modelId || request.modelRef?.modelId || request.model
    );
    request = { ...request, prompt: buildImageRequestPrompt(request) };
    const model = request.model || DEFAULT_IMAGE_MODEL_ID;
    // Use the native-compatible contract for format and image controls that the
    // basic client cannot forward, preserving the selected provider.
    if (isGPTImage26ModelId(model) && (
      request.params?.output_format || request.background || request.inputFidelity ||
      request.params?.quality || request.params?.moderation || request.params?.user
    )) {
      return tuziGPTImageAdapter.generateImage(context, request);
    }

    if (shouldUseAsyncImageEndpoint(context, model)) {
      const result = await asyncImageAPIService.generateWithPolling(
        {
          model,
          modelRef: request.modelRef || null,
          prompt: request.prompt,
          size: request.size,
          referenceImages: request.referenceImages,
          maskImage: request.maskImage,
        },
        {
          interval: 5000,
          onProgress: request.params?.onProgress as
            | ((progress: number, status?: string) => void)
            | undefined,
          onSubmitted: request.params?.onSubmitted as
            | ((remoteId: string) => void)
            | undefined,
          ...(context.onSubmissionAttempt
            ? { onSubmissionAttempt: context.onSubmissionAttempt }
            : {}),
          requestId: context.requestId,
          signal: context.signal,
        }
      );
      const { url, format } = asyncImageAPIService.extractUrlAndFormat(result);
      return { url, format, raw: result };
    }

    const quality =
      isGPTImage26ModelId(model) ? undefined : (
        resolveImageResolutionTier(request.params) ||
        (isGPTImage2Model(model) ? '1k' : undefined)
      );
    const thinking = request.params?.thinking;
    if (
      model === 'gemini-nano-banana-2.1' &&
      thinking !== undefined &&
      thinking !== 'minimal' && thinking !== 'medium' && thinking !== 'high'
    ) {
      throw new Error('Nano Banana 2.1 Thinking 必须为 minimal、medium 或 high');
    }
    const responseFormat = request.params?.response_format as
      | 'url'
      | 'b64_json'
      | undefined;

    const imageOptions: Parameters<
      typeof defaultGeminiClient.generateImage
    >[1] = {
      size: request.size,
      image: request.referenceImages,
      omitDefaultResponseFormat: isGptImageModel(model),
      quality,
      ...(model === NANO_BANANA_3_MODEL_ID
        ? { params: request.params, maskImage: request.maskImage }
        : {}),
      ...(model === 'gemini-nano-banana-2.1'
        ? { thinking: thinking as 'minimal' | 'medium' | 'high' | undefined }
        : {}),
      count:
        typeof request.params?.n === 'number' ? request.params.n : undefined,
      model,
      modelRef: request.modelRef || null,
      requestId: context.requestId,
      signal: context.signal,
      ...(context.onSubmissionAttempt
        ? { onSubmissionAttempt: context.onSubmissionAttempt }
        : {}),
      onResponse: context.onResponse,
    };
    if (responseFormat) {
      imageOptions.response_format = responseFormat;
    }

    const result = model === NANO_BANANA_3_MODEL_ID && context.binding?.protocol === 'google.generateContent'
      ? await generateImageDirect(
          request.prompt,
          { ...imageOptions, fetcher: context.fetcher },
          model,
          request.modelRef,
          { ...context, apiKey: context.apiKey || context.provider?.apiKey || '',
            modelName: model, protocol: context.binding.protocol }
        )
      : await defaultGeminiClient.generateImage(request.prompt, imageOptions);

    return isGPTImage26ModelId(model)
      ? resolveGeneratedImageDimensions(
          validateGPTImage26Output(request, parseGPTImageResponse(result)),
          context.signal
        )
      : extractImageUrl(result, request.prompt, model);
  },
};

export const geminiVideoAdapter: VideoModelAdapter = {
  id: 'gemini-video-adapter',
  label: 'Gemini Video',
  kind: 'video',
  docsUrl: 'https://tuzi-api.apifox.cn',
  matchProtocols: ['openai.async.video'],
  matchRequestSchemas: ['openai.video.form-input-reference', 'tuzi.video.generation-json'],
  matchPredicate(modelConfig) {
    if (modelConfig.type !== 'video') {
      return false;
    }
    const lowerId = modelConfig.id.toLowerCase();
    return (
      (!lowerId.includes('kling') || getTuziVideoModelConfig(lowerId)?.provider === 'kling') &&
      !lowerId.includes('seedance') &&
      !lowerId.includes('happyhorse')
    );
  },
  supportedModels: videoModelIds,
  defaultModel: DEFAULT_VIDEO_MODEL_ID,
  async generateVideo(_context, request: VideoGenerationRequest) {
    const model = (request.model || DEFAULT_VIDEO_MODEL_ID) as any;
    const durationEncoded =
      model && model.startsWith('sora-2-') && /\d+s$/.test(model);
    const adapterParams = request.params
      ? Object.fromEntries(
          Object.entries(request.params).filter(
            ([key]) => key !== 'onProgress' && key !== 'onSubmitted'
          )
        )
      : undefined;
    const kling45 = model === KLING_45_MODEL;
    const seconds = isMuseVideoModel(model) ? String(museVideoDuration(request.duration ?? adapterParams?.duration ?? adapterParams?.seconds ?? 10)) : durationEncoded || (kling45 && request.duration == null)
      ? undefined
      : request.duration
      ? String(request.duration)
      : model?.toString().startsWith('sora')
      ? undefined
      : getTuziVideoModelConfig(model)?.defaultDuration || '8';
    const size = kling45 ? request.size : request.size || getTuziVideoModelConfig(model)?.defaultSize || '1280x720';
    const inputReferences = toUploadedVideoImages(request.referenceImages);

    const result = await videoAPIService.generateVideoWithPolling(
      {
        model,
        modelRef: request.modelRef || null,
        prompt: request.prompt,
        seconds,
        size,
        inputReferences,
        params: adapterParams,
      },
      {
        interval: 5000,
        onProgress: request.params?.onProgress as
          | ((progress: number, status?: string) => void)
          | undefined,
        onSubmitted: request.params?.onSubmitted as
          | ((videoId: string) => void)
          | undefined,
      }
    );

    const url = result.video_url || result.url;
    if (!url) {
      throw new Error('API 未返回有效的视频 URL');
    }

    return {
      url,
      format: 'mp4',
      duration: parseInt(result.seconds || seconds || '0', 10),
      ...getTuziVideoResultMetadata(model, result as unknown as Record<string, unknown>, adapterParams, _context.baseUrl),
      raw: result,
    };
  },
};

export const sunoAudioAdapter: AudioModelAdapter = {
  id: 'suno-audio-adapter',
  label: 'Suno Audio',
  kind: 'audio',
  docsUrl: 'https://tuzi-api.apifox.cn',
  matchProtocols: ['tuzi.suno.music', 'tuzi.suno.v2', 'tuzi.suno.native'],
  matchRequestSchemas: ['tuzi.suno.music.submit', 'tuzi.suno.v2.submit', 'tuzi.suno.native.submit'],
  matchModels: ['suno_music'],
  matchTags: ['suno', 'audio', 'music'],
  supportedModels: audioModelIds,
  defaultModel: DEFAULT_AUDIO_MODEL_ID,
  async generateAudio(_context, request: AudioGenerationRequest) {
    const result = await audioAPIService.generateAudioWithPolling(
      {
        model: request.model || DEFAULT_AUDIO_MODEL_ID,
        modelRef: request.modelRef || null,
        prompt: request.prompt,
        title: request.title,
        tags: request.tags,
        instrumental: request.instrumental,
        mv: request.mv,
        sunoAction: request.sunoAction,
        notifyHook: request.notifyHook,
        continueClipId: request.continueClipId,
        continueTaskId: request.continueTaskId,
        continueAt: request.continueAt,
        infillStartS: request.infillStartS,
        infillEndS: request.infillEndS,
        params: request.params,
      },
      {
        interval: 5000,
        requestContext: _context.provider ? {
          providerContext: _context.provider,
          binding: _context.binding || null,
          signal: _context.signal || request.params?.signal as AbortSignal | undefined,
          fetcher: _context.fetcher,
        } : undefined,
        onProgress: request.params?.onProgress as
          | ((progress: number, status?: string) => void)
          | undefined,
        onSubmitted: request.params?.onSubmitted as
          | ((taskId: string) => void)
          | undefined,
      }
    );

    return extractAudioGenerationResult(result);
  },
};

export function registerDefaultModelAdapters(): void {
  registerCustomHttpAdapters();
  registerWanImageAdapter();
  registerGPTImageAdapter();
  registerTuziGPTImageAdapter();
  registerTuziFlux3ImageAdapter();
  registerModelAdapter(tuziFlux31ImageAdapter);
  registerModelAdapter(geminiImageAdapter);
  registerHappyHorseAdapter();
  registerSeedance2Adapter();
  registerModelAdapter(geminiVideoAdapter);
  registerModelAdapter(sunoAudioAdapter);
  registerKlingAdapter();
  registerMJImageAdapter();
  registerFluxAdapter();
  registerSeedreamFlashAdapter();
  registerSeedreamAdapter();
  registerSeedanceAdapter();
}
