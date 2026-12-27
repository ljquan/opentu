import { readImageApiError, createImageApiError } from '../../utils/image-error-details';
import {
  base64ToBlob,
  getFileExtension,
  inferImageMimeTypeFromBase64,
  normalizeImageDataUrl,
} from '@aitu/utils';
import {
  resolveOfficialGPTImageQuality,
  resolveOfficialGPTImageEditSize,
  resolveOfficialGPTImageSize,
} from './image-size-quality-resolver';
import {
  normalizeTuziGPTImageModelId,
  shouldRetryTuziGPTImageAlias,
} from './image-request-schemas';
import { sendAdapterRequest } from './context';
import { readProviderResponseJson, readProviderResponseText } from '../provider-routing';
import { registerModelAdapter } from './registry';
import {
  getGPTImage26OutputFields,
  isGPTImage26GifEditRequest,
  normalizeGPTImage26Request,
  validateGPTImage26Output,
} from './gpt-image-26-request';
import { isVirtualMediaUrl } from '../../utils/virtual-media-url';
import { buildImageRequestPrompt } from './image-request-prompt';
import { MUSE_IMAGE_EDIT_SCHEMA, MUSE_IMAGE_GENERATION_SCHEMA, MUSE_IMAGE_20_MODEL_ID } from '../../constants/muse-image';
import type {
  ImageGenerationRequest,
  ImageGenerationResult,
  ImageModelAdapter,
} from './types';

const GPT_IMAGE_OUTPUT_FORMATS = new Set(['png', 'jpeg', 'webp']);
const GPT_IMAGE_GIF_OUTPUT_FORMATS = new Set([...GPT_IMAGE_OUTPUT_FORMATS, 'gif']);
const GPT_IMAGE_BACKGROUND_VALUES = new Set(['transparent', 'opaque', 'auto']);
const GPT_IMAGE_MODERATION_VALUES = new Set(['low', 'auto']);
const GPT_IMAGE_INPUT_FIDELITY_VALUES = new Set(['high', 'low']);
const GPT_IMAGE_RESPONSE_FORMAT_VALUES = new Set(['url', 'b64_json']);
const IMAGE_DIMENSIONS_TIMEOUT_MS = 15_000;

function isTuziProviderBaseUrl(baseUrl?: string | null): boolean {
  const normalized = (baseUrl || '').trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  try {
    const url = new URL(
      /^[a-z][a-z\d+\-.]*:\/\//i.test(normalized)
        ? normalized
        : `https://${normalized}`
    );
    return url.hostname === 'tu-zi.com' || url.hostname.endsWith('.tu-zi.com');
  } catch {
    return false;
  }
}

