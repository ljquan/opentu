import { buildBananaRequest } from './nano-banana-request';
/**
 * Gemini API 服务函数
 */

import {
  ImageInput,
  GeminiConfig,
  GeminiMessage,
  VideoGenerationOptions,
  ProcessedContent,
  GeminiResponse,
} from './types';
import {
  DEFAULT_CONFIG,
  VIDEO_DEFAULT_CONFIG,
  shouldUseNonStreamMode,
} from './config';
import { prepareImageData, processMixedContent } from './utils';
import {
  callApiWithRetry,
  callGoogleGenerateContentRaw,
  callApiStreamRaw,
  callVideoApiStreamRaw,
} from './apiCalls';
import {
  resolveInvocationRoute,
  settingsManager,
  type ModelRef,
} from '../settings-manager';
import {
  providerTransport,
  readProviderResponseJson,
  readProviderResponseText,
  resolveInvocationPlanFromRoute,
  type ResolvedProviderContext,
  type ProviderAuthStrategy,
} from '../../services/provider-routing';
import { IMAGE_GENERATION_TIMEOUT_MS } from '../../constants/TASK_CONSTANTS';
import { assertBananaNativeRoute, NANO_BANANA_3_MODEL_ID, usesNanoBananaImageBinding } from '../../constants/nano-banana';
import { SEEDREAM_FLASH_MODEL_ID } from '../../constants/seedream-flash';
import { validateAndEnsureConfig } from './auth';
import {
  startLLMApiLog,
  completeLLMApiLog,
  failLLMApiLog,
  type LLMApiLog,
} from '../../services/media-executor/llm-api-logger';
import { normalizeImageDataUrl, truncate } from '@aitu/utils';
import {
  inferGeminiImageQuality,
  resolveGeminiImageRequestSize,
} from '../gemini-image-size';

function inferAuthTypeFromRoute(
  route: ReturnType<typeof resolveInvocationRoute>
): ProviderAuthStrategy {
  return 'bearer';
}

function buildProviderContextFromConfig(config: {
  apiKey: string;
  baseUrl: string;
  authType?: ProviderAuthStrategy;
  providerType?: string;
  extraHeaders?: Record<string, string>;
  provider?: ResolvedProviderContext | null;
}): ResolvedProviderContext {
  return (
    config.provider || {
      profileId: 'runtime',
      profileName: 'Runtime',
      providerType: config.providerType || 'custom',
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      authType: config.authType || 'bearer',
      extraHeaders: config.extraHeaders,
    }
  );
}

function buildRuntimeConfig(
  routeType: 'text' | 'image' | 'video',
  routeModel: string | ModelRef | null | undefined,
  fallbackModelName: string,
  defaults:
    | Partial<typeof DEFAULT_CONFIG>
    | Partial<typeof VIDEO_DEFAULT_CONFIG>
) {
  const route = resolveInvocationRoute(routeType, routeModel);
  const plan = resolveInvocationPlanFromRoute(routeType, routeModel);

  return {
    route,
    plan,
    config: {
      ...defaults,
      apiKey: route.apiKey,
      baseUrl: route.baseUrl,
      modelName: route.modelId || fallbackModelName,
      authType: plan?.provider.authType || inferAuthTypeFromRoute(route),
      providerType:
        plan?.provider.providerType || route.providerType || 'custom',
      extraHeaders: plan?.provider.extraHeaders,
      protocol: plan?.binding.protocol || null,
      binding: plan?.binding || null,
      provider: plan?.provider || null,
    },
  };
}

