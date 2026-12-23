import { MUSE_VIDEO_MODEL, MUSE_VIDEO_CONFIG, MUSE_VIDEO_SIZES, MUSE_TRANSIENT_PARAMS, isMuseVideoModel } from './muse-video';
import { HAPPYWAN_VIDEO_MODEL_CONFIGS, isHappyWanModel, HAPPYWAN_UNSUPPORTED_PARAMS, HAPPYWAN_MEDIA_PARAMS } from './happywan-video-models';
import type { VideoModelConfig } from '../types/video.types';
import { getViduVideoContract, VIDU_VIDEO_CONTRACTS, VIDU_VIDEO_MODEL_CONFIGS } from './vidu-video-models';

// Exact contracts from Tuzi's public /api/pricing catalog (2026-11-14).
// Keep future versions out of these contracts until their parameters are known.
export const HAPPYHORSE_11_MODEL_IDS = [
  'happyhorse-1.1-t2v',
  'happyhorse-1.1-i2v',
  'happyhorse-1.1-r2v',
];

export const KLING_45_MODEL = 'kling-4.5-preview';
export const KLING_45_RATIOS = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'];

export const TUZI_VIDEO_MODEL_SHORT_CODES: Readonly<Record<string, string>> = {
  [MUSE_VIDEO_MODEL]: 'muse2',
  'gemini-omni-1.2-flash': 'omni12',
  'wan3.0-video': 'wan30',
  happywan: 'hwan',
  'happywan-prime': 'hwanp',
  [KLING_45_MODEL]: 'k45',
  'kling-4.0': 'k40',
  'happyhorse-1.1-t2v': 'h11t',
  'happyhorse-1.1-i2v': 'h11i',
  'happyhorse-1.1-r2v': 'h11r',
  ...Object.fromEntries(Object.entries(VIDU_VIDEO_CONTRACTS).map(([id, contract]) => [id, contract.shortCode])),
};

const durations = (min: number, max: number) =>
  Array.from({ length: max - min + 1 }, (_, index) => {
    const value = String(min + index);
    return { label: `${value}秒`, value };
  });

const resolutions = (values: string[]) =>
  values.map((value) => ({
    label: value,
    value,
    aspectRatio: 'resolution',
  }));

export const TUZI_VIDEO_MODEL_CONFIGS: Record<string, VideoModelConfig> = {
  [MUSE_VIDEO_MODEL]: MUSE_VIDEO_CONFIG,
  ...VIDU_VIDEO_MODEL_CONFIGS,
  ...HAPPYWAN_VIDEO_MODEL_CONFIGS,
  'gemini-omni-1.2-flash': {
    id: 'gemini-omni-1.2-flash',
    label: 'Gemini Omni 1.2 Flash',
    provider: 'veo',
    description: '3–15 秒音视频生成，支持横屏和竖屏',
    durationOptions: durations(3, 15),
    defaultDuration: '10',
    sizeOptions: resolutions(['360p', '720p', '1080p', '4k']),
    defaultSize: '720p',
    imageUpload: { maxCount: 10, mode: 'reference', labels: ['参考图'] },
  },
  'wan3.0-video': {
    id: 'wan3.0-video',
    label: 'Wan 3.0 Video',
    provider: 'wan',
    description: '2–30 秒，480P / 720P / 1080P，支持首尾帧',
    durationOptions: durations(2, 30),
    defaultDuration: '5',
    sizeOptions: resolutions(['1080P', '720P', '480P']),
    defaultSize: '1080P',
    imageUpload: { maxCount: 2, mode: 'frames', labels: ['首帧', '尾帧'] },
  },
  [KLING_45_MODEL]: {
    id: KLING_45_MODEL,
    label: 'Kling 4.5 Preview',
    provider: 'kling',
    description: '4–45 秒，支持公网首尾帧、480p 样片与 1080p 正片',
    durationOptions: durations(4, 45),
    defaultDuration: '5',
    sizeOptions: resolutions(['1080p', '480p']).map(option => ({
      ...option, label: option.value === '480p' ? '480p 样片' : '1080p 正片',
    })),
    defaultSize: '1080p',
    imageUpload: { maxCount: 2, mode: 'frames', labels: ['首帧', '尾帧'] },
  },
  'kling-4.0': {
    id: 'kling-4.0',
    label: 'Kling 4.0',
    provider: 'kling',
    description: '3–30 秒，720p / 1080p，使用统一视频任务接口',
    durationOptions: durations(3, 30),
    defaultDuration: '10',
    sizeOptions: resolutions(['1080p', '720p']).map((option) => ({
      ...option,
      label: option.label.toUpperCase(),
    })),
    defaultSize: '1080p',
    imageUpload: {
      maxCount: 10,
      mode: 'reference',
      labels: Array.from({ length: 10 }, (_, i) => `参考图${i + 1}`),
    },
  },
  ...Object.fromEntries(
    HAPPYHORSE_11_MODEL_IDS.map((id): [string, VideoModelConfig] => {
      const isI2V = id.endsWith('-i2v');
      const count = id.endsWith('-t2v') ? 0 : isI2V ? 1 : 9;
      return [
        id,
        {
          id,
          label: `HappyHorse 1.1 ${id.slice(-3).toUpperCase()}`,
          provider: 'happyhorse',
          description: isI2V
            ? '首帧图生视频，比例跟随首帧'
            : count
            ? '1–9 张参考图生视频'
            : '文生视频',
          durationOptions: durations(3, 15),
          defaultDuration: '5',
          sizeOptions: resolutions(['1080P', '720P', '480P']),
          defaultSize: '1080P',
          imageUpload: {
            maxCount: count,
            mode: 'reference',
            required: count > 0,
            labels: isI2V
              ? ['首帧']
              : Array.from({ length: count }, (_, i) => `参考图${i + 1}`),
          },
        },
      ];
    })
  ),
};

