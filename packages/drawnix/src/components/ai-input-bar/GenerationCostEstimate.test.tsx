import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GenerationCostEstimate } from './GenerationCostEstimate';
import { fetchGenerationEstimate } from '../../utils/gateway-generation-estimate';
import { modelPricingService } from '../../utils/model-pricing-service';
import type { NewApiPricingApiResponse } from '../../utils/model-pricing-types';

const state = vi.hoisted(() => ({
  profiles: [{ id: 'estimate-ui', name: '测试渠道', baseUrl: 'https://example.com/v1', apiKey: 'test-only', pricingGroup: 'default', cnyPerUsd: 0.7 }],
}));
vi.mock('../../hooks/use-provider-profiles', () => ({ useProviderProfiles: () => state.profiles }));
vi.mock('../../utils/settings-manager', () => ({ providerPricingCacheSettings: { get: () => [], update: async () => undefined } }));
vi.mock('../../services/provider-routing', () => ({ resolveInvocationPlanFromRoute: (_type: string, ref: { profileId: string; modelId: string }) => ({ provider: { profileId: ref.profileId }, modelRef: ref, binding: {} }) }));
vi.mock('../../utils/ai-input-parser', () => ({ parseAIInput: (_prompt: string, _selection: unknown, options: { params: { duration?: string } }) => ({ ...options, duration: options.params.duration }) }));
vi.mock('../../utils/gateway-generation-estimate', async (original) => ({ ...await original<typeof import('../../utils/gateway-generation-estimate')>(), buildGenerationEstimateRequest: vi.fn(async (kind, model, request) => ({ kind, body: { model }, request_count: request.count })), fetchGenerationEstimate: vi.fn(async () => null) }));
vi.mock('../../constants/tuzi-video-models', () => ({ getTuziVideoComposerParams: (_id: string, params: unknown) => params }));

const response: NewApiPricingApiResponse = { success: true, group_ratio: { default: 1, vip: 2 }, data: [
  { model_name: 'flat-image', quota_type: 0, model_price: 0.014285714286, enable_groups: ['default', 'vip'] },
  { model_name: 'seconds-video', quota_type: 2, model_price: 0.9, enable_groups: ['default', 'vip'] },
  { model_name: 'tiered-video', quota_type: 2, model_price: 0.9, enable_groups: ['default'], task_per_second_pricing: { variants: [] } },
] };
const props = { type: 'image' as const, modelId: 'flat-image', modelRef: { profileId: 'estimate-ui', modelId: 'flat-image' }, params: {}, count: 1, prompt: 'rabbit', language: 'zh' };
function mockPrices() {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => response }));
}
afterEach(() => {
  cleanup();
  vi.mocked(fetchGenerationEstimate).mockReset().mockResolvedValue(null);
  vi.unstubAllGlobals();
  modelPricingService.removeCache('estimate-ui');
  state.profiles[0].pricingGroup = 'default';
  state.profiles[0].baseUrl = 'https://example.com/v1';
  state.profiles[0].apiKey = 'test-only';
});

