import { normalizeImageDataUrl } from '@aitu/utils';
import { isUserVisibleTask, TaskStatus, TaskType, type Task } from '../types/task.types';
import { isLyricsResult } from '../utils/lyrics-task-utils';
import { isPublicHttpMediaUrl, isVirtualMediaUrl } from '../utils/virtual-media-url';
import { resolveAudioResultUrls } from './audio-task-result-utils';
import { unifiedCacheService } from './unified-cache-service';

const MIB = 1024 * 1024;
const READ_ERROR = '无法读取作品，请从任务队列预览或下载确认后重试';

export function galleryResultUrls(task: Task): string[] {
  if (task.status !== TaskStatus.COMPLETED || !isUserVisibleTask(task)) return [];
  const result = task.result;
  if (task.type === TaskType.AUDIO) {
    return isLyricsResult(result) ? [] : resolveAudioResultUrls(result);
  }
  if (task.type !== TaskType.IMAGE && task.type !== TaskType.VIDEO) return [];
  const urls = result?.urls?.filter((url) => url.trim()) ?? [];
  return urls.length ? urls : result?.url?.trim() ? [result.url] : [];
}

function detectFormat(head: Uint8Array) {
  const text = (offset: number, length: number) => String.fromCharCode(...head.subarray(offset, offset + length));
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return ['image/jpeg', 'jpg'] as const;
  if (head[0] === 0x89 && text(1, 7) === 'PNG\r\n\x1a\n') return ['image/png', 'png'] as const;
  if (text(0, 4) === 'RIFF' && text(8, 7) === 'WEBPVP8') return ['image/webp', 'webp'] as const;
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WAVE') return ['audio/wav', 'wav'] as const;
  if (text(0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe6) === 0xe2 &&
      (head[2] & 0xf0) !== 0xf0 && (head[2] & 12) !== 12)) return ['audio/mpeg', 'mp3'] as const;
  const boxSize = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(0);
  if (boxSize >= 16 && boxSize <= head.length && boxSize % 4 === 0 && text(4, 4) === 'ftyp') {
    for (let offset = 8; offset < boxSize; offset += 4) {
      if (offset !== 12 && text(offset, 3) === 'mp4') return ['video/mp4', 'mp4'] as const;
    }
  }
  return null;
}

async function fetchGalleryBlob(url: string, limit: number, signal: AbortSignal, tooLarge: Error): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal });
  } catch {
    throw new Error(READ_ERROR);
  }
  if (!response.ok || !response.body) throw new Error(READ_ERROR);
  if (Number(response.headers.get('content-length')) > limit) {
    void response.body.cancel().catch(() => undefined);
    throw tooLarge;
  }
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw tooLarge;
      chunks.push(new Uint8Array(value));
    }
    return new Blob(chunks);
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    if (error === tooLarge) throw error;
    throw new Error(READ_ERROR);
  } finally {
    reader.releaseLock();
  }
}

function isTrustedGalleryMediaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username && !url.password && isPublicHttpMediaUrl(value);
  } catch {
    return false;
  }
}

export async function readGalleryWork(type: TaskType, source: string, signal: AbortSignal): Promise<File> {
  const url = type === TaskType.IMAGE ? normalizeImageDataUrl(source.trim()) : source.trim();
  const limit = (type === TaskType.IMAGE ? 16 : 64) * MIB;
  const tooLarge = new Error(`文件超过案例库大小限制（${limit / MIB} MiB）`);
  let blob = await unifiedCacheService.getCachedBlob(url, { allowNetwork: false });
  signal.throwIfAborted();
  if (!blob?.size && !isVirtualMediaUrl(url) &&
    (url.startsWith('blob:') || url.startsWith(`data:${type}/`) ||
      (isPublicHttpMediaUrl(url) && isTrustedGalleryMediaUrl(url)))) {
    blob = await fetchGalleryBlob(url, limit, signal, tooLarge);
  }
  if (!blob || blob.size < 32) throw new Error(READ_ERROR);
  if (blob.size > limit) throw tooLarge;
  const format = detectFormat(new Uint8Array(await blob.slice(0, 512).arrayBuffer()));
  signal.throwIfAborted();
  if (!format || !format[0].startsWith(`${type}/`)) {
    throw new Error('不支持此作品格式。案例库支持 JPEG、PNG、WebP、MP4、MP3 和 WAV');
  }
  return new File([blob], `work.${format[1]}`, { type: format[0] });
}
