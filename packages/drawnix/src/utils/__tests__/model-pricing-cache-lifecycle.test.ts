import { afterEach, describe, expect, it, vi } from 'vitest';
import { providerPricingCacheSettings } from '../settings-manager';
import { modelPricingService, TUZI_PRICING_CACHE_TTL_MS } from '../model-pricing-service';
vi.mock('../settings-manager', () => ({ providerPricingCacheSettings: { get: () => [], update: async () => undefined } }));
const response = (price: number) => ({ success: true, group_ratio: { default: 1, vip: 1 }, data: [{ model_name: 'image-model', quota_type: 0, model_price: price }] });
describe('pricing cache lifecycle', () => {
 afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
 it('manual refresh obtains new upstream prices and does not renew the timestamp of old prices', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-30T00:00:00Z'));
  const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => response(1) }).mockResolvedValue({ ok: true, json: async () => response(9) });
  vi.stubGlobal('fetch', fetchMock);
  const args = ['review-refresh', 'https://api.tu-zi.com/api/pricing?review-refresh', '', 'default', 1] as const;
  await modelPricingService.fetchAndCache(...args, { forEstimate: true });
  vi.setSystemTime(new Date('2026-12-30T01:00:00Z'));
  modelPricingService.removeCache(args[0]);
  const refreshed = await modelPricingService.fetchAndCache(...args, { forEstimate: true, force: true });
  expect({ calls: fetchMock.mock.calls.length, price: refreshed.prices['image-model'].flatCny }).toEqual({ calls: 2, price: 9 });
 });
 it('changing a private provider credential invalidates price cache for estimates', async () => {
  const fetchMock = vi.fn().mockImplementation(async (_url, options) => ({ ok: true, json: async () => response(options.headers.Authorization === 'Bearer account-a' ? 1 : 9) }));
  vi.stubGlobal('fetch', fetchMock);
  const url = 'https://review.example/api/pricing';
  await modelPricingService.fetchAndCache('review-credential', url, 'account-a', 'default', 1, { forEstimate: true });
  const changed = await modelPricingService.fetchAndCache('review-credential', url, 'account-b', 'default', 1, { forEstimate: true });
  expect({ calls: fetchMock.mock.calls.length, price: changed.prices['image-model'].flatCny }).toEqual({ calls: 2, price: 9 });
 });
 it('changing a group preserves upstream freshness instead of extending it by another TTL', async () => {
  vi.useFakeTimers(); const initial = Date.parse('2026-12-30T00:00:00Z'); vi.setSystemTime(initial);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => response(1) }));
  const url = 'https://api.tu-zi.com/api/pricing?review-ttl';
  await modelPricingService.fetchAndCache('review-ttl', url, '', 'default', 1, { forEstimate: true });
  vi.setSystemTime(initial + TUZI_PRICING_CACHE_TTL_MS - 1000);
  await modelPricingService.fetchAndCache('review-ttl', url, '', 'vip', 1, { forEstimate: true });
  vi.setSystemTime(initial + TUZI_PRICING_CACHE_TTL_MS + 1000);
  expect(modelPricingService.getEstimateCache('review-ttl', { pricingUrl: url, pricingGroup: 'vip', cnyPerUsd: 1 })).toBeNull();
 });
 it('rejects the old credential immediately without persisting request identities', async () => {
  const persist = vi.spyOn(providerPricingCacheSettings, 'update');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => response(1) }));
  const config = { pricingUrl: 'https://identity.example/api/pricing', pricingGroup: 'default', cnyPerUsd: 1 };
  await modelPricingService.fetchAndCache('identity', config.pricingUrl, 'private-test-credential', 'default', 1);
  expect(modelPricingService.getEstimateCache('identity', config, 'private-test-credential')).not.toBeNull();
  expect(modelPricingService.getEstimateCache('identity', config, 'changed-credential')).toBeNull();
  expect(JSON.stringify(persist.mock.calls)).not.toContain('private-test-credential');
 });
 it('keeps the latest account price when the previous request finishes late', async () => {
  let finishOld: (value: unknown) => void = () => { throw new Error('request not started'); };
  vi.stubGlobal('fetch', vi.fn()
    .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
    .mockResolvedValue({ ok: true, json: async () => response(9) }));
  const url = 'https://race.example/api/pricing';
  const old = modelPricingService.fetchAndCache('race', url, 'account-a', 'default', 1);
  await modelPricingService.fetchAndCache('race', url, 'account-b', 'default', 1);
  finishOld({ ok: true, json: async () => response(1) });
  await old;
  expect(modelPricingService.getEstimateCache('race', { pricingUrl: url, pricingGroup: 'default', cnyPerUsd: 1 }, 'account-b')?.prices['image-model'].flatCny).toBe(9);
 });
 it('continues sharing the public Tuzi catalog when generation credentials change', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => response(1) });
  vi.stubGlobal('fetch', fetchMock);
  const url = 'https://api.tu-zi.com/api/pricing?public-identity';
  const first = await modelPricingService.fetchAndCache('public-identity', url, 'account-a', 'default', 1);
  const second = await modelPricingService.fetchAndCache('public-identity', url, 'account-b', 'default', 1);
  expect(second).toBe(first);
  expect(fetchMock).toHaveBeenCalledTimes(1);
 });

 it('does not let a same-context cache hit cancel a forced refresh', async () => {
  let finishRefresh: (value: unknown) => void = () => { throw new Error('refresh not started'); };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => response(1) })
    .mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
  vi.stubGlobal('fetch', fetchMock);
  const url = 'https://refresh-race.example/api/pricing';
  await modelPricingService.fetchAndCache('refresh-race', url, 'key', 'default', 1);
  const refreshing = modelPricingService.fetchAndCache('refresh-race', url, 'key', 'default', 1, { force: true });
  const oldCacheHit = await modelPricingService.fetchAndCache('refresh-race', url, 'key', 'default', 1);
  expect(oldCacheHit.prices['image-model'].flatCny).toBe(1);
  finishRefresh({ ok: true, json: async () => response(9) });
  await refreshing;
  expect(modelPricingService.getEstimateCache('refresh-race', { pricingUrl: url, pricingGroup: 'default', cnyPerUsd: 1 }, 'key')?.prices['image-model'].flatCny).toBe(9);
 });

});
