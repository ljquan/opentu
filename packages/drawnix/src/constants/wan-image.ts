export const WAN_IMAGE_MODEL_IDS = ['wan2.7-image', 'wan2.7-image-pro'];
export const WAN_IMAGE_REQUEST_SCHEMA = 'tuzi.image.wan-27-json';
export function isWanImageModel(modelId?: string | null): boolean {
  return !!modelId && WAN_IMAGE_MODEL_IDS.includes(modelId);
}

/** Normalize UI selections when the user changes mode or adds references. */
export function normalizeWanImageUiParams(
  modelId: string,
  params: Record<string, string>,
  referenceCount = 0
): Record<string, string> {
  if (!isWanImageModel(modelId)) return params;
  const next = { ...params };
  const sequential = next.enable_sequential === 'true';
  if (
    next.size === '4K' &&
    (modelId !== 'wan2.7-image-pro' || referenceCount > 0 || sequential)
  )
    next.size = '2K';
  if (Number(next.n) > (sequential ? 12 : 4)) next.n = sequential ? '12' : '4';
  if (sequential) delete next.color_palette;
  if (!referenceCount) delete next.bbox_list;
  return next;
}