export function normalizeAspectRatio(size?: string): string | undefined {
  if (!size || size === 'auto') {
    return undefined;
  }

  const normalizedSize = size.trim();

  const canonicalAspectRatioMap: Record<string, string> = {
    '1x1': '1:1',
    '2x3': '2:3',
    '3x2': '3:2',
    '3x4': '3:4',
    '4x3': '4:3',
    '4x5': '4:5',
    '5x4': '5:4',
    '9x16': '9:16',
    '16x9': '16:9',
    '21x9': '21:9',
  };

  const normalizedLower = normalizedSize.toLowerCase();
  if (canonicalAspectRatioMap[normalizedLower]) {
    return canonicalAspectRatioMap[normalizedLower];
  }

  if (size.includes(':')) {
    return normalizedSize;
  }

  if (!size.includes('x')) {
    return undefined;
  }

  const [wRaw, hRaw] = size.split('x');
  const width = Number(wRaw);
  const height = Number(hRaw);
  if (!width || !height) {
    return undefined;
  }

  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(width, height);
  return `${width / divisor}:${height / divisor}`;
}

function normalizeGoogleImageSize(
  quality?: '1k' | '2k' | '4k'
): '1K' | '2K' | '4K' | undefined {
  if (!quality) {
    return undefined;
  }

  return quality.toUpperCase() as '1K' | '2K' | '4K';
}

function resolveImageQuality(
  quality: '1k' | '2k' | '4k' | undefined,
  modelId?: string
): '1k' | '2k' | '4k' | undefined {
  return quality || inferGeminiImageQuality(modelId);
}

