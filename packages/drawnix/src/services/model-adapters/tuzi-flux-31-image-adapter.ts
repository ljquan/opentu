import {
  FLUX_31_MODEL_ID,
  FLUX_31_LEGACY_SIZES,
  FLUX_31_RATIO_SIZES,
  FLUX_31_RESOLUTIONS,
  FLUX_31_OUTPUT_FORMATS,
  FLUX_31_RESPONSE_FORMATS,
  FLUX_31_MAX_REFERENCES,
  FLUX_31_GENERATION_SCHEMA,
  FLUX_31_EDIT_SCHEMA,
} from '../../constants/flux-31-image';
import {
  readFluxImageDimensions,
  resolveFlux31ImageResult,
} from './flux-31-image-result';
import { readProviderResponseJson } from '../provider-routing';
import { sendAdapterRequest } from './context';
import { imageInputToBlob, parseGPTImageResponse } from './gpt-image-adapter';
import type {
  AdapterContext,
  ImageGenerationRequest,
  ImageModelAdapter,
} from './types';

function getSizingFields(
  request: ImageGenerationRequest
): Record<string, string> {
  const size = request.params?.size ?? request.size ?? 'auto';
  if (typeof size !== 'string') throw new Error('FLUX 3.1 图片尺寸无效');
  const legacyRatio = FLUX_31_LEGACY_SIZES.get(size);
  const ratio = legacyRatio ?? size.replace(':', 'x');
  if (!FLUX_31_RATIO_SIZES.includes(ratio))
    throw new Error('FLUX 3.1 图片比例无效');

  const tier = request.params?.resolution ?? 'auto';
  if (
    typeof tier !== 'string' ||
    !FLUX_31_RESOLUTIONS.includes(tier.toLowerCase())
  )
    throw new Error('FLUX 3.1 分辨率仅支持自动、1K、2K 或 4K');
  const resolution = tier.toLowerCase();
  // Old tasks specified exact pixels before resolution tiers were available.
  if (legacyRatio && resolution === 'auto') return { size };

  const fields: Record<string, string> = {};
  if (resolution !== 'auto') fields.resolution = resolution;
  if (ratio !== 'auto') fields.aspect_ratio = ratio.replace('x', ':');
  return fields;
}

function optionalFormat(
  value: unknown,
  options: string[],
  label: string
): string | undefined {
  if (value === undefined || value === 'auto') return undefined;
  if (typeof value !== 'string' || !options.includes(value))
    throw new Error(`FLUX 3.1 ${label}无效`);
  return value;
}

async function readEditImage(
  url: string,
  name: string,
  context: AdapterContext
): Promise<Blob> {
  if (!url.trim()) throw new Error('FLUX 3.1 编辑图片为空');
  const { blob } = await imageInputToBlob(
    url,
    name,
    context.fetcher,
    context.signal,
    'FLUX 3.1'
  );
  const { prepareRasterImageBlob } = await import('@aitu/utils');
  return prepareRasterImageBlob(blob);
}

async function appendMask(
  form: FormData,
  url: string,
  context: AdapterContext
) {
  const mask = await readEditImage(url, 'mask', context);
  if (mask.type !== 'image/png' || mask.size >= 4 * 1024 * 1024)
    throw new Error('FLUX 3.1 蒙版需要小于 4 MB 的 PNG 图片');
  const [width, height] = await readFluxImageDimensions(
    form.get('image') as File
  );
  const [maskWidth, maskHeight] = await readFluxImageDimensions(mask);
  if (!width || !height || width !== maskWidth || height !== maskHeight)
    throw new Error('FLUX 3.1 蒙版尺寸必须与第一张参考图一致');
  form.append('mask', mask, 'mask.png');
}

