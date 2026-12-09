import {
  HAPPYWAN_RATIOS,
  HAPPYWAN_UNSUPPORTED_PARAMS,
} from '../constants/happywan-video-models';
import type { TuziVideoRequest } from './tuzi-video-request';
import {
  isPublicVideoMediaUrl,
  mediaMimeFromUrl,
  parseVideoMediaData,
  resolveTuziVideoMedia,
  type TuziMediaResolver,
} from './tuzi-video-media';

// Client memory budget, not a provider media-count limit. Large sets can use URLs.
export const HAPPYWAN_REQUEST_MAX_BYTES = 32 * 1024 * 1024;
const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const AUDIO_MAX_BYTES = 15 * 1024 * 1024;
const requestTooLarge = () =>
  new Error(
    'HappyWan 请求超过客户端 32 MiB 限制，请减少本地素材或使用公网 URL'
  );
const imageRoles = ['first_frame', 'last_frame', 'reference_images'];
const mediaRoles = [...imageRoles, 'reference_videos', 'reference_audio'];

interface Media {
  type: string;
  url: string;
  duration?: number;
}
function list(value: unknown, name: string): unknown[] {
  if (value === undefined || value === '') return [];
  let parsed = value;
  if (typeof value === 'string') {
    if (value.length > HAPPYWAN_REQUEST_MAX_BYTES) throw requestTooLarge();
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error(`${name} 格式无效`);
    }
  }
  if (!Array.isArray(parsed)) throw new Error(`${name} 必须为列表`);
  return parsed;
}
function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error(`${label} 不能为空`);
  return value.trim();
}
function bool(value: unknown, label: string): boolean {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw new Error(`${label} 必须为 true 或 false`);
}
function choice(
  value: unknown,
  choices: readonly string[],
  name: string
): string {
  if (typeof value !== 'string' || !choices.includes(value))
    throw new Error(`HappyWan ${name} 不支持该取值`);
  return value;
}