describe('GenerationCostEstimate', () => {
  it('updates count and group without blocking the composer', async () => {
    mockPrices();
    const view = render(<GenerationCostEstimate {...props} />);
    await waitFor(() => expect(screen.getByText('¥0.01')).toBeTruthy());
    view.rerender(<GenerationCostEstimate {...props} count={4} />);
    await waitFor(() => expect(screen.getByText('¥0.04')).toBeTruthy());
    state.profiles[0].pricingGroup = 'vip';
    view.rerender(<GenerationCostEstimate {...props} count={4} />);
    // The previous group's numeric estimate must disappear immediately.
    expect(screen.queryByText('¥0.04')).toBeNull();
    await waitFor(() => expect(screen.getByText('¥0.08')).toBeTruthy());
  });
  it('updates duration and removes the numeric price for automatic or tiered billing', async () => {
    mockPrices();
    const videoProps = { ...props, type: 'video' as const, modelId: 'seconds-video', modelRef: { ...props.modelRef, modelId: 'seconds-video' }, params: { duration: '5' } };
    const view = render(<GenerationCostEstimate {...videoProps} />);
    await waitFor(() => expect(screen.getByText('¥3.15')).toBeTruthy());
    view.rerender(<GenerationCostEstimate {...videoProps} params={{ duration: '10' }} />);
    await waitFor(() => expect(screen.getByText('¥6.30')).toBeTruthy());
    view.rerender(<GenerationCostEstimate {...videoProps} params={{ duration: 'auto' }} />);
    await waitFor(() => expect(screen.getByText('待估价')).toBeTruthy());
    expect(screen.queryByText('¥6.30')).toBeNull();
    view.rerender(<GenerationCostEstimate {...videoProps} modelRef={{ ...props.modelRef, modelId: 'tiered-video' }} />);
    await waitFor(() => expect(screen.getByText('待估价')).toBeTruthy());
  });
  it('shows failure without a fabricated zero price', async () => {
    vi.mocked(fetchGenerationEstimate).mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    // Unique source avoids the shared successful catalog cache.
    state.profiles[0].baseUrl = 'https://offline.example.com/v1';
    render(<GenerationCostEstimate {...props} />);
    await waitFor(() => expect(screen.getByText('待估价')).toBeTruthy());
    const details = screen.getByTestId('generation-cost-estimate');
    details.setAttribute('open', '');
    fireEvent(details, new Event('toggle'));
    await waitFor(() => expect(screen.getByText('报价获取失败，可重试')).toBeTruthy());
    expect(screen.queryByText('¥0.00')).toBeNull();
    state.profiles[0].baseUrl = 'https://example.com/v1';
  });
  it('fetches a new price when the refresh button is clicked', async () => {
    state.profiles[0].baseUrl = 'https://refresh-ui.example/v1';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => response })
      .mockResolvedValue({ ok: true, json: async () => ({ ...response, data: [{ model_name: 'flat-image', quota_type: 0, model_price: 1 }] }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<GenerationCostEstimate {...props} />);
    await waitFor(() => expect(screen.getByText('¥0.01')).toBeTruthy());
    const details = screen.getByTestId('generation-cost-estimate');
    details.setAttribute('open', '');
    fireEvent(details, new Event('toggle'));
    fireEvent.click(await screen.findByText('刷新价格'));
    await waitFor(() => expect(screen.getAllByText('¥0.70')).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('hides the previous account estimate immediately after credentials change', async () => {
    state.profiles[0].baseUrl = 'https://credential-ui.example/v1';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => response })
      .mockResolvedValue({ ok: true, json: async () => ({ ...response, data: [{ model_name: 'flat-image', quota_type: 0, model_price: 1 }] }) });
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<GenerationCostEstimate {...props} />);
    await waitFor(() => expect(screen.getByText('¥0.01')).toBeTruthy());
    state.profiles[0].apiKey = 'changed-test-key';
    view.rerender(<GenerationCostEstimate {...props} />);
    expect(screen.queryByText('¥0.01')).toBeNull();
    await waitFor(() => expect(screen.getByText('¥0.70')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the authenticated gateway quote and removes it on a model change', async () => {
    mockPrices();
    vi.mocked(fetchGenerationEstimate).mockResolvedValue({ available:true, model:'flat-image', request_count:1, amount_cny:0.1234, group:'actual-token-group', assumptions: ['gpt_image_2_family_estimate'] });
    const view=render(<GenerationCostEstimate {...props} />);
    await waitFor(()=>expect(screen.getByText('¥0.1234')).toBeTruthy());
    expect(screen.getByText('粗估')).toBeTruthy();
    vi.mocked(fetchGenerationEstimate).mockResolvedValue({ available:false, model:'unknown', request_count:1, reason:'image_usage_required' });
    view.rerender(<GenerationCostEstimate {...props} modelRef={{...props.modelRef,modelId:'unknown'}} />);
    expect(screen.queryByText('¥0.1234')).toBeNull();
    await waitFor(()=>expect(screen.getByText('待估价')).toBeTruthy());
    const details=screen.getByTestId('generation-cost-estimate');
    details.setAttribute('open',''); fireEvent(details,new Event('toggle'));
    await waitFor(()=>expect(screen.getByText('该模型的图片用量规则尚未确认')).toBeTruthy());
  });

});
