export const SEEDANCE_25_MODEL_ID = 'doubao-seedance-2-5-260628';
export const SEEDANCE_26_MODEL_ID = 'doubao-seedance-2-6-261215';
export const SEEDANCE_26_FLASH_MODEL_ID = 'doubao-seedance-2-6-flash-261215';
export const SEEDANCE_26_MODEL_IDS = [SEEDANCE_26_MODEL_ID, SEEDANCE_26_FLASH_MODEL_ID];

const SEEDANCE_20_MODEL_PREFIX = 'doubao-seedance-2-0-';

export const SEEDANCE_20_RATIOS = [
  '16:9',
  '4:3',
  '1:1',
  '3:4',
  '9:16',
  '21:9',
  'adaptive',
] as const;

export const SEEDANCE_25_RATIOS = [
  '16:9',
  '4:3',
  '1:1',
  '3:4',
  '9:16',
  '21:9',
  'adaptive',
] as const;

export const SEEDANCE_2_RESOLUTIONS = ['480p', '720p', '1080p'] as const;

export interface Seedance2Capabilities {
  minDuration: number;
  maxDuration: number;
  defaultDuration: number;
  ratios: readonly string[];
  maxReferenceImages: number;
  maxReferenceVideos: number;
  maxReferenceAudios: number;
  supportsAdvancedControls: boolean;
}

const SEEDANCE_20_CAPABILITIES: Seedance2Capabilities = {
  minDuration: 4,
  maxDuration: 12,
  defaultDuration: 5,
  ratios: SEEDANCE_20_RATIOS,
  maxReferenceImages: 9,
  maxReferenceVideos: 3,
  maxReferenceAudios: 3,
  supportsAdvancedControls: true,
};

const SEEDANCE_25_CAPABILITIES: Seedance2Capabilities = {
  minDuration: 4,
  maxDuration: 30,
  defaultDuration: 4,
  ratios: SEEDANCE_25_RATIOS,
  maxReferenceImages: 30,
  maxReferenceVideos: 10,
  maxReferenceAudios: 10,
  supportsAdvancedControls: false,
};

export const SEEDANCE_26_CAPABILITIES: Seedance2Capabilities = {
  minDuration: 4,
  maxDuration: 30,
  defaultDuration: 8,
  ratios: ['16:9', '9:16', '1:1'],
  maxReferenceImages: 1,
  maxReferenceVideos: 0,
  maxReferenceAudios: 0,
  supportsAdvancedControls: false,
};

export const SEEDANCE_26_DURATION_OPTIONS = Array.from(
  { length: SEEDANCE_26_CAPABILITIES.maxDuration - SEEDANCE_26_CAPABILITIES.minDuration + 1 },
  (_, index) => {
    const value = String(index + SEEDANCE_26_CAPABILITIES.minDuration);
    return { label: `${value}秒`, value };
  }
);

export function isSeedance26ModelId(modelId?: string | null): boolean {
  return SEEDANCE_26_MODEL_IDS.includes(modelId?.toLowerCase() || '');
}

export function getSeedanceResolutions(model?: string): readonly string[] {
  return model?.toLowerCase() === SEEDANCE_26_MODEL_ID
    ? ['720p', '1080p']
    : SEEDANCE_2_RESOLUTIONS;
}