export async function buildHappyWanVideoRequest(
  request: TuziVideoRequest,
  resolve?: TuziMediaResolver
): Promise<Record<string, unknown>> {
  const params = request.params || {};
  for (const key of [
    ...HAPPYWAN_UNSUPPORTED_PARAMS,
    'input',
    'parameters',
    'contents',
    'reference_mode',
  ]) {
    if (params[key] !== undefined)
      throw new Error(`HappyWan 不支持参数 ${key}，请使用专属参数`);
  }
  if (request.prompt !== undefined && typeof request.prompt !== 'string')
    throw new Error('提示词必须是文本');
  const prompt = request.prompt || '';
  if ([...prompt].length > 25000)
    throw new Error('HappyWan 提示词最多 25000 字符');
  const rawDuration = request.duration ?? params.duration ?? '5';
  if (
    !['number', 'string'].includes(typeof rawDuration) ||
    String(rawDuration).trim() === ''
  )
    throw new Error('HappyWan 时长必须为 2–45 整数秒或 -1');
  const duration = Number(rawDuration);
  if (
    !Number.isInteger(duration) ||
    (duration !== -1 && (duration < 2 || duration > 45))
  )
    throw new Error('HappyWan 时长必须为 2–45 整数秒或 -1');
  const resolution = choice(
    request.size ?? params.resolution ?? params.size ?? '1080P',
    ['480P', '720P', '1080P'],
    '清晰度'
  );
  const ratio = choice(params.ratio ?? 'adaptive', HAPPYWAN_RATIOS, '比例');
  const action = choice(
    params.reference_task_type ?? 'auto',
    ['auto', 'reference', 'edit', 'extend'],
    '动作'
  );
  const media: Media[] = [];
  for (const raw of list(params.video_media, '参考素材')) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('参考素材格式无效');
    const item = raw as Record<string, unknown>;
    if (
      Object.keys(item).some(
        (key) => !['type', 'url', 'duration'].includes(key)
      )
    )
      throw new Error('HappyWan 参考素材包含未知字段');
    media.push({
      type: choice(item.type, mediaRoles, '素材角色'),
      url: string(item.url, '素材地址'),
      ...(item.duration !== undefined
        ? { duration: item.duration as number }
        : {}),
    });
  }
  for (const type of mediaRoles) {
    const values = imageRoles.slice(0, 2).includes(type)
      ? params[type] === undefined
        ? []
        : [params[type]]
      : list(params[type], type);
    if (values.length && media.some((item) => item.type === type))
      throw new Error(`HappyWan ${type} 不能重复指定`);
    for (const value of values) media.push({ type, url: string(value, type) });
  }
  const references = request.referenceImages || [];
  if (!Array.isArray(references)) throw new Error('参考图片必须为列表');
  if (params.input_reference !== undefined) {
    if (
      references.length ||
      media.some((item) => imageRoles.includes(item.type))
    )
      throw new Error('HappyWan 图片不能重复指定');
    media.push({
      type: 'first_frame',
      url: string(params.input_reference, '首帧'),
    });
  }
  if (references.length) {
    if (media.some((item) => imageRoles.includes(item.type)))
      throw new Error('HappyWan 图片不能重复指定');
    const mixed =
      action !== 'auto' || references.length > 2 || media.length > 0;
    references.forEach((value, i) =>
      media.push({
        type: mixed
          ? 'reference_images'
          : i === 0
          ? 'first_frame'
          : 'last_frame',
        url: string(value, '参考图片'),
      })
    );
  }
  if (!prompt.trim() && !media.length)
    throw new Error('HappyWan 需要提示词或参考素材');
  const count = (type: string) =>
    media.filter((item) => item.type === type).length;
  if (
    count('first_frame') > 1 ||
    count('last_frame') > 1 ||
    count('reference_images') > 50 ||
    count('reference_videos') > 10 ||
    count('reference_audio') > 10
  )
    throw new Error('HappyWan 素材数量超限');
  const hasFrames = count('first_frame') + count('last_frame') > 0;
  const hasReferences = media.some((item) =>
    item.type.startsWith('reference_')
  );
  if (hasFrames && hasReferences)
    throw new Error('HappyWan 首尾帧不能与混合参考素材同时使用');
  if ((!hasReferences || hasFrames) && action !== 'auto')
    throw new Error('HappyWan 文生与首尾帧仅支持自动动作');
  if (action === 'edit' || action === 'extend') {
    if (!count('reference_videos') || ratio !== 'adaptive')
      throw new Error('HappyWan 编辑或延长需要参考视频且比例为自适应');
    if (action === 'edit' && duration !== -1)
      throw new Error('HappyWan 编辑需要选择智能时长');
    if (
      action === 'extend' &&
      media.some((item) => item.type !== 'reference_videos')
    )
      throw new Error('HappyWan 延长只能使用参考视频');
  }
  for (const type of ['reference_videos', 'reference_audio']) {
    let total = 0;
    for (const item of media.filter((item) => item.type === type)) {
      if (
        item.duration !== undefined &&
        (typeof item.duration !== 'number' ||
          !Number.isFinite(item.duration) ||
          item.duration < 2 ||
          item.duration > 45)
      )
        throw new Error('HappyWan 输入视频或音频单段必须为 2–45 秒');
      total += item.duration ?? 2; // Even unknown sources consume at least the documented minimum.
    }
    if (total > 45)
      throw new Error('HappyWan 输入视频或音频各自合计最多 45 秒');
  }
  if (
    media.reduce((n, item) => n + item.url.length, prompt.length) >
    HAPPYWAN_REQUEST_MAX_BYTES
  )
    throw requestTooLarge();
  const body: Record<string, unknown> = {
    model: request.model,
    ...(prompt ? { prompt } : {}),
    duration,
    resolution,
    ratio,
    reference_task_type: action,
  };
  for (const field of ['audio', 'watermark', 'return_last_frame']) {
    if (params[field] !== undefined && params[field] !== '')
      body[field] = bool(params[field], field);
  }
  if (params.output_format !== undefined)
    body.output_format = choice(
      params.output_format,
      ['mp4', 'mov'],
      '输出格式'
    );
  let budget = new TextEncoder().encode(JSON.stringify(body)).byteLength;
  // Sequential conversion bounds peak allocations for up to 50 local images.
  for (const item of media) {
    const video = item.type === 'reference_videos';
    const audio = item.type === 'reference_audio';
    const maxBytes = audio ? AUDIO_MAX_BYTES : IMAGE_MAX_BYTES;
    if (
      item.url.startsWith('data:') &&
      item.url.length > 4 * Math.ceil(maxBytes / 3) + 128
    )
      throw new Error(`HappyWan ${audio ? '音频最多 15' : '图片最多 20'} MiB`);
    let value: string;
    if (video) {
      if (!isPublicVideoMediaUrl(item.url))
        throw new Error('HappyWan 视频需要公网 HTTP(S) URL，不支持本地视频');
      value = item.url;
    } else {
      value = await resolveTuziVideoMedia(item.url, resolve);
    }
    if (isPublicVideoMediaUrl(value)) {
      const mime = mediaMimeFromUrl(value);
      const allowed = video
        ? ['video/mp4', 'video/quicktime']
        : audio
        ? ['audio/wav', 'audio/mpeg']
        : ['image/png', 'image/jpeg', 'image/webp', 'image/bmp'];
      if (mime && !allowed.includes(mime))
        throw new Error('HappyWan 素材格式与类型不符');
    } else {
      if (!value.startsWith('data:'))
        throw new Error(
          'HappyWan 本地图片/音频需完整 data URI，不支持裸 Base64'
        );
      if (value.length > 4 * Math.ceil(maxBytes / 3) + 128)
        throw new Error(
          `HappyWan ${audio ? '音频最多 15' : '图片最多 20'} MiB`
        );
      const parsed = parseVideoMediaData(value);
      const allowed = audio
        ? ['audio/wav', 'audio/mpeg']
        : ['image/png', 'image/jpeg', 'image/webp', 'image/bmp'];
      if (!allowed.includes(parsed.mime))
        throw new Error('HappyWan 素材格式与类型不符');
      if (parsed.bytes.length > maxBytes)
        throw new Error(
          `HappyWan ${audio ? '音频最多 15' : '图片最多 20'} MiB`
        );
      if (audio) {
        const signature = String.fromCharCode(...parsed.bytes.subarray(0, 12));
        const valid =
          parsed.mime === 'audio/wav'
            ? signature.startsWith('RIFF') && signature.slice(8) === 'WAVE'
            : signature.startsWith('ID3') ||
              (parsed.bytes[0] === 0xff && (parsed.bytes[1] & 0xe0) === 0xe0);
        if (!valid) throw new Error('HappyWan 音频内容与格式不符');
      }
      value = `data:${parsed.mime};base64,${parsed.data}`;
    }
    budget += new TextEncoder().encode(JSON.stringify(value)).byteLength + 64;
    if (budget > HAPPYWAN_REQUEST_MAX_BYTES) throw requestTooLarge();
    if (item.type === 'first_frame' || item.type === 'last_frame')
      body[item.type] = value;
    else ((body[item.type] ??= []) as string[]).push(value);
  }
  return body;
}
