import {
  BANANA_MEDIA_BYTES,
  readBananaAttachments,
  type BananaAttachment,
} from '../../constants/nano-banana';
import { unifiedCacheService } from '../../services/unified-cache-service';

/** Store canvas clips by content so reruns can read the same bytes after reload. */
export async function mergeBananaCanvasVideos(
  content: readonly { type: string; url?: string; name: string }[],
  savedValue?: string
): Promise<string> {
  const saved = readBananaAttachments(savedValue);
  const files: BananaAttachment[] = [];
  let imageCount = 0;
  for (const item of content) {
    if (!item.url) continue;
    if (item.type === 'image' || item.type === 'graphics') imageCount++;
    if (item.type !== 'video') continue;
    const blob = await unifiedCacheService.getCachedBlob(item.url);
    if (!blob?.type.startsWith('video/'))
      throw new Error('无法读取参考视频，请在提示词输入框中重新添加本地文件');
    if (blob.size > BANANA_MEDIA_BYTES) throw new Error('参考视频超过 50 MB');
    const cached = await unifiedCacheService.cacheLocalMediaByContent(
      blob,
      'video'
    );
    const prior = saved.findIndex(
      (file) => file.afterImages !== undefined && file.url === cached.url
    );
    const clip =
      prior < 0
        ? { url: cached.url, name: item.name || '画布视频' }
        : saved.splice(prior, 1)[0];
    files.push({ ...clip, afterImages: imageCount });
  }
  const combined = [...saved, ...files].sort(
    (a, b) => (a.afterImages ?? Infinity) - (b.afterImages ?? Infinity)
  );
  return JSON.stringify(combined);
}
