import type { VideoModelConfig } from '../types/video.types';

export const MUSE_VIDEO_MODEL = 'muse-video-2.0';
export const MUSE_VIDEO_SIZES: Readonly<Record<string, string>> = {
  '1280x720': '16:9', '720x1280': '9:16', '960x720': '4:3',
  '720x960': '3:4', '720x720': '1:1', '1680x720': '21:9',
};
export const MUSE_VIDEO_RATIOS = Object.values(MUSE_VIDEO_SIZES);
export const MUSE_TRANSIENT_PARAMS = [
  'video_media', 'reference_images', 'reference_videos', 'reference_audios',
  'input_reference', 'previous_video', 'muse_previous_video',
];
export const MUSE_MEDIA_MIMES: Readonly<Record<string, readonly string[]>> = {
  image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
  video: ['video/mp4', 'video/quicktime'],
  audio: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/flac', 'audio/x-flac', 'audio/mp4', 'audio/x-m4a'],
};
export function isMuseVideoModel(model?: string | null): boolean {
  return model?.toLowerCase() === MUSE_VIDEO_MODEL;
}
// -1 is the existing numeric task-storage representation of automatic duration.
export function museVideoDuration(value: unknown = 10): number | 'auto' {
  if (value === 'auto' || value === -1 || value === '-1') return 'auto';
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      !/^\d+$/.test(String(value)) || !Number.isInteger(Number(value)) ||
      Number(value) < 4 || Number(value) > 30)
    throw new Error('Muse 2.0 时长必须为 4–30 秒整数或 auto');
  return Number(value);
}
export const MUSE_VIDEO_CONFIG: VideoModelConfig = {
  id: MUSE_VIDEO_MODEL, label: 'Muse Video 2.0', provider: 'muse',
  description: '720p 有声视频，支持图片、视频、音频参考与视频续接',
  durationOptions: [
    ...Array.from({ length: 27 }, (_, i) => ({ value: String(i + 4), label: `${i + 4}秒` })),
    { value: '-1', label: '智能时长' },
  ],
  defaultDuration: '10', defaultSize: '720p',
  sizeOptions: [{ value: '720p', label: '720p', aspectRatio: 'resolution' }],
  imageUpload: { maxCount: 20, mode: 'reference', labels: Array.from({ length: 20 }, (_, i) => `参考图 @Image${i + 1}`) },
};

export function getMuseFileMime(file: { type: string; name: string }): string | undefined {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const inferred: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
    mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav',
    ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4',
  };
  return Object.values(MUSE_MEDIA_MIMES).flat().includes(file.type) ? file.type : inferred[ext];
}
