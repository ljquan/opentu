import { isMuseVideoModel } from '../constants/muse-video';
import { KLING_45_MODEL } from '../constants/tuzi-video-models';
import {
  getHappyWanResultMetadata,
  type HappyWanResultMetadata,
} from './happywan-video-result';

export interface TuziVideoResultMetadata extends HappyWanResultMetadata {
  /** Unix milliseconds. Older tasks and some channels omit this value. */
  upgradeExpiresAt?: number;
  videoTaskId?: string;
}

export function getTuziVideoResultMetadata(
  model: string | undefined,
  response: Record<string, unknown>,
  params?: Record<string, unknown>,
  baseUrl?: string
): TuziVideoResultMetadata {
  if (isMuseVideoModel(model)) {
    const id = response.id || response.task_id;
    const seconds = Number(response.seconds ?? response.duration);
    return { ...(typeof id === 'string' && id ? { videoTaskId: id } : {}), duration: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined };
  }
  if (model !== KLING_45_MODEL)
    return getHappyWanResultMetadata(model, response, params, baseUrl);
  const metadata = response.metadata as Record<string, unknown> | undefined;
  const expires = metadata?.upgrade_expires_at;
  const raw =
    typeof expires === 'number' || typeof expires === 'string' ? expires : '';
  const timestamp = /^\d+$/.test(String(raw))
    ? Number(raw) * (Number(raw) < 1e12 ? 1000 : 1)
    : Date.parse(String(raw));
  const duration = Number(response.seconds);
  const id = response.id || response.task_id;
  return {
    ...(typeof id === 'string' && id ? { videoTaskId: id } : {}),
    ...(Number.isFinite(duration) && duration > 0 ? { duration } : {}),
    ...(Number.isFinite(timestamp) ? { upgradeExpiresAt: timestamp } : {}),
  };
}

export function normalizeKling45Submission<T extends Record<string, unknown>>(
  model: string,
  data: T
): T {
  if (model !== KLING_45_MODEL && !isMuseVideoModel(model)) return data;
  const id = data.id || data.task_id;
  if (data.status === 'failed' || data.status === 'error' || data.error) {
    return { ...data, id, status: 'failed' };
  }
  if (typeof id !== 'string' || !id.trim())
    throw new Error('视频提交未返回任务 ID，请先核对服务端记录');
  return { ...data, id };
}
