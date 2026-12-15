import { blobToBase64 } from '@aitu/utils';
import {
  BANANA_MEDIA_BYTES,
  hasBananaControls,
  getNanoBanana3ImageSize,
  readBananaAttachments,
  type BananaAttachment,
} from '../../constants/nano-banana';
import { getBananaProvider } from '../../services/provider-routing/nano-banana-provider';
import { unifiedCacheService } from '../../services/unified-cache-service';
import type { GeminiMessagePart } from './types';

function option(
  value: unknown,
  values: string[],
  label: string
): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !values.includes(value))
    throw new Error(`无效的${label}，可选值为 ${values.join('、')}`);
  return value;
}

function videoMetadata(item: BananaAttachment) {
  const metadata: Record<string, number | string> = {};
  for (const key of ['startOffset', 'endOffset', 'fps'] as const) {
    const input = item[key];
    if (input === undefined || input === '') continue;
    if (
      typeof input !== 'string' ||
      !/^\d+(\.\d{1,9})?$/.test(input) ||
      !Number.isFinite(Number(input)) ||
      (key === 'fps' && Number(input) <= 0)
    ) {
      throw new Error(`${item.name} 的时间或帧率无效`);
    }
    metadata[key] = key === 'fps' ? Number(input) : input + 's';
  }
  if (
    item.endOffset &&
    Number(item.endOffset) <= Number(item.startOffset || 0)
  ) {
    throw new Error(`${item.name} 的结束时间必须晚于开始时间`);
  }
  return metadata;
}

export async function buildBananaRequest(
  baseUrl: string,
  prompt: string,
  images: string[],
  aspectRatio: string | undefined,
  params: Record<string, unknown>,
  maskImage?: string
) {
  const provider = getBananaProvider(baseUrl);
  const operation = option(
    params.bananaOperation,
    ['UPSCALE', 'SVG_LAYERING', 'RASTER_LAYERS'],
    '操作'
  );
  const background = option(
    params.bananaBackground,
    ['AUTO', 'OPAQUE', 'TRANSPARENT'],
    '背景'
  );
  const thinking = option(
    params.bananaThinking,
    ['MINIMAL', 'MEDIUM', 'HIGH'],
    '思考级别'
  );
  const search = option(
    params.bananaSearch,
    ['web', 'image', 'web_image'],
    '搜索范围'
  );
  const attachments = readBananaAttachments(params.bananaMedia);
  if (!provider && hasBananaControls(params, maskImage))
    throw new Error('当前渠道未配置 Nano Banana 3 扩展能力');
  if (
    (thinking || search || operation === 'RASTER_LAYERS') &&
    provider !== 'gateway'
  ) {
    throw new Error('思考、搜索和栅格拆层需要 AI Gateway 渠道');
  }
  if ((maskImage || operation === 'SVG_LAYERING') && provider !== 'tuzi')
    throw new Error('蒙版和 SVG 分层需要 Tuzi 渠道');
  if (images.length + attachments.length + Number(!!maskImage) > 14)
    throw new Error('参考图、蒙版、视频和 PDF 合计最多 14 项');
  if (
    operation === 'UPSCALE' &&
    (images.length !== 1 || maskImage || attachments.length)
  ) {
    throw new Error('放大需要且仅接受一张原图');
  }
  if (maskImage && (images.length !== 1 || attachments.length || operation))
    throw new Error('蒙版编辑需要一张原图配一张蒙版');
  if (operation === 'RASTER_LAYERS' && !images.length)
    throw new Error('栅格拆层需要原图');
  const upscale = operation === 'UPSCALE';
  const imageSize = getNanoBanana3ImageSize(
    params.imageSize ?? params.resolution ?? (upscale ? '2K' : '1K')
  );
  if (upscale && imageSize === '1K')
    throw new Error('放大目标必须为 2K、4K 或 8K');
  if (upscale && aspectRatio)
    throw new Error('放大保持原图比例，请选择自动比例');
  if (operation === 'RASTER_LAYERS' && background === 'TRANSPARENT')
    throw new Error('拆层时请使用默认或不透明背景');
  const content: GeminiMessagePart[] = [];
  const text =
    operation === 'RASTER_LAYERS'
      ? [
          '将原图拆成可叠加的同尺寸图片。先返回补全的背景，再按顺序返回各前景的透明 PNG。',
          prompt,
        ]
          .filter(Boolean)
          .join('\n')
      : prompt;
  if (text) content.push({ type: 'text', text });
  const references: GeminiMessagePart[] = images.map((url) => ({
    type: 'image_url',
    image_url: { url },
    ...(maskImage ? { referenceType: 'BASE_IMAGE' as const } : {}),
    ...(upscale && imageSize === '8K' && provider === 'gateway'
      ? { require2KSource: true }
      : {}),
  }));
  if (maskImage)
    references.push({
      type: 'image_url',
      image_url: { url: maskImage },
      referenceType: 'MASK',
    });

  let bytes = 0;
  let lastPosition = 0;
  for (const [index, item] of attachments.entries()) {
    const position = item.afterImages ?? images.length;
    if (
      !Number.isInteger(position) ||
      position < lastPosition ||
      position > images.length
    )
      throw new Error('参考素材顺序无效，请重新添加');
    lastPosition = position;
    const blob = await unifiedCacheService.getCachedBlob(item.url, {
      allowNetwork: false,
    });
    if (!blob?.size) throw new Error(`找不到参考文件 ${item.name}，请重新添加`);
    const video = blob.type.startsWith('video/');
    if (!video && !(provider === 'gateway' && blob.type === 'application/pdf'))
      throw new Error(`当前渠道不支持文件类型 ${blob.type}`);
    bytes += blob.size;
    if (bytes > BANANA_MEDIA_BYTES)
      throw new Error('视频和 PDF 合计不能超过 50 MB');
    const metadata = videoMetadata(item);
    if (Object.keys(metadata).length && !(provider === 'gateway' && video))
      throw new Error('片段和帧率仅支持 AI Gateway 的视频参考');
    const part: GeminiMessagePart = {
      type: 'inline_data',
      mimeType: blob.type,
      data: await blobToBase64(blob),
      ...(Object.keys(metadata).length ? { videoMetadata: metadata } : {}),
    };
    references.splice(position + index, 0, part);
  }
  content.push(...references);
  const tools = search
    ? [
        {
          googleSearch:
            search === 'web'
              ? {}
              : {
                  searchTypes: {
                    ...(search === 'web_image' ? { webSearch: {} } : {}),
                    imageSearch: {},
                  },
                },
        },
      ]
    : undefined;
  return {
    content,
    tools,
    svg: operation === 'SVG_LAYERING',
    camelCaseInline:
      provider === 'gateway' || hasBananaControls(params, maskImage),
    generationConfig: {
      responseModalities:
        operation === 'SVG_LAYERING' ? ['TEXT', 'IMAGE'] : ['IMAGE'],
      ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}),
      imageConfig: {
        imageSize,
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(background ? { background } : {}),
        ...(upscale || operation === 'SVG_LAYERING' ? { task: operation } : {}),
      },
    },
  };
}
