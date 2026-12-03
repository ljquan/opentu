import {
  WAN_IMAGE_MODEL_IDS,
  WAN_IMAGE_REQUEST_SCHEMA,
  isWanImageModel,
} from '../../constants/wan-image';
import { isVirtualMediaUrl } from '../../utils/virtual-media-url';
import { readProviderResponseJson } from '../provider-routing';
import { sendAdapterRequest } from './context';
import {
  parseGPTImageResponse,
  resolveGeneratedImageDimensions,
} from './gpt-image-adapter';
import { registerModelAdapter } from './registry';
import type {
  AdapterContext,
  ImageGenerationRequest,
  ImageModelAdapter,
} from './types';

function booleanParam(value: unknown, name: string): boolean {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error(`Wan ${name} 必须为布尔值`);
}
function integerParam(
  value: unknown,
  min: number,
  max: number,
  name: string
): number {
  const number =
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (
    typeof number !== 'number' ||
    !Number.isInteger(number) ||
    number < min ||
    number > max
  )
    throw new Error(`Wan ${name} 必须为 ${min}–${max} 的整数`);
  return number;
}
function jsonParam(value: unknown, name: string): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(`Wan ${name} 必须为有效 JSON`);
  }
}

export function buildWanImageRequestBody(
  request: ImageGenerationRequest
): Record<string, unknown> {
  if (!isWanImageModel(request.model)) throw new Error('Wan 图片模型 ID 无效');
  if (
    typeof request.prompt !== 'string' ||
    !request.prompt.trim() ||
    [...request.prompt].length > 5000
  )
    throw new Error('Wan 提示词不能为空且不能超过 5000 字符');
  if (request.maskImage)
    throw new Error('Wan 不支持蒙版上传，请使用参考图和编辑区域');
  if (
    request.background === 'transparent' ||
    request.params?.background === 'transparent'
  )
    throw new Error('Wan 不支持透明背景输出');
  const refs = request.referenceImages || [];
  if (
    !Array.isArray(refs) ||
    refs.length > 9 ||
    refs.some((image) => typeof image !== 'string' || !image.trim())
  )
    throw new Error('Wan 最多支持 9 张非空参考图');
  const params = request.params || {};
  const sequential = booleanParam(
    params.enable_sequential ?? false,
    '组图模式'
  );
  const selectedSize =
    params.size ??
    (request.size && request.size !== 'auto' ? request.size : '2K');
  const rawSize = selectedSize === 'custom' ? params.custom_size : selectedSize;
  const size =
    typeof rawSize === 'string' && /^[124]k$/i.test(rawSize.trim())
      ? rawSize.trim().toUpperCase()
      : rawSize;
  const responseFormat = params.response_format ?? 'url';
  if (responseFormat !== 'url' && responseFormat !== 'b64_json')
    throw new Error('Wan 返回格式必须为 url 或 b64_json');
  const maxPixels =
    request.model === 'wan2.7-image-pro' && !refs.length && !sequential
      ? 4096 ** 2
      : 2048 ** 2;
  let normalizedSize = size;
  if (typeof size !== 'string' || !size.trim())
    throw new Error('请输入 Wan 输出尺寸，例如 2048x1024');
  if (!['1K', '2K', '4K'].includes(size)) {
    const match = /^(\d+)[x*×](\d+)$/.exec(size.trim());
    const width = Number(match?.[1]),
      height = Number(match?.[2]);
    if (
      !match ||
      width * height < 768 ** 2 ||
      width * height > maxPixels ||
      width / height < 1 / 8 ||
      width / height > 8
    )
      throw new Error('Wan 自定义尺寸超出像素范围或宽高比范围（1:8–8:1）');
    normalizedSize = `${width}*${height}`;
  } else if (size === '4K' && maxPixels !== 4096 ** 2) {
    throw new Error('Wan 4K 仅适用于 Pro 无参考图且关闭组图的文生图');
  }
  const parameters: Record<string, unknown> = {
    size: normalizedSize,
    n: integerParam(params.n ?? 1, 1, sequential ? 12 : 4, '输出张数'),
    enable_sequential: sequential,
    watermark: booleanParam(params.watermark ?? false, '水印'),
  };
  if (!refs.length && !sequential)
    parameters.thinking_mode = booleanParam(
      params.thinking_mode ?? true,
      '思考模式'
    );
  if (params.seed !== undefined && params.seed !== '')
    parameters.seed = integerParam(params.seed, 0, 2147483647, '随机种子');
  if (params.bbox_list !== undefined && params.bbox_list !== '') {
    const boxes = jsonParam(params.bbox_list, '编辑区域');
    if (
      !refs.length ||
      !Array.isArray(boxes) ||
      boxes.length !== refs.length ||
      boxes.some(
        (boxesForImage) =>
          !Array.isArray(boxesForImage) ||
          boxesForImage.length > 2 ||
          boxesForImage.some(
            (box) =>
              !Array.isArray(box) ||
              box.length !== 4 ||
              box.some((value) => !Number.isInteger(value) || value < 0) ||
              box[2] <= box[0] ||
              box[3] <= box[1]
          )
      )
    )
      throw new Error(
        'Wan 编辑区域必须与参考图数量一致，每图最多两个有效像素框'
      );
    parameters.bbox_list = boxes;
  }
  if (params.color_palette !== undefined && params.color_palette !== '') {
    const palette = jsonParam(params.color_palette, '颜色主题');
    if (sequential) throw new Error('Wan 组图模式不支持颜色主题');
    if (
      !Array.isArray(palette) ||
      palette.length < 3 ||
      palette.length > 10 ||
      palette.some(
        (color) =>
          !color ||
          typeof color.hex !== 'string' ||
          !/^#[\da-f]{6}$/i.test(color.hex) ||
          typeof color.ratio !== 'string' ||
          !/^\d{1,3}\.\d{2}%$/.test(color.ratio)
      )
    )
      throw new Error('Wan 颜色主题需要 3–10 个有效 HEX 颜色及两位小数百分比');
    if (
      palette.reduce(
        (sum, color) => sum + Math.round(parseFloat(color.ratio) * 100),
        0
      ) !== 10000
    )
      throw new Error('Wan 颜色主题占比总和必须为 100.00%');
    parameters.color_palette = palette;
  }
  return refs.length
    ? {
        model: request.model,
        response_format: responseFormat,
        input: {
          messages: [
            {
              role: 'user',
              content: [
                ...refs.map((image) => ({ image })),
                { text: request.prompt },
              ],
            },
          ],
        },
        parameters,
      }
    : {
        model: request.model,
        prompt: request.prompt,
        response_format: responseFormat,
        parameters,
      };
}