function getStringParam(
  params: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  const value = params?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function getNumberParam(
  params: Record<string, unknown> | undefined,
  key: string
): number | undefined {
  const value = params?.[key];
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function getStringFieldOrParam(
  fieldValue: string | undefined,
  params: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  return fieldValue && fieldValue.trim()
    ? fieldValue.trim()
    : getStringParam(params, key);
}

function getNumberFieldOrParam(
  fieldValue: number | undefined,
  params: Record<string, unknown> | undefined,
  key: string
): number | undefined {
  return typeof fieldValue === 'number' && Number.isFinite(fieldValue)
    ? fieldValue
    : typeof params?.[key] === 'string' && String(params[key]).trim()
      ? Number(params[key])
      : getNumberParam(params, key);
}

function setAllowedStringParam(
  body: Record<string, unknown>,
  params: Record<string, unknown> | undefined,
  key: string,
  allowed: Set<string>
): void {
  const value = getStringParam(params, key);
  if (value && allowed.has(value)) {
    body[key] = value;
  }
}

function setAllowedStringValue(
  body: Record<string, unknown>,
  key: string,
  value: string | undefined,
  allowed: Set<string>
): void {
  if (value && allowed.has(value)) {
    body[key] = value;
  }
}

function getGPTImageResponseFormat(
  params: Record<string, unknown> | undefined
): 'url' | 'b64_json' | undefined {
  const value = getStringParam(params, 'response_format');
  return value && GPT_IMAGE_RESPONSE_FORMAT_VALUES.has(value)
    ? (value as 'url' | 'b64_json')
    : undefined;
}

function applyCommonGPTImageOptions(
  body: Record<string, unknown>,
  request: ImageGenerationRequest,
  mode: 'generation' | 'edit' = 'generation'
): void {
  const params = request.params;
  const requestedSize = getStringParam(params, 'size') || request.size;
  const size =
    mode === 'edit'
      ? resolveOfficialGPTImageEditSize(request.model, requestedSize, params)
      : resolveOfficialGPTImageSize(request.model, requestedSize, params);
  const quality = resolveOfficialGPTImageQuality(params, request.model);
  const n = getNumberParam(params, 'n') ?? getNumberParam(params, 'count');
  const outputCompression = getNumberFieldOrParam(
    request.outputCompression,
    params,
    'output_compression'
  );
  const user = getStringParam(params, 'user');
  const outputFormat = getStringFieldOrParam(
    request.outputFormat,
    params,
    'output_format'
  );
  const background = getStringFieldOrParam(
    request.background,
    params,
    'background'
  );
  if (background === 'transparent' && outputFormat === 'jpeg') {
    throw new Error('透明背景需要 PNG 或 WebP 输出');
  }

  if (size) {
    body.size = size;
  }
  if (n !== undefined && n >= 1 && n <= 10) {
    body.n = n;
  }
  if (
    outputCompression !== undefined &&
    (outputFormat === 'jpeg' || outputFormat === 'webp') &&
    Number.isInteger(outputCompression) &&
    outputCompression >= 0 &&
    outputCompression <= 100
  ) {
    body.output_compression = outputCompression;
  }
  if (user) {
    body.user = user;
  }
  if (quality) {
    body.quality = quality;
  }

  setAllowedStringValue(
    body,
    'output_format',
    outputFormat,
    mode === 'edit' && isGPTImage26GifEditRequest(request)
      ? GPT_IMAGE_GIF_OUTPUT_FORMATS
      : GPT_IMAGE_OUTPUT_FORMATS
  );
  setAllowedStringValue(
    body,
    'background',
    background,
    GPT_IMAGE_BACKGROUND_VALUES
  );
  setAllowedStringParam(
    body,
    params,
    'moderation',
    GPT_IMAGE_MODERATION_VALUES
  );
}

export function buildGPTImageGenerationBody(
  request: ImageGenerationRequest
): Record<string, unknown> {
  if (request.model === MUSE_IMAGE_20_MODEL_ID) {
    return { model: request.model, prompt: request.prompt };
  }
  request = normalizeGPTImage26Request(request);
  if (!request.model) {
    throw new Error('GPT Image 请求缺少模型 ID');
  }

  const body: Record<string, unknown> = {
    model: request.model,
    prompt: buildImageRequestPrompt(request),
  };
  const responseFormat = getGPTImageResponseFormat(request.params);
  if (responseFormat) {
    body.response_format = responseFormat;
  }

  applyCommonGPTImageOptions(body, request, 'generation');
  Object.assign(body, getGPTImage26OutputFields(request));

  return body;
}

function appendFormValue(
  formData: FormData,
  key: string,
  value: unknown
): void {
  if (value === undefined || value === null) {
    return;
  }
  formData.append(key, String(value));
}

function getBlobExtension(blob: Blob, source: string): string {
  const sourceExtension = getFileExtension(source, blob.type);
  if (sourceExtension && sourceExtension !== 'bin') {
    return sourceExtension;
  }

  const mimeExtension = getFileExtension('', blob.type || 'image/png');
  return mimeExtension === 'bin' ? 'png' : mimeExtension;
}

export async function imageInputToBlob(
  value: string,
  filenamePrefix: string,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
  modelLabel = 'GPT Image'
): Promise<{ blob: Blob; filename: string }> {
  signal?.throwIfAborted();
  const normalized = normalizeImageDataUrl(value, 'image/png');

  if (normalized.startsWith('data:')) {
    const blob = base64ToBlob(normalized);
    return {
      blob,
      filename: `${filenamePrefix}.${getBlobExtension(blob, normalized)}`,
    };
  }

  if (isVirtualMediaUrl(normalized)) {
    const { unifiedCacheService } = await import('../unified-cache-service');
    const blob = await unifiedCacheService.getCachedBlob(normalized, {
      allowNetwork: false,
    });
    signal?.throwIfAborted();
    if (!blob) {
      throw new Error(`${modelLabel} 编辑图片读取失败: 本地图片缓存已失效`);
    }
    return {
      blob,
      filename: `${filenamePrefix}.${getBlobExtension(blob, normalized)}`,
    };
  }

  const response = await (signal
    ? fetcher(normalized, { signal })
    : fetcher(normalized));
  if (!response.ok) {
    throw new Error(
      `${modelLabel} 编辑图片读取失败: ${response.status} ${response.statusText}`
    );
  }

  const blob = await response.blob();
  return {
    blob,
    filename: `${filenamePrefix}.${getBlobExtension(blob, normalized)}`,
  };
}

export async function buildGPTImageEditFormData(
  request: ImageGenerationRequest,
  fetcher?: typeof fetch,
  signal?: AbortSignal
): Promise<FormData> {
  request = normalizeGPTImage26Request(request);
  if (!request.model) {
    throw new Error('GPT Image 编辑请求缺少模型 ID');
  }

  const referenceImages = request.referenceImages || [];
  const muse = request.model === MUSE_IMAGE_20_MODEL_ID;
  if (muse && referenceImages.length !== 1) {
    throw new Error('Muse Image 2.0 编辑需要一张原图');
  }
  if (referenceImages.length === 0) {
    throw new Error('GPT Image 编辑请求缺少参考图片');
  }

  const params = request.params;
  const inputFidelity = getStringFieldOrParam(
    request.inputFidelity,
    params,
    'input_fidelity'
  );
  const maskImage =
    getStringFieldOrParam(request.maskImage, params, 'maskImage') ||
    getStringParam(params, 'mask_image') || (muse ? getStringParam(params, 'mask') : undefined);
  if (muse) {
    const form = new FormData();
    form.append('model', request.model);
    form.append('prompt', request.prompt);
    const original = await imageInputToBlob(referenceImages[0], 'image', fetcher, signal, 'Muse Image 2.0');
    if (!original.blob.size || !['image/png', 'image/jpeg', 'image/webp'].includes(original.blob.type)) {
      throw new Error('Muse Image 2.0 原图仅支持 PNG、JPEG 或 WebP');
    }
    form.append('image', original.blob, original.filename);
    if (maskImage) {
      const mask = await imageInputToBlob(maskImage, 'mask', fetcher, signal, 'Muse Image 2.0');
      if (!mask.blob.size || mask.blob.type !== 'image/png') throw new Error('Muse Image 2.0 蒙版需要 PNG 图片');
      form.append('mask', mask.blob, mask.filename);
    }
    return form;
  }
  const fields: Record<string, unknown> = {
    model: request.model,
    prompt: buildImageRequestPrompt(request),
  };
  const responseFormat = getGPTImageResponseFormat(params);
  if (responseFormat) {
    fields.response_format = responseFormat;
  }

  setAllowedStringValue(
    fields,
    'input_fidelity',
    inputFidelity,
    GPT_IMAGE_INPUT_FIDELITY_VALUES
  );
  applyCommonGPTImageOptions(fields, request, 'edit');
  Object.assign(fields, getGPTImage26OutputFields(request));

  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    appendFormValue(formData, key, value);
  }

  for (let index = 0; index < referenceImages.length; index += 1) {
    const { blob, filename } = await imageInputToBlob(
      referenceImages[index]!,
      `image-${index + 1}`,
      fetcher
    );
    formData.append('image[]', blob, filename);
  }

  if (maskImage) {
    const { blob, filename } = await imageInputToBlob(
      maskImage,
      'mask',
      fetcher
    );
    formData.append('mask', blob, filename);
  }

  return formData;
}

function isGPTImageEditRequest(
  request: ImageGenerationRequest,
  requestSchema?: string
): boolean {
  if (request.model === MUSE_IMAGE_20_MODEL_ID) {
    return requestSchema === MUSE_IMAGE_EDIT_SCHEMA || !!request.referenceImages?.length ||
      !!request.maskImage || !!request.params?.maskImage || !!request.params?.mask_image || !!request.params?.mask ||
      request.generationMode === 'image_edit' || request.generationMode === 'image_to_image';
  }
  const hasReferenceImages =
    (request.referenceImages && request.referenceImages.length > 0) ||
    request.maskImage;
  if (!hasReferenceImages) {
    return false;
  }
  if (isGPTImage26GifEditRequest(request)) {
    return true;
  }
  if (requestSchema === 'openai.image.gpt-edit-form') {
    return true;
  }
  return (
    request.generationMode === 'image_edit' ||
    request.generationMode === 'image_to_image'
  );
}

function resolveGPTImagePath(
  context: { binding?: { submitPath?: string; requestSchema?: string } | null },
  isEditRequest: boolean
): string {
  const binding = context.binding;

  if (isEditRequest) {
    return (binding?.requestSchema === 'openai.image.gpt-edit-form' ||
      binding?.requestSchema === MUSE_IMAGE_EDIT_SCHEMA) &&
      binding.submitPath
      ? binding.submitPath
      : '/images/edits';
  }

  if (binding?.submitPath && binding.submitPath !== '/images/edits') {
    return binding.submitPath;
  }

  return '/images/generations';
}

function normalizeImageValue(
  value: unknown,
  fallbackFormat?: string
): string | undefined {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }

  const mimeType =
    fallbackFormat === 'svg'
      ? 'image/svg+xml'
      : fallbackFormat ? `image/${fallbackFormat}` : 'image/png';
  const normalized = normalizeImageDataUrl(value, mimeType);
  const encodedImage = normalized.match(/^data:image\/[^;,]+;base64,([\s\S]+)$/i);
  if (encodedImage) {
    // Trust the returned bytes over a stale requested format (especially GIF).
    const actualMime = inferImageMimeTypeFromBase64(encodedImage[1]);
    return actualMime
      ? `data:${actualMime};base64,${encodedImage[1]}`
      : undefined;
  }
  // Provider sandbox links and explanatory text are not downloadable images.
  return /^(?:https?:\/\/|blob:|\/(?!\/)|data:image\/svg\+xml(?:;[^,]*)?,)/i.test(normalized)
    ? normalized
    : undefined;
}

