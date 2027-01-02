import type { Attachment } from '../../types/chat.types';
import { normalizeImageUrlForMultimodalInput } from '../../utils/gemini-api/message-utils';

export const DIRECTOR_IMAGE_LIMIT = 8;
export const DIRECTOR_IMAGE_BYTES = 8 * 1024 * 1024;

/** Resolve browser/cache URLs before handing images to an external engine. */
export async function prepareDirectorAttachments(
  attachments: Attachment[] = [],
  assertActive: () => void
): Promise<Attachment[]> {
  assertActive();
  if (attachments.length > DIRECTOR_IMAGE_LIMIT)
    throw new Error('每轮最多添加 8 张参考图');
  let size = 0;
  const result: Attachment[] = [];
  for (const attachment of attachments) {
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(attachment.type))
      throw new Error('创作参考素材目前支持 PNG、JPEG、WebP、GIF 图片，请移除其他文件');
    assertActive();
    const data = await normalizeImageUrlForMultimodalInput(attachment.data);
    assertActive();
    if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(data) &&
        !/^https?:\/\//i.test(data))
      throw new Error('参考图片地址无效，请重新上传');
    size += data.length;
    if (size > DIRECTOR_IMAGE_BYTES)
      throw new Error('参考图片总量过大，请压缩图片或减少数量后重试（传输上限 8 MiB）');
    result.push({ ...attachment, name: attachment.name.slice(0, 120), data, isBlob: false });
  }
  return result;
}
