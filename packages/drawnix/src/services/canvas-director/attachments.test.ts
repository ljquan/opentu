import { describe, expect, it, vi } from 'vitest';
import { prepareDirectorAttachments, DIRECTOR_IMAGE_BYTES } from './attachments';
import { normalizeImageUrlForMultimodalInput } from '../../utils/gemini-api/message-utils';

vi.mock('../../utils/gemini-api/message-utils', () => ({
  normalizeImageUrlForMultimodalInput: vi.fn(async (url: string) => url),
}));
const image = { id: 'ref', name: 'reference.png', type: 'image/png', size: 3, data: 'data:image/png;base64,YWJj', isBlob: false };

describe('creation reference preparation', () => {
  it('resolves cache data and keeps a stable image snapshot', async () => {
    vi.mocked(normalizeImageUrlForMultimodalInput).mockResolvedValueOnce(image.data);
    const prepared = await prepareDirectorAttachments([{ ...image, data: '/__aitu_cache__/image.png' }], () => undefined);
    expect(prepared).toEqual([image]);
  });
  it('rejects unsupported, oversized and excessive files explicitly', async () => {
    for (const attachments of [
      [{ ...image, type: 'application/pdf' }],
      [{ ...image, data: 'data:text/plain;base64,YWJj' }],
      [{ ...image, data: image.data + 'A'.repeat(DIRECTOR_IMAGE_BYTES) }],
      Array(9).fill(image),
    ]) await expect(prepareDirectorAttachments(attachments, () => undefined)).rejects.toThrow();
  });
  it('stops after asynchronous image resolution if ownership changes', async () => {
    let active = true;
    vi.mocked(normalizeImageUrlForMultimodalInput).mockImplementationOnce(async () => { active = false; return image.data; });
    await expect(prepareDirectorAttachments([image], () => { if (!active) throw new Error('stale'); })).rejects.toThrow('stale');
  });
});