export function getTuziVideoModelConfig(
  modelId: string
): VideoModelConfig | undefined {
  const id = modelId.toLowerCase();
  return Object.prototype.hasOwnProperty.call(TUZI_VIDEO_MODEL_CONFIGS, id)
    ? TUZI_VIDEO_MODEL_CONFIGS[id]
    : undefined;
}

export const KLING_4_RATIO_OPTIONS = [
  'adaptive',
  '16:9',
  '9:16',
  '1:1',
  '21:9',
];

// Exact sizes previously saved by the combined resolution/aspect selector.
const LEGACY_KLING_4_SIZES = Object.fromEntries(
  [1080, 720].flatMap((height) => [
    [`${(height * 16) / 9}x${height}`, { size: `${height}p`, ratio: '16:9' }],
    [`${height}x${(height * 16) / 9}`, { size: `${height}p`, ratio: '9:16' }],
    [`${height}x${height}`, { size: `${height}p`, ratio: '1:1' }],
    [`${(height * 21) / 9}x${height}`, { size: `${height}p`, ratio: '21:9' }],
  ])
) as Record<string, { size: string; ratio: string }>;

export function normalizeKling4VideoParams<T extends Record<string, unknown>>(
  modelId: string,
  params: T
): T {
  if (modelId.toLowerCase() !== 'kling-4.0' || typeof params.size !== 'string')
    return params;
  const legacy = Object.prototype.hasOwnProperty.call(
    LEGACY_KLING_4_SIZES,
    params.size
  )
    ? LEGACY_KLING_4_SIZES[params.size]
    : undefined;
  return legacy
    ? { ...params, size: legacy.size, ratio: params.ratio || legacy.ratio }
    : params;
}

export const OMNI_VIDEO_SIZES: Readonly<Record<string, readonly [string, string]>> = {
  '360p': ['640x360', '360x640'],
  '720p': ['1280x720', '720x1280'],
  '1080p': ['1920x1080', '1080x1920'],
  '4k': ['3840x2160', '2160x3840'],
};

/** Preserve legacy pixel sizes while presenting resolution and ratio separately. */
export function normalizeTuziVideoParams<T extends Record<string, unknown>>(model: string, params: T): T {
  if (isMuseVideoModel(model) && typeof params.size === 'string' && Object.prototype.hasOwnProperty.call(MUSE_VIDEO_SIZES, params.size)) {
    const ratio = MUSE_VIDEO_SIZES[params.size];
    if ((params.ratio !== undefined && params.ratio !== ratio) || (params.aspect_ratio !== undefined && params.aspect_ratio !== ratio)) return params;
    return { ...params, size: '720p', ratio };
  }
  if (model.toLowerCase() !== 'gemini-omni-1.2-flash') return normalizeKling4VideoParams(model, params);
  for (const [size, pixels] of Object.entries(OMNI_VIDEO_SIZES)) {
    const index = pixels.indexOf(String(params.size));
    if (index >= 0) return { ...params, size, ratio: params.ratio || (index ? '9:16' : '16:9') };
  }
  return params;
}