function normalizeImageDimension(value: unknown): number | undefined {
  const dimension =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim())
      ? Number(value)
      : NaN;

  return Number.isSafeInteger(dimension) && dimension > 0
    ? dimension
    : undefined;
}

function readImageDimensions(
  value: unknown
): { width: number; height: number } | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const width = normalizeImageDimension(record.width);
  const height = normalizeImageDimension(record.height);
  if (width && height) {
    return { width, height };
  }

  if (typeof record.size !== 'string') {
    return undefined;
  }

  const match = record.size.trim().match(/^(\d+)\s*[x×]\s*(\d+)$/i);
  if (!match) {
    return undefined;
  }

  const sizeWidth = normalizeImageDimension(match[1]);
  const sizeHeight = normalizeImageDimension(match[2]);
  return sizeWidth && sizeHeight && sizeWidth > 32 && sizeHeight > 32
    ? { width: sizeWidth, height: sizeHeight }
    : undefined;
}

export function parseGPTImageResponse(
  response: unknown,
  fallbackFormat?: string,
  modelLabel = 'GPT Image'
): ImageGenerationResult {
  const data = response as {
    data?: Array<Record<string, unknown>>;
    output_format?: string;
  };
  const formatHint =
    typeof data?.output_format === 'string'
      ? data.output_format
      : fallbackFormat;
  const responseDimensions = readImageDimensions(response);

  if (Array.isArray(data?.data)) {
    const images = data.data.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const url =
        normalizeImageValue(item.b64_json, formatHint || 'png') ||
        normalizeImageValue(item.url, formatHint || 'png');
      return url
        ? [{ url, dimensions: readImageDimensions(item) || responseDimensions }]
        : [];
    });
    const firstImage = images[0];

    if (firstImage) {
      const urls = images.map((item) => item.url);
      const format = getFileExtension(firstImage.url) || formatHint || 'png';
      return {
        url: firstImage.url,
        urls,
        format: format === 'bin' ? formatHint || 'png' : format,
        ...(firstImage.dimensions || {}),
        raw: response,
      };
    }
  }

  throw new Error(`${modelLabel} API 未返回有效的图片数据`);
}

