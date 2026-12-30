import type { ModelPrice } from './model-pricing-types';

export type GenerationCostEstimate =
  | { available: true; amount: number; unitPrice: number; requests: number; seconds?: number }
  | { available: false; reason: 'missing-price' | 'unsupported-billing' | 'unknown-duration' | 'invalid-count' };

/** Count is the number of independent generation steps created by workflow-converter. */
export function estimateGenerationCost(
  price: ModelPrice | null | undefined,
  type: 'image' | 'video',
  requests: number,
  duration?: string
): GenerationCostEstimate {
  if (!Number.isSafeInteger(requests) || requests < 1) {
    return { available: false, reason: 'invalid-count' };
  }
  if (!price) return { available: false, reason: 'missing-price' };
  if (price.billingType !== 'flat' && !(type === 'video' && price.billingType === 'per-second')) {
    return { available: false, reason: 'unsupported-billing' };
  }
  const unitPrice = price.flatCny;
  if (unitPrice == null || !Number.isFinite(unitPrice) || unitPrice < 0) {
    return { available: false, reason: 'missing-price' };
  }
  let seconds: number | undefined;
  if (price.billingType === 'per-second') {
    // Do not parseFloat('auto'), ranges, or values with unknown units.
    if (!duration || !/^\d+(?:\.\d+)?$/.test(duration.trim()) || !(Number(duration) > 0)) {
      return { available: false, reason: 'unknown-duration' };
    }
    seconds = Number(duration);
  }
  const amount = unitPrice * requests * (seconds ?? 1);
  if (!Number.isFinite(amount)) return { available: false, reason: 'missing-price' };
  return { available: true, amount, unitPrice, requests, ...(seconds === undefined ? {} : { seconds }) };
}

export function formatEstimatedCny(amount: number): string {
  if (amount > 0 && amount < 0.0001) return '< ¥0.0001';
  return `¥${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}
