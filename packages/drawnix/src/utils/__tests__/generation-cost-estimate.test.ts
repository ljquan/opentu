import { describe, expect, it } from 'vitest';
import { estimateGenerationCost, formatEstimatedCny } from '../generation-cost-estimate';
import type { ModelPrice } from '../model-pricing-types';
const flat: ModelPrice = { billingType: 'flat', flatCny: 0.01, inputCnyMtok: null, outputCnyMtok: null };
describe('generation cost estimate', () => {
  it('counts independent image requests and supports explicit free pricing', () => {
    expect(estimateGenerationCost(flat, 'image', 4)).toMatchObject({ available: true, amount: 0.04, requests: 4 });
    expect(estimateGenerationCost({ ...flat, flatCny: 0 }, 'image', 1)).toMatchObject({ available: true, amount: 0 });
  });
  it('multiplies video seconds by the number of requests', () => {
    expect(estimateGenerationCost({ ...flat, billingType: 'per-second', flatCny: 0.63 }, 'video', 2, '5')).toMatchObject({ available: true, amount: 6.3, seconds: 5 });
  });
  it.each(['auto', '', '-1', '0', '5s', '5-10', 'Infinity'])('rejects unknown duration %s', duration => {
    expect(estimateGenerationCost({ ...flat, billingType: 'per-second' }, 'video', 1, duration)).toEqual({ available: false, reason: 'unknown-duration' });
  });
  it.each(['token', 'tiered'] as const)('does not guess %s billing', billingType => {
    expect(estimateGenerationCost({ ...flat, billingType }, 'image', 1).available).toBe(false);
  });
  it.each([null, undefined, NaN, Infinity, -0.5])('does not turn missing/invalid price %s into free generation', value => {
    expect(estimateGenerationCost({ ...flat, flatCny: value as number | null }, 'image', 1).available).toBe(false);
  });
  it.each([0, -1, 1.5, Infinity])('rejects invalid count %s', count => {
    expect(estimateGenerationCost(flat, 'image', count).available).toBe(false);
  });
  it('keeps low prices visibly nonzero', () => {
    expect(formatEstimatedCny(0.00001)).toBe('< ¥0.0001');
    expect(formatEstimatedCny(0.001)).toBe('¥0.001');
    expect(formatEstimatedCny(0)).toBe('¥0.00');
  });
});