export const tuziFlux31ImageAdapter: ImageModelAdapter = {
  id: 'tuzi-flux-3.1-image-adapter',
  label: 'Tuzi FLUX 3.1 Image',
  kind: 'image',
  matchModels: [FLUX_31_MODEL_ID],
  supportedModels: [FLUX_31_MODEL_ID],
  matchRequestSchemas: [FLUX_31_GENERATION_SCHEMA, FLUX_31_EDIT_SCHEMA],
  async generateImage(context, request) {
    const refs = request.referenceImages || [];
    const mask =
      request.maskImage ??
      request.params?.maskImage ??
      request.params?.mask_image ??
      request.params?.mask;
    if (
      mask !== undefined &&
      (typeof mask !== 'string' || !mask.trim() || !refs.length)
    )
      throw new Error('FLUX 3.1 蒙版编辑需要原图和 PNG 蒙版');
    if (refs.length + (mask ? 1 : 0) > FLUX_31_MAX_REFERENCES)
      throw new Error('FLUX 3.1 参考图和蒙版合计最多 10 张');
    if (
      !refs.length &&
      (request.generationMode === 'image_edit' ||
        request.generationMode === 'image_to_image')
    ) {
      throw new Error('FLUX 3.1 图片编辑需要参考图');
    }
    const count = request.params?.n ?? request.params?.count ?? 1;
    if (
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 10
    ) {
      throw new Error('FLUX 3.1 单次请求的图片数量必须是 1 到 10 的整数');
    }
    const outputFormat = optionalFormat(
      request.outputFormat ?? request.params?.output_format,
      FLUX_31_OUTPUT_FORMATS,
      '图片格式'
    );
    const responseFormat = optionalFormat(
      request.params?.response_format,
      FLUX_31_RESPONSE_FORMATS,
      '接口返回方式'
    );
    const tolerance = request.params?.safety_tolerance;
    const fields: Record<string, string | number> = {
      model: FLUX_31_MODEL_ID,
      prompt: request.prompt,
      n: count,
      ...getSizingFields(request),
      ...(outputFormat ? { output_format: outputFormat } : {}),
      ...(responseFormat ? { response_format: responseFormat } : {}),
    };
    if (tolerance !== undefined && tolerance !== 'auto') {
      if (
        (typeof tolerance !== 'number' && typeof tolerance !== 'string') ||
        !/^[0-4]$/.test(String(tolerance))
      )
        throw new Error('FLUX 3.1 审核容忍度需要 0 到 4 的整数');
      fields.safety_tolerance = Number(tolerance);
    }
    let body: FormData | string;
    if (refs.length) {
      const form = new FormData();
      for (const [name, value] of Object.entries(fields))
        form.append(name, String(value));
      for (const [index, url] of refs.entries()) {
        const name = `reference-${index + 1}`;
        const blob = await readEditImage(url, name, context);
        form.append(
          'image',
          blob,
          `${name}.${blob.type.slice('image/'.length)}`
        );
      }
      if (typeof mask === 'string') await appendMask(form, mask, context);
      body = form;
    } else {
      body = JSON.stringify(fields);
    }
    context.signal?.throwIfAborted();
    const response = await sendAdapterRequest(context, {
      method: 'POST',
      path: refs.length ? '/images/edits' : '/images/generations',
      baseUrlStrategy: 'ensure-v1',
      body,
      headers: refs.length ? undefined : { 'Content-Type': 'application/json' },
    });
    const data = await readProviderResponseJson<{
      error?: string | { message?: string };
      message?: string;
      success?: boolean;
    } | null>(response).catch(() => {
      context.signal?.throwIfAborted();
      throw Object.assign(
        new Error(`FLUX 3.1 接口未返回有效 JSON（HTTP ${response.status}）`),
        { httpStatus: response.status }
      );
    });
    if (!response.ok || data?.error || data?.success === false) {
      const reason =
        typeof data?.error === 'string' ? data.error : data?.error?.message;
      throw Object.assign(
        new Error(
          reason ||
            data?.message ||
            `FLUX 3.1 请求失败（HTTP ${response.status}）`
        ),
        { httpStatus: response.status }
      );
    }
    return resolveFlux31ImageResult(
      parseGPTImageResponse(data, outputFormat, 'FLUX 3.1'),
      outputFormat,
      context
    );
  },
};