async function prepareReference(
  source: string,
  context: AdapterContext
): Promise<string> {
  if (/^https?:\/\//i.test(source) && !isVirtualMediaUrl(source)) return source;
  let result = source;
  if (!source.startsWith('data:')) {
    let blob: Blob | null;
    if (isVirtualMediaUrl(source)) {
      const { unifiedCacheService } = await import('../unified-cache-service');
      blob = await unifiedCacheService.getCachedBlob(source);
    } else if (source.startsWith('blob:') || /^\/(?!\/)/.test(source)) {
      const response = await (context.fetcher || fetch)(source, {
        signal: context.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (!response.ok) throw new Error('Wan 参考图读取失败');
      blob = await response.blob();
    } else throw new Error('Wan 参考图必须为图片 URL 或 data URI');
    if (!blob?.size || blob.size > 20 * 1024 * 1024)
      throw new Error('Wan 参考图为空或超过 20 MB');
    const { blobToDataUrl } = await import('@aitu/utils');
    result = await blobToDataUrl(blob);
  }
  const match =
    /^data:image\/(?:jpeg|jpg|png|bmp|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(
      result
    );
  if (!match)
    throw new Error('Wan 参考图格式不支持，请使用 JPEG、PNG、BMP 或 WebP');
  if ((match[1].length * 3) / 4 > 20 * 1024 * 1024 + 2)
    throw new Error('Wan 单张参考图不能超过 20 MB');
  return result;
}

export const wanImageAdapter: ImageModelAdapter = {
  id: 'wan-27-image-adapter',
  label: 'Wan 2.7 Image',
  kind: 'image',
  matchRequestSchemas: [WAN_IMAGE_REQUEST_SCHEMA],
  matchModels: WAN_IMAGE_MODEL_IDS,
  supportedModels: WAN_IMAGE_MODEL_IDS,
  async generateImage(context, request) {
    buildWanImageRequestBody(request);
    const references: string[] = [];
    for (const image of request.referenceImages || [])
      references.push(await prepareReference(image, context));
    const body = buildWanImageRequestBody({
      ...request,
      referenceImages: references,
    });
    const response = await sendAdapterRequest(context, {
      path: '/images/generations',
      baseUrlStrategy: 'ensure-v1',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      allowImageSubmissionOutcomeRecovery: false,
    });
    const data = await readProviderResponseJson<Record<string, any>>(
      response
    ).catch(() => {
      throw new Error(
        `Wan 响应不是有效 JSON（HTTP ${response.status}），请核对使用记录后再重试`
      );
    });
    const code = data?.code;
    const hasErrorCode =
      code === false ||
      (typeof code === 'number' && code !== 0 && code !== 200) ||
      (typeof code === 'string' &&
        code !== '' &&
        code !== '0' &&
        code !== '200');
    if (
      !response.ok ||
      data?.success === false ||
      data?.error ||
      hasErrorCode
    ) {
      throw Object.assign(
        new Error(
          data?.error?.message ||
            data?.message ||
            (typeof data?.error === 'string'
              ? data.error
              : `Wan 请求失败（HTTP ${response.status}）`)
        ),
        { httpStatus: response.status }
      );
    }
    if (
      !Array.isArray(data?.data) ||
      !data.data.length ||
      data.data.some(
        (item: any) =>
          !item ||
          (typeof item.url !== 'string' && typeof item.b64_json !== 'string')
      )
    )
      throw new Error('Wan 未返回有效图片，请核对使用记录后再重试');
    const { inferImageMimeTypeFromBase64 } = await import('@aitu/utils');
    const normalized = {
      ...data,
      data: data.data.map((item: Record<string, unknown>) => {
        if (typeof item.b64_json === 'string' && item.b64_json.trim()) {
          const raw = item.b64_json
            .replace(/^data:image\/[^;,]+;base64,/i, '')
            .replace(/\s/g, '');
          const mime = inferImageMimeTypeFromBase64(raw);
          if (!mime || !/^[a-z0-9+/]+={0,2}$/i.test(raw))
            throw new Error(
              'Wan 返回结果包含无效图片数据，请核对使用记录后再重试'
            );
          return { ...item, b64_json: `data:${mime};base64,${raw}` };
        }
        if (typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url))
          throw new Error('Wan 返回结果包含无效图片链接');
        return item;
      }),
    };
    // Validate every item: a valid first image must not hide invalid later results.
    for (const item of normalized.data) {
      try {
        parseGPTImageResponse({
          data: [item],
          output_format: data.output_format,
        });
      } catch {
        throw new Error('Wan 返回结果包含无效图片数据，请核对使用记录后再重试');
      }
    }
    const result = await resolveGeneratedImageDimensions(
      parseGPTImageResponse(normalized),
      context.signal
    );
    return { ...result, raw: data };
  },
};
export function registerWanImageAdapter(): void {
  registerModelAdapter(wanImageAdapter);
}
