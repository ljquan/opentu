import { isHappyWanModel } from '../constants/happywan-video-models';

export interface HappyWanResultMetadata {
  format?: 'mp4' | 'mov';
  duration?: number;
  lastFrameUrl?: string;
}

/** Keep optional outputs without treating the last-frame image as the video. */
export function getHappyWanResultMetadata(
  model: string | undefined,
  response: Record<string, unknown>,
  params?: Record<string, unknown>,
  baseUrl?: string
): HappyWanResultMetadata {
  if (!isHappyWanModel(model)) return {};
  const metadata =
    response.metadata && typeof response.metadata === 'object'
      ? (response.metadata as Record<string, unknown>)
      : {};
  const output =
    response.output_format ?? metadata.output_format ?? params?.output_format;
  const url = String(response.video_url || response.url || metadata.url || '');
  const format =
    output === 'mov' || /\.mov(?:[?#]|$)/i.test(url) ? 'mov' : 'mp4';
  const rawDuration =
    response.duration ?? response.seconds ?? metadata.duration;
  const seconds =
    typeof rawDuration === 'number' || typeof rawDuration === 'string'
      ? Number(rawDuration)
      : NaN;
  let lastFrameUrl: string | undefined;
  if (typeof metadata.last_frame_url === 'string') {
    try {
      const parsed = new URL(metadata.last_frame_url, baseUrl);
      if (
        ['http:', 'https:'].includes(parsed.protocol) &&
        !parsed.username &&
        !parsed.password
      )
        lastFrameUrl = parsed.href;
    } catch {
      /* Missing or invalid optional output does not invalidate the video. */
    }
  }
  return {
    format,
    duration: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    ...(lastFrameUrl ? { lastFrameUrl } : {}),
  };
}