export interface TuziVideoMedia {
  type: string;
  url?: string;
  mime_type?: string;
  id?: string;
  element_id?: string;
  voice_id?: string;
  /** Known source duration; never used as billing usage. */
  duration?: number;
}

/** Composer references come only from its current attachments, not saved media drafts. */
export function getTuziVideoComposerParams(
  model: string,
  params: Record<string, string>
): Record<string, string> {
  if (!getTuziVideoModelConfig(model)) return params;
  return Object.fromEntries(
    Object.entries(params).filter(([key]) =>
      key !== 'video_media' && !(isMuseVideoModel(model) && MUSE_TRANSIENT_PARAMS.filter(key => key !== 'muse_previous_video').includes(key)) && !(model === KLING_45_MODEL && ['draft_task_id', 'content', 'draft', 'resolution'].includes(key)) && !(isHappyWanModel(model) && [...HAPPYWAN_UNSUPPORTED_PARAMS, ...HAPPYWAN_MEDIA_PARAMS, 'reference_mode', 'video_task', 'previous_interaction_id'].includes(key)) && !(model === 'wan3.0-video' && key === 'reference_mode')
      && !(getViduVideoContract(model) && ['images', 'sounds', 'input_reference'].includes(key))
    )
  );
}

export const KLING_VIDEO_MEDIA_TYPES = [
  { value: 'refer_image', label: '参考图' },
  { value: 'first_frame', label: '首帧' },
  { value: 'middle_frame', label: '中间帧' },
  { value: 'last_frame', label: '尾帧' },
  { value: 'feature_video', label: '参考视频' },
  { value: 'base_video', label: '待编辑视频' },
  { value: 'element', label: '主体' },
  { value: 'voice', label: '音色' },
];

export function getTuziVideoMediaTypes(model: string) {
  if (isMuseVideoModel(model)) return [{ value: 'image', label: '参考图片' }, { value: 'video', label: '参考视频' }, { value: 'audio', label: '参考音频' }];
  if (getViduVideoContract(model)) return [
    { value: 'image', label: '图片' },
    ...(model === 'viduq3-mix' ? [{ value: 'audio', label: '参考音频' }] : []),
  ];
  if (model === KLING_45_MODEL) return KLING_VIDEO_MEDIA_TYPES.filter(({ value }) =>
    value === 'first_frame' || value === 'last_frame');
  if (model === 'kling-4.0') return KLING_VIDEO_MEDIA_TYPES;
  if (model === 'wan3.0-video' || isHappyWanModel(model)) return [
    { value: 'reference_images', label: '参考图' },
    { value: 'first_frame', label: '首帧' },
    { value: 'last_frame', label: '尾帧' },
    { value: 'reference_videos', label: '参考视频' },
    { value: 'reference_audio', label: '参考音频' },
  ];
  return [{ value: 'image', label: '图片' }, { value: 'video', label: '视频' }];
}

/** Only relax shared prompt checks for these exact media-capable contracts. */
export function allowsTuziVideoWithoutPrompt(model?: string, params?: Record<string, unknown>, references?: unknown): boolean {
  if (isHappyWanModel(model)) return Boolean((Array.isArray(references) && references.length) || HAPPYWAN_MEDIA_PARAMS.some((key) => Array.isArray(params?.[key]) ? (params?.[key] as unknown[]).length : params?.[key]));
  if (model === 'happyhorse-1.1-i2v') return Boolean((Array.isArray(references) && references.length) || params?.image);
  if (model === KLING_45_MODEL) return Boolean(params?.draft_task_id || params?.content);
  if (model === 'kling-4.0') return Boolean(params?.contents);
  if (model !== 'gemini-omni-1.2-flash') return false;
  return Boolean(
    (Array.isArray(references) && references.length) ||
    params?.video_media || params?.input || params?.input_reference
  );
}