export async function resolveGeneratedImageDimensions(
  result: ImageGenerationResult,
  signal?: AbortSignal
): Promise<ImageGenerationResult> {
  const width = normalizeImageDimension(result.width);
  const height = normalizeImageDimension(result.height);
  if (width && height) {
    return result;
  }

  if (typeof Image === 'undefined' || !result.url || signal?.aborted) {
    return result;
  }

  const dimensions = await new Promise<
    { width: number; height: number } | undefined
  >((resolve) => {
    const image = new Image();
    let settled = false;

    const finish = (value?: { width: number; height: number }) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', handleAbort);
      image.onload = null;
      image.onerror = null;
      if (!value) {
        image.src = '';
      }
      resolve(value);
    };
    const handleAbort = () => finish();
    const timeoutId = globalThis.setTimeout(
      () => finish(),
      IMAGE_DIMENSIONS_TIMEOUT_MS
    );

    image.referrerPolicy = 'no-referrer';
    image.decoding = 'async';
    image.onload = () => {
      const actualWidth = normalizeImageDimension(image.naturalWidth);
      const actualHeight = normalizeImageDimension(image.naturalHeight);
      finish(
        actualWidth && actualHeight
          ? { width: actualWidth, height: actualHeight }
          : undefined
      );
    };
    image.onerror = () => finish();
    signal?.addEventListener('abort', handleAbort, { once: true });
    image.src = result.url;
  });

  return dimensions ? { ...result, ...dimensions } : result;
}

