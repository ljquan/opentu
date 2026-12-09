import type { VideoModelConfig } from '../types/video.types';

export const HAPPYWAN_MODEL_IDS = ['happywan', 'happywan-prime'] as const;
export const isHappyWanModel = (model?: string): boolean =>
  HAPPYWAN_MODEL_IDS.some((id) => id === model);
export const HAPPYWAN_RATIOS = [
  'adaptive',
  '21:9',
  '16:9',
  '4:3',
  '1:1',
  '3:4',
  '9:16',
];
export const HAPPYWAN_UNSUPPORTED_PARAMS = [
  'seed',
  'prompt_extend',
  'file',
  'link',
];
export const HAPPYWAN_MEDIA_PARAMS = [
  'input_reference',
  'first_frame',
  'last_frame',
  'reference_images',
  'reference_videos',
  'reference_audio',
  'video_media',
];

export const HAPPYWAN_VIDEO_MODEL_CONFIGS: Record<string, VideoModelConfig> =
  Object.fromEntries(
    HAPPYWAN_MODEL_IDS.map((id) => [
      id,
      {
        id,
        label: id === 'happywan' ? 'HappyWan' : 'HappyWan Prime',
        provider: 'happywan',
        description: '2–45 秒或智能时长，支持首尾帧、多素材参考、编辑和延长',
        durationOptions: [
          ...Array.from({ length: 44 }, (_, i) => ({
            value: String(i + 2),
            label: `${i + 2}秒`,
          })),
          { value: '-1', label: '智能时长（按 45 秒预扣）' },
        ],
        defaultDuration: '5',
        sizeOptions: ['1080P', '720P', '480P'].map((value) => ({
          value,
          label: value,
          aspectRatio: 'resolution',
        })),
        defaultSize: '1080P',
        imageUpload: { maxCount: 50, mode: 'reference', labels: ['参考图'] },
      } satisfies VideoModelConfig,
    ])
  );