export function seedance26Controls(request: {
  model: string;
  duration?: unknown;
  size?: unknown;
  referenceImages?: string[];
  params?: Record<string, unknown>;
}) {
  const { model, params, referenceImages } = request;
  const label = getSeedance2Label(model);
  const { minDuration, maxDuration, defaultDuration, ratios, maxReferenceImages } = SEEDANCE_26_CAPABILITIES;
  const durations = [request.duration, params?.duration, params?.seconds].filter(value => value !== undefined);
  const duration = durations.length ? Number(durations[0]) : defaultDuration;
  if (durations.some(value => (typeof value !== 'string' && typeof value !== 'number') || String(value) !== String(duration)) ||
      !Number.isInteger(duration) || duration < minDuration || duration > maxDuration) {
    throw new Error(`${label} 视频时长必须为 ${minDuration}-${maxDuration} 秒整数`);
  }
  const sizes = [request.size, params?.resolution, params?.size].filter(value => value !== undefined);
  const resolution = sizes.length && typeof sizes[0] === 'string' ? sizes[0].trim().toLowerCase() : '720p';
  if (!getSeedanceResolutions(model).includes(resolution) ||
      sizes.some(value => typeof value !== 'string' || value.trim().toLowerCase() !== resolution)) {
    throw new Error(`${label} 不支持的分辨率或分辨率冲突`);
  }
  const requestedRatios = [params?.ratio, params?.aspect_ratio].filter(value => value !== undefined);
  const ratio = requestedRatios[0] ?? '16:9';
  if (typeof ratio !== 'string' || !ratios.includes(ratio) || requestedRatios.some(value => value !== ratio)) {
    throw new Error(`${label} 不支持的宽高比或宽高比冲突`);
  }
  if (referenceImages !== undefined && (!Array.isArray(referenceImages) || referenceImages.length > maxReferenceImages ||
      referenceImages.some(image => typeof image !== 'string' || !image.trim()))) {
    throw new Error(`${label} 参考图片最多支持 ${maxReferenceImages} 张，地址不能为空`);
  }
  const unsupported = [
    'seed', 'camera_fixed', 'output_format', 'draft', 'draft_task_id', 'content', 'video_media',
    'input_video', 'input_videos', 'reference_video', 'reference_videos',
    'input_audio', 'input_audios', 'reference_audio', 'reference_audios', 'reference_images',
    'audio', 'mute', 'muting', 'last_frame', 'return_last_frame',
  ].find(key => params?.[key] != null && params[key] !== '');
  if (unsupported) throw new Error(`${label} 不支持参数 ${unsupported}`);
  for (const key of ['watermark', 'generate_audio']) {
    const value = params?.[key];
    if (value !== undefined && typeof value !== 'boolean' &&
        !(typeof value === 'string' && /^(true|false)$/i.test(value))) {
      throw new Error(`${label} ${key} 必须为布尔值`);
    }
  }
  const generateAudio = params?.generate_audio;
  if (generateAudio === false || (typeof generateAudio === 'string' && generateAudio.toLowerCase() === 'false')) {
    throw new Error(`${label} 必须开启生成音频，上游不支持静音`);
  }
  return { duration, resolution, ratio };
}

export function usesSeedanceContentProxy(modelId?: string | null): boolean {
  return isSeedance25ModelId(modelId) || isSeedance26ModelId(modelId);
}

export function isSeedance20ModelId(modelId?: string | null): boolean {
  return modelId?.toLowerCase().startsWith(SEEDANCE_20_MODEL_PREFIX) ?? false;
}

export function isSeedance25ModelId(modelId?: string | null): boolean {
  return modelId?.toLowerCase() === SEEDANCE_25_MODEL_ID;
}

export function isSeedance2ModelId(modelId?: string | null): boolean {
  return getSeedance2Capabilities(modelId) !== null;
}

/** Normalize UI and legacy aspect-ratio spellings to the provider contract. */
export function normalizeSeedanceRatio(value?: string): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'auto') return 'adaptive';

  const dimensions = normalized.match(/^(\d+)\s*[x:]\s*(\d+)$/);
  if (!dimensions) return normalized;

  const width = Number(dimensions[1]);
  const height = Number(dimensions[2]);
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return normalized;
  }

  const gcd = (left: number, right: number): number =>
    right === 0 ? left : gcd(right, left % right);
  const divisor = gcd(width, height);
  const reducedWidth = width / divisor;
  const reducedHeight = height / divisor;

  for (const ratio of SEEDANCE_20_RATIOS) {
    if (ratio === 'adaptive') continue;
    const [ratioWidth, ratioHeight] = ratio.split(':').map(Number);
    const ratioDivisor = gcd(ratioWidth, ratioHeight);
    if (
      reducedWidth === ratioWidth / ratioDivisor &&
      reducedHeight === ratioHeight / ratioDivisor
    ) {
      return ratio;
    }
  }

  if (width >= 100 || height >= 100) {
    const numericRatio = width / height;
    return SEEDANCE_20_RATIOS.filter((ratio) => ratio !== 'adaptive').reduce(
      (closest, ratio) => {
      const [ratioWidth, ratioHeight] = ratio.split(':').map(Number);
      const [closestWidth, closestHeight] = closest.split(':').map(Number);
      return Math.abs(numericRatio - ratioWidth / ratioHeight) <
        Math.abs(numericRatio - closestWidth / closestHeight)
        ? ratio
        : closest;
      },
      '16:9'
    );
  }

  return `${dimensions[1]}:${dimensions[2]}`;
}

export function getSeedance2Capabilities(
  modelId?: string | null
): Seedance2Capabilities | null {
  if (isSeedance26ModelId(modelId)) return SEEDANCE_26_CAPABILITIES;
  if (isSeedance25ModelId(modelId)) return SEEDANCE_25_CAPABILITIES;
  if (isSeedance20ModelId(modelId)) return SEEDANCE_20_CAPABILITIES;
  return null;
}

export function getSeedance2Label(modelId?: string | null): string {
  if (modelId?.toLowerCase() === SEEDANCE_26_FLASH_MODEL_ID) return 'Seedance 2.6 Flash';
  if (isSeedance26ModelId(modelId)) return 'Seedance 2.6';
  return isSeedance25ModelId(modelId) ? 'Seedance 2.5' : 'Seedance 2.0';
}
