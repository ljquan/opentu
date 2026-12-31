import type { ModelPrice } from './model-pricing-types';

export type GenerationCostEstimate =
  | { available: true; amount: number; unitPrice: number; requests: number; seconds?: number; tierLabel?: string }
  | { available: false; reason: 'missing-price' | 'unsupported-billing' | 'unknown-duration' | 'invalid-count' };

type EstimateParams = Record<string, unknown> & { size?: unknown };

function normalizeTier(value: unknown): string {
  return String(value ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

function resolveTier(
  price: ModelPrice,
  params: EstimateParams | undefined
): { label: string; perRequestCny?: number; perSecondCny?: number } | null {
  const tiers = price.tieredCny || [];
  if (!tiers.length || !params) return null;
  const values = Object.values(params)
    .filter((value): value is string | number => typeof value === 'string' || typeof value === 'number')
    .map(normalizeTier)
    .filter(Boolean);
  const exact = tiers.find((tier) => values.includes(normalizeTier(tier.label)));
  if (exact) return exact;

  const size = typeof params.size === 'string' ? params.size.trim().toUpperCase() : '';
  const match = size.match(/^(\d+)X(\d+)$/);
  if (!match) return null;
  const pixels = Number(match[1]) * Number(match[2]);
  const label = pixels > 3_686_400 ? '4K' : pixels > 1_048_576 ? '2K' : pixels > 0 ? '1K' : '';
  return tiers.find((tier) => normalizeTier(tier.label) === label) || null;
}

/** Count is the number of independent generation steps created by workflow-converter. */
export function estimateGenerationCost(
  price: ModelPrice | null | undefined,
  type: 'image' | 'video',
  requests: number,
  duration?: string,
  params?: EstimateParams
): GenerationCostEstimate {
  if (!Number.isSafeInteger(requests) || requests < 1) {
    return { available: false, reason: 'invalid-count' };
  }
  if (!price) return { available: false, reason: 'missing-price' };
  if (price.billingType === 'tiered') {
    const tier = resolveTier(price, params);
    if (!tier) return { available: false, reason: 'unsupported-billing' };
    if (type === 'video' && tier.perSecondCny != null) {
      if (!duration || !/^\d+(?:\.\d+)?$/.test(duration.trim()) || !(Number(duration) > 0)) {
        return { available: false, reason: 'unknown-duration' };
      }
      const seconds = Number(duration);
      const amount = tier.perSecondCny * requests * seconds;
      return Number.isFinite(amount)
        ? { available: true, amount, unitPrice: tier.perSecondCny, requests, seconds, tierLabel: tier.label }
        : { available: false, reason: 'missing-price' };
    }
    if (type === 'image' && tier.perRequestCny != null) {
      const amount = tier.perRequestCny * requests;
      return Number.isFinite(amount)
        ? { available: true, amount, unitPrice: tier.perRequestCny, requests, tierLabel: tier.label }
        : { available: false, reason: 'missing-price' };
    }
    return { available: false, reason: 'unsupported-billing' };
  }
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
