import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProviderPricingCache } from '../model-pricing-types';

const storage = vi.hoisted(() => ({ saved: [] as ProviderPricingCache[] }));
vi.mock('../settings-manager', () => ({ providerPricingCacheSettings: {
  get: () => structuredClone(storage.saved),
  update: async (value: ProviderPricingCache[]) => { storage.saved = structuredClone(value); },
} }));
const response = {
  success: true, group_ratio: { default: 1 },
  group_model_pricing: { default: { billing_expr: {
    'gpt-image-2.6-flare': 'v2: tier("4K", output_image_count * 0.3) : tier("2K", output_image_count * 0.228571428571) : tier("1K", output_image_count * 0.171428571429)',
  } } },
  data: [{ model_name: 'gpt-image-2.6-flare', quota_type: 1, model_ratio: 0, model_price: 0, enable_groups: ['default'] }],
};
beforeEach(() => { vi.resetModules(); storage.saved = []; });
afterEach(() => vi.unstubAllGlobals());

it('keeps request-tier prices in memory and expires their rollback-compatible disk cache', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => response }));
  const { modelPricingService } = await import('../model-pricing-service');
  await modelPricingService.fetchAndCache('profile', 'https://pricing.example.test/api/pricing', '', 'default', 0.7);
  expect(modelPricingService.getModelPrice('profile', 'gpt-image-2.6-flare')?.tieredCny?.[0])
    .toEqual({ label: '4K', perRequestCny: 0.21 });
  expect(storage.saved[0].prices).not.toHaveProperty('gpt-image-2.6-flare');
  expect(storage.saved[0].fetchedAt).toBe(0);
});

it('repairs preview caches on load while retaining compatible prices and metadata', async () => {
  const videoPrice = { inputCnyMtok: null, outputCnyMtok: null, flatCny: null, billingType: 'tiered' as const,
    tieredCny: [{ label: '720p', perSecondCny: 0.3 }] };
  storage.saved = [{
    profileId: 'profile', fetchedAt: Date.now(), groups: [],
    sourceSignature: 'source', modelEndpoints: { image: { generate: { path: '/images/generations' } } },
    prices: {
      video: videoPrice,
      image: { ...videoPrice, tieredCny: [{ label: '4K', perRequestCny: 0.21 }] },
    },
  }];
  const { modelPricingService } = await import('../model-pricing-service');
  expect(modelPricingService.getModelPrice('profile', 'image')).not.toBeNull();
  expect(storage.saved[0].prices).toEqual({ video: videoPrice });
  expect(storage.saved[0].modelEndpoints?.image.generate.path).toBe('/images/generations');
  expect(storage.saved[0].sourceSignature).toBe('source');
  // Previous releases format every persisted tier as a per-second price.
  expect(() => Object.values(storage.saved[0].prices).forEach(price =>
    price.tieredCny?.forEach(tier => tier.perSecondCny!.toFixed(2))
  )).not.toThrow();
  vi.resetModules();
  const reloaded = (await import('../model-pricing-service')).modelPricingService;
  expect(reloaded.getModelPrice('profile', 'image')).toBeNull();
  expect(reloaded.getModelPrice('profile', 'video')).toEqual(videoPrice);
});

it('refreshes expired request-tier prices after reload when startup warmup was enabled', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => response });
  vi.stubGlobal('fetch', fetcher);
  const first = (await import('../model-pricing-service')).modelPricingService;
  const url = 'https://pricing.example.test/api/pricing';
  await first.fetchAndCache('profile', url, '', 'default', 0.7, { promoteToAutoRefresh: true });
  vi.resetModules();
  const reloaded = (await import('../model-pricing-service')).modelPricingService;
  expect(reloaded.getModelPrice('profile', 'gpt-image-2.6-flare')).toBeNull();
  reloaded.warmupProfiles([{
    id: 'profile', name: 'Test provider', baseUrl: 'https://pricing.example.test/v1', apiKey: '',
    pricingUrl: url, pricingGroup: 'default', cnyPerUsd: 0.7,
  } as Parameters<typeof reloaded.warmupProfiles>[0][number]]);
  await vi.waitFor(() => expect(reloaded.getModelPrice('profile', 'gpt-image-2.6-flare')?.tieredCny?.[0].perRequestCny).toBe(0.21));
  expect(fetcher).toHaveBeenCalledTimes(2);
});
