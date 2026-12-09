import { mediaMimeFromUrl } from '../../services/tuzi-video-media';

export function getHappyWanAudioMime(
  file: Pick<File, 'type' | 'name'>
): string | undefined {
  const mime = file.type.toLowerCase();
  if (['audio/wav', 'audio/x-wav', 'audio/wave'].includes(mime))
    return 'audio/wav';
  if (['audio/mpeg', 'audio/mp3'].includes(mime)) return 'audio/mpeg';
  if (!mime || mime === 'application/octet-stream') {
    const inferred = mediaMimeFromUrl(file.name);
    if (inferred === 'audio/wav' || inferred === 'audio/mpeg') return inferred;
  }
  return undefined;
}

/** Decode only metadata; the same clip stays in the existing local asset store. */
export async function readHappyWanAudioDuration(file: Blob): Promise<number> {
  if (file.size > 15 * 1024 * 1024) throw new Error('HappyWan 音频最多 15 MiB');
  const element = document.createElement('audio');
  const url = URL.createObjectURL(file);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<number>((resolve, reject) => {
      element.onloadedmetadata = () => {
        const duration = element.duration;
        if (!Number.isFinite(duration) || duration < 2 || duration > 45)
          reject(new Error('HappyWan 音频单段必须为 2–45 秒'));
        else resolve(duration);
      };
      element.onerror = () =>
        reject(new Error('无法读取参考音频，请使用有效的 WAV/MP3 文件'));
      timer = setTimeout(
        () => reject(new Error('参考音频读取超时，请重新选择')),
        10000
      );
      element.preload = 'metadata';
      element.src = url;
    });
  } finally {
    clearTimeout(timer);
    element.onloadedmetadata = null;
    element.onerror = null;
    element.removeAttribute('src');
    element.load();
    URL.revokeObjectURL(url);
  }
}