export function formatGPTImageError<T extends Error>(error: T): T {
  if (/sandbox:\/(?:mnt\/)?/i.test(error.message)) {
    error.message = `上游仅返回了无法访问的内部文件链接，未提供可下载的图片。请更换输出格式或联系渠道方。${error.message}`;
  }
  return error;
}

export const gptImageAdapter: ImageModelAdapter = {
  id: 'gpt-image-adapter',
  label: 'GPT Image',
  kind: 'image',
  docsUrl: 'https://platform.openai.com/docs/api-reference/images',
  matchRequestSchemas: [
    'openai.image.gpt-generation-json',
    'openai.image.gpt-edit-form',
    MUSE_IMAGE_GENERATION_SCHEMA,
    MUSE_IMAGE_EDIT_SCHEMA,
  ],
  defaultModel: 'gpt-image-2',
  async generateImage(context, request) {
    const requestModel =
      context.binding?.modelId || request.modelRef?.modelId || request.model;
    const isTuziRequest = isTuziProviderBaseUrl(
      context.provider?.baseUrl || context.baseUrl
    );
    console.debug('[gpt-image-adapter] generateImage called', {
      bindingProtocol: context.binding?.protocol,
      bindingRequestSchema: context.binding?.requestSchema,
      bindingSubmitPath: context.binding?.submitPath,
      generationMode: request.generationMode,
      hasReferenceImages: !!(
        request.referenceImages && request.referenceImages.length > 0
      ),
      referenceImagesCount: request.referenceImages?.length ?? 0,
      hasMaskImage: !!request.maskImage,
    });
    const isEditRequest = isGPTImageEditRequest(
      { ...request, model: requestModel },
      context.binding?.requestSchema
    );
    console.debug('[gpt-image-adapter] isEditRequest:', isEditRequest);
    const buildRequestBody = async (model: string | undefined) => {
      const normalizedRequest = { ...request, model };
      return isEditRequest
        ? await buildGPTImageEditFormData(normalizedRequest, context.fetcher, context.signal)
        : JSON.stringify(buildGPTImageGenerationBody(normalizedRequest));
    };
    let requestBody = await buildRequestBody(requestModel);
    const outputFormat = isEditRequest
      ? (requestBody as FormData).get('output_format')?.toString()
      : (() => {
          const body = JSON.parse(requestBody as string) as Record<
            string,
            unknown
          >;
          return typeof body.output_format === 'string'
            ? body.output_format
            : undefined;
        })();
    const sendRequest = (body: BodyInit) =>
      sendAdapterRequest(context, {
        path: resolveGPTImagePath(context, isEditRequest),
        method: 'POST',
        headers: isEditRequest
          ? undefined
          : { 'Content-Type': 'application/json' },
        body,
      });
    let response = await sendRequest(requestBody);

    if (
      isTuziRequest &&
      (await shouldRetryTuziGPTImageAlias(response, requestModel))
    ) {
      requestBody = await buildRequestBody(
        normalizeTuziGPTImageModelId(requestModel)
      );
      response = await sendRequest(requestBody);
    }

    if (!response.ok) {
      throw formatGPTImageError(await readImageApiError(response, 'GPT Image request failed', { modelId: request.model || 'gpt-image-2' }, readProviderResponseText));
    }

    const result = await readProviderResponseJson<Record<string, any>>(response);
    if (result.error || result.status === 'failed') {
      throw formatGPTImageError(createImageApiError(result, response, '图片生成失败', { modelId: request.model || 'gpt-image-2' }));
    }
    return resolveGeneratedImageDimensions(
      validateGPTImage26Output(
        { ...request, model: requestModel },
        parseGPTImageResponse(result, outputFormat)
      ),
      context.signal
    );
  },
};

export const registerGPTImageAdapter = (): void => {
  registerModelAdapter(gptImageAdapter);
};
