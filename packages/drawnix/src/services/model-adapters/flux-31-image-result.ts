import {
  IMAGE_DOWNLOAD_TIMEOUT_MS,
  withImageOperationTimeout,
} from '../../utils/image-operation-timeout';
import { imageDimensions } from '../tuzi-video-media';
import type { AdapterContext, ImageGenerationResult } from './types';

export async function readFluxImageDimensions(
  blob: Blob
): Promise<[number, number]> {
  const { readBlobAsArrayBuffer } = await import('@aitu/utils');
  // JPEG markers can follow EXIF data. PNG and WebP dimensions are in the header.
  const header = blob.type === 'image/jpeg' ? blob : blob.slice(0, 32);
  return imageDimensions(
    new Uint8Array(await readBlobAsArrayBuffer(header)),
    blob.type
  );
}

export async function resolveFlux31ImageResult(
  result: ImageGenerationResult,
  outputFormat: string | undefined,
  { fetcher = fetch, signal }: Pick<AdapterContext, 'fetcher' | 'signal'>
) {
  const { base64ToBlob, blobToDataUrl, getFileExtension, prepareRasterImageBlob } =
    await import('@aitu/utils');
  const sources = result.urls?.length ? result.urls : [result.url];
  const urls: string[] = [];
  let primaryFormat = '';
  let width: number | undefined;
  let height: number | undefined;
  for (const url of sources) {
    signal?.throwIfAborted();
    const inline = url.startsWith('data:');
    const source = inline
      ? base64ToBlob(url)
      : await withImageOperationTimeout(
          async (downloadSignal) => {
            const response = await fetcher(url, {
              credentials: 'omit',
              referrerPolicy: 'no-referrer',
              signal: downloadSignal,
              headers: { Accept: 'image/*' },
            });
            if (!response.ok)
              throw new Error(
                `FLUX 3.1 结果图片读取失败（HTTP ${response.status}）`
              );
            return response.blob();
          },
          IMAGE_DOWNLOAD_TIMEOUT_MS,
          'FLUX 3.1 结果图片下载超时',
          signal,
          'download'
        );
    signal?.throwIfAborted();
    const file = await prepareRasterImageBlob(
      source,
      outputFormat === 'png' || outputFormat === 'jpeg'
        ? outputFormat
        : undefined
    );
    const format = getFileExtension('', file.type);
    if (!urls.length) {
      [width, height] = await readFluxImageDimensions(file);
      primaryFormat = format;
    }
    // A provider URL may end in .png while serving JPEG. Only retain links whose
    // representation can be safely reused by subsequent consumers.
    const suffix = inline ? format : getFileExtension(url);
    const keepSource =
      file === source &&
      (inline ||
        (sources.length === 1 &&
          (suffix === format || (suffix === 'jpeg' && format === 'jpg'))));
    urls.push(keepSource ? url : await blobToDataUrl(file));
    signal?.throwIfAborted();
  }
  return {
    ...result,
    format: primaryFormat,
    width,
    height,
    url: urls[0],
    urls,
  };
}