function normalizeGoogleImageResult(content: string): {
  data: Array<{ b64_json?: string; url?: string }>;
} {
  const base64Matches = Array.from(
    content.matchAll(/data:([^;]+);base64,([A-Za-z0-9+/=]+)/g)
  );
  const urlMatches = Array.from(content.matchAll(/https?:\/\/[^\s<>"')]+/g));

  return {
    data: [
      ...base64Matches.map((match) => ({
        b64_json: match[2],
        url: match[0],
      })),
      ...urlMatches.map((match) => ({
        url: match[0],
      })),
    ],
  };
}

/**
 * 调用 Gemini API 进行图像生成
 * 使用专用的 /v1/images/generations 接口
 * 不再依赖 SW 任务队列，直接在主线程 fetch
 */
export async function generateImageWithGemini(
  prompt: string,
  options: {
    size?: string;
    image?: string | string[]; // 支持单图或多图
    response_format?: 'url' | 'b64_json';
    omitDefaultResponseFormat?: boolean;
    quality?: '1k' | '2k' | '4k';
    thinking?: 'minimal' | 'medium' | 'high';
    count?: number;
    params?: Record<string, unknown>;
    maskImage?: string;
    model?: string; // 支持指定模型
    modelRef?: ModelRef | null;
    requestId?: string;
    signal?: AbortSignal;
    onSubmissionAttempt?: () => void | Promise<void>;
    onResponse?: (response: Response) => void | Promise<void>;
  } = {}
): Promise<any> {
  // 等待设置管理器初始化完成
  await settingsManager.waitForInitialization();

  const routeModel = options.modelRef || options.model;
  const route = resolveInvocationRoute('image', routeModel);
  const modelName =
    route.modelId ||
    DEFAULT_CONFIG.modelName ||
    'gemini-3-pro-image-preview-vip';

  return generateImageDirect(prompt, options, modelName, routeModel);
}

// generateImageViaSW 已移除 - 不再依赖 SW 任务队列

/**
 * 使用 fetch 生成图片
 */
export async function generateImageDirect(
  prompt: string,
  options: {
    fetcher?: typeof fetch;
    size?: string;
    image?: string | string[];
    response_format?: 'url' | 'b64_json';
    omitDefaultResponseFormat?: boolean;
    quality?: '1k' | '2k' | '4k';
    thinking?: 'minimal' | 'medium' | 'high';
    count?: number;
    params?: Record<string, unknown>;
    maskImage?: string;
    model?: string;
    modelRef?: ModelRef | null;
    requestId?: string;
    signal?: AbortSignal;
    onSubmissionAttempt?: () => void | Promise<void>;
    onResponse?: (response: Response) => void | Promise<void>;
  },
  modelName: string,
  routeModel?: string | ModelRef | null,
  configOverride?: GeminiConfig
): Promise<any> {
  const runtimeConfig = configOverride || buildRuntimeConfig(
    'image',
    routeModel || modelName,
    modelName,
    DEFAULT_CONFIG
  ).config;
  const startTime = Date.now();

  // 开始记录 LLM API 调用（降级模式）
  const referenceImages = options.image
    ? Array.isArray(options.image)
      ? options.image
      : [options.image]
    : undefined;
  if (usesNanoBananaImageBinding(modelName) && (referenceImages?.length || 0) > 14) {
    throw new Error(`${modelName} 最多支持 14 张参考图`);
  }
  if (modelName === 'gemini-nano-banana-2.1') {
    if (options.quality && !['1k', '2k', '4k'].includes(options.quality)) {
      throw new Error('Nano Banana 2.1 分辨率必须为 1K、2K 或 4K');
    }
    if (options.thinking && !['minimal', 'medium', 'high'].includes(options.thinking)) {
      throw new Error('Nano Banana 2.1 Thinking 必须为 minimal、medium 或 high');
    }
  }
  const submitPath = runtimeConfig.binding?.submitPath || '/images/generations';
  const logId = startLLMApiLog({
    endpoint: submitPath,
    model: modelName,
    taskType: 'image',
    prompt,
    hasReferenceImages: referenceImages && referenceImages.length > 0,
    referenceImageCount: referenceImages?.length,
  });

  try {
    const validatedConfig = await validateAndEnsureConfig(runtimeConfig);
    if (modelName === SEEDREAM_FLASH_MODEL_ID) {
      const { seedreamFlashImageAdapter } = await import(
        '../../services/model-adapters/seedream-flash-adapter'
      );
      const result = await seedreamFlashImageAdapter.generateImage(
        {
          ...validatedConfig,
          provider: buildProviderContextFromConfig(validatedConfig),
          operation: 'image',
          fetcher: options.fetcher,
          signal: options.signal,
          requestId: options.requestId,
          onSubmissionAttempt: options.onSubmissionAttempt,
          onResponse: options.onResponse,
        },
        {
          model: modelName,
          prompt,
          size: options.size === 'auto' ? undefined : options.size,
          referenceImages,
          params: {
            ...options.params,
            ...(options.response_format ? { response_format: options.response_format } : {}),
            ...(options.count !== undefined ? { n: options.count } : {}),
          },
        }
      );
      completeLLMApiLog(logId, {
        httpStatus: 200,
        duration: Date.now() - startTime,
        resultType: 'image',
        resultCount: 1,
      });
      return result.raw;
    }
    const imageQuality = resolveImageQuality(options.quality, modelName);

    assertBananaNativeRoute(modelName, validatedConfig.binding || {
      protocol: validatedConfig.protocol, profileId: validatedConfig.provider?.profileId,
    }, options.params, options.maskImage, options.modelRef?.profileId);
    if (validatedConfig.protocol === 'google.generateContent') {
      const banana = modelName === NANO_BANANA_3_MODEL_ID
        ? await buildBananaRequest(validatedConfig.provider?.baseUrl || validatedConfig.baseUrl, prompt,
            referenceImages || [], normalizeAspectRatio(options.size), { ...options.params, resolution: options.params?.resolution ?? imageQuality }, options.maskImage)
        : undefined;
      const imageSize = normalizeGoogleImageSize(imageQuality || (modelName === 'gemini-nano-banana-2.1' ? '1k' : undefined));
      const content = banana?.content ?? [
        {
          type: 'text' as const,
          text: prompt,
        },
        ...(referenceImages || []).map((url) => ({
          type: 'image_url' as const,
          image_url: {
            url,
          },
        })),
      ];

      const response = await callGoogleGenerateContentRaw(
        validatedConfig,
        [
          {
            role: 'user',
            content,
          },
        ],
        {
          stream: false,
          requestId: options.requestId,
          signal: options.signal,
          fetcher: options.fetcher,
          ...(options.onSubmissionAttempt
            ? { onSubmissionAttempt: options.onSubmissionAttempt }
            : {}),
          onResponse: options.onResponse,
          ...(banana ? { bananaOutput: banana.svg ? 'svg' as const : 'raster' as const, tools: banana.tools, camelCaseInline: banana.camelCaseInline } : {}),
          generationConfig: banana?.generationConfig ?? {
            responseModalities: ['IMAGE'],
            ...(modelName === 'gemini-nano-banana-2.1'
              ? { thinkingConfig: { thinkingLevel: options.thinking || 'medium' } }
              : {}),
            imageConfig: {
              ...(normalizeAspectRatio(options.size)
                ? { aspectRatio: normalizeAspectRatio(options.size) }
                : {}),
              ...(imageSize ? { imageSize } : {}),
            },
          },
        }
      );

      const duration = Date.now() - startTime;
      const normalizedResult = response.images ? { data: response.images } : normalizeGoogleImageResult(
        response.choices[0]?.message?.content || ''
      );

      completeLLMApiLog(logId, {
        httpStatus: 200,
        duration,
        resultType: 'image',
        resultCount: normalizedResult.data.length || 1,
      });

      return normalizedResult;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.requestId ? { 'X-Request-Id': options.requestId } : {}),
    };

    // 构建请求体 - 强调生成图片
    const enhancedPrompt = `Generate an image: ${prompt}`;
    const data: any = {
      model: validatedConfig.modelName || 'gemini-3-pro-image-preview-vip',
      prompt: enhancedPrompt,
    };
    if (options.response_format) {
      data.response_format = options.response_format;
    } else if (!options.omitDefaultResponseFormat) {
      data.response_format = 'url'; // 默认返回 url
    }

    // size 参数可选，不传则由 API 自动决定（对应 auto）
    if (options.size && options.size !== 'auto') {
      data.size = resolveGeminiImageRequestSize(
        options.size,
        imageQuality,
        modelName
      );
    }

    // image 参数可选（单图或多图）
    if (options.image) {
      data.image = options.image;
    }

    // quality 参数可选
    if (imageQuality) {
      data.quality = imageQuality;
    }

    if (
      typeof options.count === 'number' &&
      Number.isFinite(options.count) &&
      options.count > 1
    ) {
      data.n = Math.min(Math.max(Math.round(options.count), 1), 10);
    }

    await options.onSubmissionAttempt?.();
    const response = await providerTransport.send(
      buildProviderContextFromConfig(validatedConfig),
      {
        path: validatedConfig.binding?.submitPath || '/images/generations',
        baseUrlStrategy: validatedConfig.binding?.baseUrlStrategy,
        method: 'POST',
        headers,
        body: JSON.stringify(data),
        signal: options.signal,
        fetcher: options.fetcher,
        timeoutMs: IMAGE_GENERATION_TIMEOUT_MS,
        requestId: options.requestId,
        controlledResponseBody: true,
        onResponse: options.onResponse,
      }
    );

    if (!response.ok) {
      const errorText = await readProviderResponseText(response);
      console.error('[ImageAPI] Request failed:', response.status, errorText);
      const duration = Date.now() - startTime;
      failLLMApiLog(logId, {
        httpStatus: response.status,
        duration,
        errorMessage: errorText.substring(0, 500),
      });
      const error = new Error(
        `图片生成请求失败: ${response.status} - ${errorText}`
      );
      (error as any).apiErrorBody = errorText;
      (error as any).httpStatus = response.status;
      throw error;
    }

    const result = await readProviderResponseJson<Record<string, any>>(
      response
    );
    const duration = Date.now() - startTime;

    // 提取结果 URL
    const resultUrl = result.data?.[0]?.url || result.data?.[0]?.b64_json;
    const normalizedResultUrl =
      typeof resultUrl === 'string'
        ? normalizeImageDataUrl(resultUrl)
        : undefined;

    completeLLMApiLog(logId, {
      httpStatus: response.status,
      duration,
      resultType: 'image',
      resultCount: result.data?.length || 1,
      resultUrl: normalizedResultUrl?.substring(0, 200),
    });

    return result;
  } catch (error: any) {
    const duration = Date.now() - startTime;
    // 如果错误还没被记录（非 HTTP 错误）
    if (!error.httpStatus) {
      failLLMApiLog(logId, {
        duration,
        errorMessage: error.message || 'Image generation failed',
      });
    }
    throw error;
  }
}

/**
 * 调用 Gemini API 进行视频生成
 */
export async function generateVideoWithGemini(
  prompt: string,
  image: ImageInput | null,
  options: VideoGenerationOptions = {}
): Promise<{
  response: GeminiResponse;
  processedContent: ProcessedContent;
}> {
  // 等待设置管理器初始化完成
  await settingsManager.waitForInitialization();
  const { config } = buildRuntimeConfig(
    'video',
    null,
    VIDEO_DEFAULT_CONFIG.modelName || 'veo3',
    VIDEO_DEFAULT_CONFIG
  );
  const validatedConfig = await validateAndEnsureConfig(config);

  // 准备图片数据（现在是可选的）
  let imageContent;
  if (image) {
    try {
      // console.log('处理视频生成源图片...');
      const imageData = await prepareImageData(image);
      imageContent = {
        type: 'image_url' as const,
        image_url: {
          url: imageData,
        },
      };
      // console.log('视频生成源图片处理完成');
    } catch (error) {
      console.error('处理源图片时出错:', error);
      throw error;
    }
  } else {
    // console.log('无源图片，使用纯文本生成视频');
  }

  // 构建视频生成专用的提示词（根据是否有图片使用不同提示词）
  const videoPrompt = image
    ? `Generate a video based on this image and description: "${prompt}"`
    : `Generate a video based on this description: "${prompt}"`;

  // 构建消息内容（只有在有图片时才包含图片）
  const contentList =
    image && imageContent
      ? [{ type: 'text' as const, text: videoPrompt }, imageContent]
      : [{ type: 'text' as const, text: videoPrompt }];

  const messages: GeminiMessage[] = [
    {
      role: 'user',
      content: contentList,
    },
  ];

  // console.log('开始调用视频生成API...');

  // 使用专用的视频生成流式调用
  const response = await callVideoApiStreamRaw(
    validatedConfig,
    messages,
    options
  );

  // 处理响应内容
  const responseContent = response.choices[0]?.message?.content || '';
  const processedContent = processMixedContent(responseContent);

  return {
    response,
    processedContent,
  };
}

/**
 * 调用 Gemini API 进行聊天对话（支持图片输入）
 */
export async function chatWithGemini(
  prompt: string,
  images: ImageInput[] = [],
  onChunk?: (content: string) => void
): Promise<{
  response: GeminiResponse;
  processedContent: ProcessedContent;
}> {
  // 等待设置管理器初始化完成
  await settingsManager.waitForInitialization();
  const { config } = buildRuntimeConfig(
    images.length > 0 ? 'image' : 'text',
    null,
    DEFAULT_CONFIG.modelName || 'gemini-2.0-flash',
    DEFAULT_CONFIG
  );
  const validatedConfig = await validateAndEnsureConfig(config);

  // 准备图片数据
  const imageContents = [];
  for (let i = 0; i < images.length; i++) {
    try {
      // console.log(`处理第 ${i + 1} 张图片...`);
      const imageData = await prepareImageData(images[i]);
      imageContents.push({
        type: 'image_url' as const,
        image_url: {
          url: imageData,
        },
      });
    } catch (error) {
      console.error(`处理第 ${i + 1} 张图片时出错:`, error);
      throw error;
    }
  }

  // 构建消息内容
  const contentList = [
    { type: 'text' as const, text: prompt },
    ...imageContents,
  ];

  const messages: GeminiMessage[] = [
    {
      role: 'user',
      content: contentList,
    },
  ];

  // console.log(`共发送 ${imageContents.length} 张图片到 Gemini API`);

  // 根据模型选择流式或非流式调用
  let response: GeminiResponse;
  const modelName = validatedConfig.modelName || '';

  if (shouldUseNonStreamMode(modelName)) {
    // 某些模型（如 seedream）在流式模式下可能返回不完整响应，使用非流式调用
    // console.log(`模型 ${modelName} 使用非流式调用确保响应完整`);
    response = await callApiWithRetry(validatedConfig, messages);
    // Non-stream mode simulates one chunk at the end if callback is provided
    if (onChunk && response.choices[0]?.message?.content) {
      onChunk(response.choices[0].message.content);
    }
  } else if (images.length > 0 || onChunk) {
    // 其他模型：图文混合或明确要求流式（提供了 onChunk）使用流式调用
    // console.log('使用流式调用');
    response = await callApiStreamRaw(validatedConfig, messages, onChunk);
  } else {
    // 纯文本且无流式回调，可以使用非流式调用
    response = await callApiWithRetry(validatedConfig, messages);
  }

  // 处理响应内容
  const responseContent = response.choices[0]?.message?.content || '';
  const processedContent = processMixedContent(responseContent);

  return {
    response,
    processedContent,
  };
}

/**
 * sendChatWithGemini 的日志元数据
 */
export interface SendChatLogMeta {
  taskType?: LLMApiLog['taskType'];
  taskId?: string;
  prompt?: string;
}

/**
 * 发送多轮对话消息
 * @param messages 消息列表
 * @param onChunk 流式回调
 * @param signal 取消信号
 * @param temporaryModel 临时模型引用（仅在当前会话中使用，不影响全局设置）
 * @param logMeta 日志元数据，不传则默认 taskType='chat'
 */
export async function sendChatWithGemini(
  messages: GeminiMessage[],
  onChunk?: (content: string) => void,
  signal?: AbortSignal,
  temporaryModel?: string | ModelRef | null,
  logMeta?: SendChatLogMeta,
  responseFormat?: 'json_object'
): Promise<GeminiResponse> {
  // 等待设置管理器初始化完成
  const t0 = Date.now();
  await settingsManager.waitForInitialization();
  const { config } = buildRuntimeConfig(
    'text',
    temporaryModel || null,
    'gpt-4o-mini',
    DEFAULT_CONFIG
  );
  const t1 = Date.now();
  const validatedConfig = await validateAndEnsureConfig(config);
  // --- LLM API 日志 ---
  const firstTextContent = messages[0]?.content;
  const firstTextPart = Array.isArray(firstTextContent)
    ? firstTextContent.find((p) => p.type === 'text')
    : undefined;
  const autoPrompt =
    logMeta?.prompt ||
    (firstTextPart && 'text' in firstTextPart ? firstTextPart.text : undefined);
  const logId = startLLMApiLog({
    endpoint: config.baseUrl || '/chat/completions',
    model: config.modelName || 'unknown',
    taskType: logMeta?.taskType || 'chat',
    prompt: autoPrompt,
    taskId: logMeta?.taskId,
  });
  const startTime = Date.now();

  try {
    let resultText = '';

    // 只有显式需要流式回调的聊天链路才走流式；
    // 结构化 JSON / 分析类场景应保持非流式以获得完整响应。
    let response: GeminiResponse;
    if (onChunk) {
      response = await callApiStreamRaw(
        validatedConfig,
        messages,
        (chunk) => {
          resultText += chunk;
          onChunk(chunk);
        },
        signal
      );
    } else {
      response = await callApiWithRetry(
        responseFormat ? { ...validatedConfig, responseFormat } : validatedConfig,
        messages,
        signal
      );
      resultText = response.choices?.[0]?.message?.content || '';
    }

    completeLLMApiLog(logId, {
      httpStatus: 200,
      duration: Date.now() - startTime,
      resultType: 'text',
      resultText: resultText ? truncate(resultText, 1000) : undefined,
    });

    return response;
  } catch (error: any) {
    failLLMApiLog(logId, {
      duration: Date.now() - startTime,
      errorMessage: error.message || String(error),
    });
    throw error;
  }
}
