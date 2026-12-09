export const NANO_BANANA_3_MODEL_ID = 'gemini-nano-banana-3';
export const NANO_BANANA_3_IMAGE_SIZES = ['1K', '2K', '4K', '8K'] as const;

export function usesNanoBananaImageBinding(modelId: string): boolean {
  return modelId === 'gemini-nano-banana-2.1' || modelId === NANO_BANANA_3_MODEL_ID;
}

export function getNanoBanana3ImageSize(value: unknown): (typeof NANO_BANANA_3_IMAGE_SIZES)[number] {
  if (value === undefined) return '1K';
  const size = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const supported = NANO_BANANA_3_IMAGE_SIZES.find((tier) => tier === size);
  if (!supported) throw new Error('Nano Banana 3 分辨率必须为 1K、2K、4K 或 8K');
  return supported;
}
