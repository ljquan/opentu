import type { ParsedGenerationParams } from './ai-input-parser';
import { getPricingRequestUrl } from './model-pricing-service';
import { SEEDREAM_FLASH_MODEL_ID, SEEDREAM_FLASH_REQUEST_SCHEMA } from '../constants/seedream-flash';

export interface GatewayEstimate {
  available: boolean;
  reason?: string;
  model: string;
  request_count: number;
  amount_cny?: number;
  billing_type?: string;
  group?: string;
  assumptions?: string[];
  estimated_at?: number;
}

export interface GatewayEstimateRequest {
  kind: 'image' | 'video';
  request_count: number;
  body: Record<string, unknown>;
  input_image_count: number;
  has_input_video: boolean;
}

/** Credentials go only to the generation provider, never a separate catalog URL. */
export function generationEstimateUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error('invalid-provider');
  return getPricingRequestUrl(`${url.origin}/api/pricing/estimate`);
}

export async function buildGenerationEstimateRequest(
  kind: 'image' | 'video',
  model: string,
  request: ParsedGenerationParams,
  inputImageCount = 0,
  hasInputVideo = false,
  requestSchema?: string
): Promise<GatewayEstimateRequest> {
  const params = request.extraParams || {};
  let body: Record<string, unknown>;
  if (kind === 'image' && /^gpt-image-/.test(model)) {
    if (
      requestSchema &&
      !['tuzi.image.gpt-generation-json', 'tuzi.image.gpt-edit-json'].includes(
        requestSchema
      )
    ) {
      throw new Error('unsupported_request_format');
    }
    // Same builder as submission, including 2.5 prompt-derived aspect ratios.
    const { buildTuziGPTImageRequestBody } = await import(
      '../services/model-adapters/tuzi-gpt-image-adapter'
    );
    body = buildTuziGPTImageRequestBody(
      { model, prompt: request.prompt, size: request.size, params },
      model
    );
  } else if (kind === 'image' && /seedream/i.test(model)) {
    const allowedSchemas = new Set([
      'openai.image.seedream-json',
      SEEDREAM_FLASH_REQUEST_SCHEMA,
    ]);
    if (requestSchema && !allowedSchemas.has(requestSchema)) {
      throw new Error('unsupported_request_format');
    }
    const imageRequest = {
      model,
      prompt: request.prompt,
      size: request.size,
      params,
    };
    if (model === SEEDREAM_FLASH_MODEL_ID) {
      const { buildSeedreamFlashRequestBody } = await import(
        '../services/model-adapters/seedream-flash-adapter'
      );
      body = buildSeedreamFlashRequestBody(imageRequest);
    } else {
      const { buildSeedreamRequestBody } = await import(
        '../services/model-adapters/seedream-adapter'
      );
      body = buildSeedreamRequestBody(imageRequest);
    }
  } else if (kind === 'video') {
    if (requestSchema && requestSchema !== 'tuzi.video.generation-json') {
      throw new Error('unsupported_request_format');
    }
    const { buildTuziVideoRequest } = await import(
      '../services/tuzi-video-request'
    );
    const videoBody = await buildTuziVideoRequest({
      model,
      prompt: request.prompt,
      size: request.size,
      duration: request.duration,
      params,
    });
    if (!videoBody) throw new Error('unsupported_request_format');
    body = videoBody;
  } else {
    // UI size tokens (such as 1x1) are not wire dimensions for Seedream,
    // Gemini or custom adapters. Never quote a guessed generation body.
    throw new Error('unsupported_request_format');
  }
  return {
    kind,
    body,
    request_count: request.count,
    input_image_count: inputImageCount,
    has_input_video: hasInputVideo,
  };
}

export async function fetchGenerationEstimate(
  baseUrl: string,
  apiKey: string,
  request: GatewayEstimateRequest,
  signal: AbortSignal
): Promise<GatewayEstimate | null> {
  const response = await fetch(generationEstimateUrl(baseUrl), {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(request),
  });
  // Old gateways can retain the existing supported fixed-price calculation.
  if (response.status === 404 || response.status === 405) return null;
  if (!response.ok) throw new Error('quote-request-failed');
  const payload = await response.json();
  const quote = payload?.data as GatewayEstimate | undefined;
  if (
    payload?.success !== true ||
    !quote ||
    typeof quote.available !== 'boolean' ||
    quote.model !== request.body.model ||
    quote.request_count !== request.request_count ||
    (quote.available &&
      (typeof quote.amount_cny !== 'number' ||
        !Number.isFinite(quote.amount_cny) ||
        quote.amount_cny < 0)) ||
    (quote.assumptions !== undefined &&
      (!Array.isArray(quote.assumptions) ||
        quote.assumptions.some((value) => typeof value !== 'string')))
  ) {
    throw new Error('invalid-quote');
  }
  return quote;
}

export function gatewayEstimateReason(
  reason: string | undefined,
  zh: boolean
): string {
  const reasons: Record<string, [string, string]> = {
    duration_required: [
      '请先选择明确的视频时长',
      'Select an explicit video duration',
    ],
    reference_usage_required: [
      '参考素材用量尚未确定，暂无法估算总价',
      'Reference usage is not yet known',
    ],
    image_usage_required: [
      '该模型的图片用量规则尚未确认',
      'Image usage rules are not yet available',
    ],
    routing_group_required: [
      '当前令牌的计费分组尚未确定',
      'The token billing group is ambiguous',
    ],
    model_unavailable: [
      '当前令牌无法使用该模型或分组',
      'Model or group is unavailable for this token',
    ],
    invalid_parameters: [
      '请补全或调整生成参数',
      'Complete or adjust generation parameters',
    ],
    missing_billing_parameter: [
      '缺少影响计费的生成参数',
      'A required billing parameter is missing',
    ],
    unsupported_usage: [
      '当前用量规则暂不支持预估',
      'This usage rule cannot yet be estimated',
    ],
    unsupported_request_format: [
      '该模型的生成参数尚未接入报价',
      'This model request format is not yet supported for quotes',
    ],
    quote_failed: ['报价获取失败，可重试', 'Could not load the quote; retry'],
  };
  return (reasons[reason || ''] || [
    '当前参数暂无可用报价',
    'No quote is available for these parameters',
  ])[zh ? 0 : 1];
}

export function gatewayEstimateAssumptions(
  assumptions: string[] | undefined,
  zh: boolean
): string {
  const labels: Record<string, [string, string]> = {
    gpt_image_2_family_estimate: [
      '按 GPT Image 2 家族用量粗估',
      'Approximate GPT Image 2 family usage',
    ],
    auto_size_square_assumed: [
      '自动尺寸按方图估算',
      'Automatic size estimated as square',
    ],
    auto_quality_high_assumed: [
      '自动质量按高质量估算',
      'Automatic quality estimated as high',
    ],
    output_usage_estimated: ['输出用量为估算值', 'Output usage is estimated'],
    no_cache_assumed: ['按未命中缓存估算', 'Assumes no cache hit'],
  };
  return (assumptions || [])
    .filter((value) => labels[value])
    .map((value) => labels[value][zh ? 0 : 1])
    .join('；');
}
