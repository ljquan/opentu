import {
  MUSE_VIDEO_MODEL, MUSE_VIDEO_SIZES, MUSE_VIDEO_RATIOS, MUSE_MEDIA_MIMES, museVideoDuration,
} from '../constants/muse-video';
import type { TuziVideoRequest } from './tuzi-video-request';
import type { TuziMediaResolver } from './tuzi-video-media';
import { isPublicVideoMediaUrl } from './tuzi-video-media';
import { isPublicHttpMediaUrl, isVirtualMediaUrl } from '../utils/virtual-media-url';

export const MUSE_REQUEST_MAX_BYTES = 128 * 1024 * 1024;
const ALLOWED_PARAMS = new Set([
  'duration', 'seconds', 'size', 'ratio', 'aspect_ratio', 'resolution',
  'reference_images', 'reference_videos', 'reference_audios', 'previous_video',
  'input_reference', 'video_media', 'muse_previous_video',
]);
function list(value: unknown, label: string): unknown[] {
  if (value === undefined) return [];
  const parsed = json(value, label);
  if (!Array.isArray(parsed)) throw new Error(`${label} 必须为列表`);
  return [...parsed];
}
function json(value: unknown, label: string): unknown {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { throw new Error(`${label} JSON 格式无效`); }
}
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} 必须为对象`);
  return value as Record<string, unknown>;
}
function consistent<T>(values: T[], label: string, fallback: T): T {
  if (values.some(value => value !== values[0])) throw new Error(`Muse 2.0 ${label} 参数冲突`);
  return values[0] ?? fallback;
}
const present = (value: unknown) => value !== undefined;
const MUSE_TASK_ID_PATTERN = /^(?:task|video)_[A-Za-z0-9_-]{1,251}$/;

/** Pure, shared validation before any task is queued or media is loaded. */
export function museVideoControls(request: TuziVideoRequest) {
  const p = request.params ?? {};
  for (const key of Object.keys(p)) {
    if (!ALLOWED_PARAMS.has(key) && p[key] !== undefined)
      throw new Error(`Muse 2.0 不支持参数 ${key}`);
  }
  const prompt = request.prompt;
  if (typeof prompt !== 'string' || !prompt.trim() || [...prompt].length > 32000)
    throw new Error('Muse 2.0 提示词需要 1–32000 个字符');
  const duration = consistent([request.duration, p.duration, p.seconds].filter(present).map(museVideoDuration), '时长', 10);
  const sizes = [request.size, p.size].filter(present);
  const ratios = [p.ratio, p.aspect_ratio].filter(present);
  for (const size of sizes) {
    if (typeof size !== 'string' || (size !== '720p' && !Object.prototype.hasOwnProperty.call(MUSE_VIDEO_SIZES, size)))
      throw new Error('Muse 2.0 仅支持 720p 和六种标准输出尺寸');
    if (size !== '720p') ratios.push(MUSE_VIDEO_SIZES[size]);
  }
  if (p.resolution !== undefined && p.resolution !== '720p') throw new Error('Muse 2.0 分辨率仅支持 720p');
  const ratio = consistent(ratios, '比例', '16:9');
  if (typeof ratio !== 'string' || !MUSE_VIDEO_RATIOS.includes(ratio)) throw new Error('Muse 2.0 视频比例无效');
  return { model: MUSE_VIDEO_MODEL, prompt, duration, ratio, resolution: '720p' };
}

function inlineBytes(value: string, kind: string): number {
  const comma = value.indexOf(',');
  const header = value.slice(0, comma);
  const mime = /^data:([^;,]+);base64$/.exec(header)?.[1];
  const data = value.slice(comma + 1);
  const limit = kind === 'image' ? 50 * 1024 * 1024 : MUSE_REQUEST_MAX_BYTES;
  if (!mime || !MUSE_MEDIA_MIMES[kind]?.includes(mime)) throw new Error(`Muse 2.0 ${kind} 素材格式不支持`);
  if (!data || data.length > Math.ceil(limit / 3) * 4 || data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data))
    throw new Error('Muse 2.0 本地素材为空、Base64 无效或超过大小限制');
  // Decode in bounded blocks, avoiding a second full copy of large video/audio inputs.
  let bytes = 0;
  for (let start = 0; start < data.length; start += 32768) {
    const block = data.slice(start, start + 32768);
    try {
      const decoded = atob(block);
      if (btoa(decoded) !== block || (start + 32768 < data.length && block.includes('='))) throw new Error();
      bytes += decoded.length;
    } catch { throw new Error('Muse 2.0 素材 Base64 无效'); }
  }
  if (bytes > limit) throw new Error('Muse 2.0 素材大小超限');
  return bytes;
}

export async function buildMuseVideoRequest(request: TuziVideoRequest, resolve?: TuziMediaResolver): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = museVideoControls(request);
  const p = request.params ?? {};
  const groups: Record<string, unknown[]> = {
    image: list(p.reference_images, '参考图'), video: list(p.reference_videos, '参考视频'), audio: list(p.reference_audios, '参考音频'),
  };
  const images = request.referenceImages ?? [];
  if ((images.length && p.reference_images !== undefined) ||
      (p.input_reference !== undefined && (images.length || p.reference_images !== undefined)))
    throw new Error('Muse 2.0 参考图片不能重复指定');
  groups.image.push(...images.map(image_url => ({ image_url })));
  if (p.input_reference !== undefined) groups.image.push({ image_url: p.input_reference });
  let knownVideoSeconds = 0;
  for (const raw of list(p.video_media, '参考素材')) {
    const entry = object(raw, '参考素材');
    const kind = String(entry.type);
    if (!Object.prototype.hasOwnProperty.call(groups, kind) || Object.keys(entry).some(key => !['type', 'url', 'id', 'duration', 'mime_type'].includes(key)))
      throw new Error('Muse 2.0 素材角色或字段无效');
    if (entry.duration !== undefined && (typeof entry.duration !== 'number' || !Number.isFinite(entry.duration) || entry.duration <= 0))
      throw new Error('参考素材时长必须为正数');
    if (kind === 'video' && typeof entry.duration === 'number') {
      if (entry.duration < 4) throw new Error('Muse 2.0 输入视频至少 4 秒');
      knownVideoSeconds += entry.duration;
    }
    if ((entry.url !== undefined) === (entry.id !== undefined) || (entry.id !== undefined && kind !== 'video'))
      throw new Error('素材需且仅需提供 URL 或视频任务 ID');
    groups[kind].push(entry.id !== undefined ? { video_id: entry.id } : { [`${kind}_url`]: entry.url });
  }
  if (knownVideoSeconds > 30) throw new Error('Muse 2.0 输入视频总时长最多 30 秒');
  for (const [kind, values] of Object.entries(groups))
    if (values.length > (kind === 'image' ? 20 : 5)) throw new Error('Muse 2.0 参考素材数量超限（20 图、5 视频、5 音频）');
  for (const tag of request.prompt.matchAll(/@(Image|Video|Audio)([0-9]+)/g)) {
    const index = Number(tag[2]);
    if (index < 1 || index > groups[tag[1].toLowerCase()].length) throw new Error(`提示词引用 ${tag[0]} 没有对应素材`);
  }
  let totalInlineAudio = 0;
  let remaining = MUSE_REQUEST_MAX_BYTES;
  async function asset(raw: unknown, kind: string): Promise<Record<string, string>> {
    const entry = object(raw, '参考素材');
    const keys = Object.keys(entry);
    const field = keys[0];
    if (keys.length !== 1 || ![`${kind}_url`, ...(kind === 'video' ? ['video_id'] : [])].includes(field))
      throw new Error('每个素材需且仅需提供对应的媒体 URL 或视频任务 ID');
    const rawValue = entry[field];
    if (typeof rawValue !== 'string' || !rawValue.trim()) throw new Error('参考素材不能为空');
    let value: string = rawValue;
    if (field === 'video_id') {
      if (!MUSE_TASK_ID_PATTERN.test(value)) throw new Error('请使用本人同渠道已完成的 Muse 2.0 task_ 或 video_ 任务 ID');
      return { [field]: value };
    }
    if (!value.startsWith('data:') && value.length > 8192) throw new Error('Muse 2.0 媒体 URL 过长');
    if (!value.startsWith('data:') && (value.startsWith('blob:') || isVirtualMediaUrl(value))) {
      if (!resolve) throw new Error('本地参考素材读取失败，请重新选择文件');
      value = await resolve(value);
    }
    if (value.startsWith('data:')) {
      if (value.length > remaining) throw new Error('Muse 2.0 请求总大小不能超过 128 MiB，请改用公网 URL');
      const bytes = inlineBytes(value, kind);
      if (kind === 'audio') totalInlineAudio += bytes;
      remaining -= value.length;
    } else if (value.length > 8192 || /\s/.test(value) || !isPublicHttpMediaUrl(value) || !isPublicVideoMediaUrl(value) || new URL(value).hash) {
      throw new Error('Muse 2.0 需要公网 HTTP(S) 或 Base64 data URL；鉴权视频请使用本站任务 ID');
    }
    return { [field]: value };
  }
  // Sequential resolution bounds the peak memory of local media conversion.
  for (const [kind, values] of Object.entries(groups)) {
    const normalized = [];
    for (const value of values) normalized.push(await asset(value, kind));
    if (normalized.length) body[`reference_${kind === 'image' ? 'images' : kind === 'video' ? 'videos' : 'audios'}`] = normalized;
  }
  if (p.previous_video !== undefined && p.muse_previous_video) throw new Error('续接来源不能重复指定');
  if (p.previous_video !== undefined) body.previous_video = await asset(json(p.previous_video, '续接来源'), 'video');
  if (p.muse_previous_video !== undefined && p.muse_previous_video !== '') {
    if (typeof p.muse_previous_video !== 'string') throw new Error('续接来源需要 URL 或任务 ID');
    const value = p.muse_previous_video.trim();
    body.previous_video = await asset(MUSE_TASK_ID_PATTERN.test(value) ? { video_id: value } : { video_url: value }, 'video');
  }
  if (totalInlineAudio > MUSE_REQUEST_MAX_BYTES || new TextEncoder().encode(JSON.stringify(body)).byteLength > MUSE_REQUEST_MAX_BYTES)
    throw new Error('Muse 2.0 请求总大小不能超过 128 MiB，请改用公网 URL');
  return body;
}
