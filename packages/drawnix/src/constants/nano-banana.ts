import type { ParamConfig } from './model-config';

export const NANO_BANANA_3_MODEL_ID = 'gemini-nano-banana-3';
export const NANO_BANANA_3_IMAGE_SIZES = ['1K', '2K', '4K', '8K'] as const;

export function usesNanoBananaImageBinding(modelId: string): boolean {
  return (
    modelId === 'gemini-nano-banana-2.1' || modelId === NANO_BANANA_3_MODEL_ID
  );
}

export function getNanoBanana3ImageSize(
  value: unknown
): (typeof NANO_BANANA_3_IMAGE_SIZES)[number] {
  if (value === undefined) return '1K';
  const size = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const supported = NANO_BANANA_3_IMAGE_SIZES.find((tier) => tier === size);
  if (!supported)
    throw new Error('Nano Banana 3 分辨率必须为 1K、2K、4K 或 8K');
  return supported;
}

export function isNanoBananaUpscale(
  model: unknown,
  params?: Record<string, unknown>
): boolean {
  return (
    model === NANO_BANANA_3_MODEL_ID && params?.bananaOperation === 'UPSCALE'
  );
}

export const BANANA_MEDIA_BYTES = 50 * 1024 * 1024;
export interface BananaAttachment {
  url: string;
  name: string;
  afterImages?: number;
  startOffset?: string;
  endOffset?: string;
  fps?: string;
}

export function readBananaAttachments(value: unknown): BananaAttachment[] {
  if (!value) return [];
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  if (
    !Array.isArray(parsed) ||
    parsed.some(
      (item) =>
        !item ||
        typeof item.url !== 'string' ||
        !item.url ||
        /^(blob|data):/i.test(item.url) ||
        typeof item.name !== 'string'
    )
  ) {
    throw new Error('参考文件记录无效，请重新添加视频或 PDF');
  }
  return parsed;
}

export function hasBananaControls(
  params?: Record<string, unknown>,
  maskImage?: string
): boolean {
  return !!(
    maskImage ||
    params?.bananaOperation ||
    params?.bananaBackground ||
    params?.bananaThinking ||
    params?.bananaSearch ||
    params?.bananaMedia
  );
}

export function assertBananaNativeRoute(
  model: unknown,
  route: { protocol?: string | null; profileId?: string | null } | null | undefined,
  params?: Record<string, unknown>,
  maskImage?: string,
  selectedProfile?: string | null
) {
  if (model !== NANO_BANANA_3_MODEL_ID || !hasBananaControls(params, maskImage)) return;
  if (selectedProfile && selectedProfile !== route?.profileId) {
    throw new Error('原供应商分组不可用，请重新选择 Nano Banana 3 的分组');
  }
  if (route?.protocol !== 'google.generateContent') throw new Error('所选渠道需要 Gemini 原生图片接口');
}

export function getBananaExtraControls(
  provider: 'tuzi' | 'gateway' | 'all'
): ParamConfig[] {
  const gateway = provider !== 'tuzi';
  function selector(
    id: string,
    label: string,
    choices: string[][]
  ): ParamConfig {
    return {
      id,
      label,
      valueType: 'enum',
      modelType: 'image',
      compatibleModels: [NANO_BANANA_3_MODEL_ID],
      options: choices.map(([value, optionLabel]) => ({
        value,
        label: optionLabel,
      })),
    };
  }
  return [
    selector('bananaOperation', '操作', [
      ['', '生成 / 编辑'],
      ['UPSCALE', '放大'],
      ...(gateway ? [['RASTER_LAYERS', '栅格拆层']] : []),
      ...(provider !== 'gateway' ? [['SVG_LAYERING', 'SVG 分层']] : []),
    ]),
    selector('bananaBackground', '背景', [
      ['', '默认'],
      ['AUTO', '自动'],
      ['TRANSPARENT', '透明'],
      ['OPAQUE', '不透明'],
    ]),
    ...(gateway
      ? [
          selector('bananaThinking', '思考级别', [
            ['', '默认'],
            ['MINIMAL', '最小'],
            ['MEDIUM', '中'],
            ['HIGH', '高'],
          ]),
          selector('bananaSearch', '联网搜索', [
            ['', '关闭'],
            ['web', '网页'],
            ['image', '图片'],
            ['web_image', '网页和图片'],
          ]),
        ]
      : []),
    {
      id: 'bananaMedia',
      label: gateway ? '参考视频 / PDF' : '参考视频',
      valueType: 'string',
      control: 'file',
      compatibleModels: [NANO_BANANA_3_MODEL_ID],
      modelType: 'image',
    },
  ];
}
