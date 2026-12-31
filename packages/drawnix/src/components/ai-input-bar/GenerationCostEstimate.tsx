import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useProviderProfiles } from '../../hooks/use-provider-profiles';
import { resolveInvocationPlanFromRoute } from '../../services/provider-routing';
import { getTuziVideoComposerParams } from '../../constants/tuzi-video-models';
import { parseAIInput } from '../../utils/ai-input-parser';
import { estimateGenerationCost, formatEstimatedCny } from '../../utils/generation-cost-estimate';
import { modelPricingService, resolveProviderPricingConfig } from '../../utils/model-pricing-service';
import type { ModelRef } from '../../utils/settings-manager';
import './generation-cost-estimate.scss';
import { useGenerationEstimate } from '../../hooks/use-generation-estimate';
import { gatewayEstimateReason, gatewayEstimateAssumptions } from '../../utils/gateway-generation-estimate';

interface Props {
  type: 'image' | 'video';
  modelId: string;
  modelRef: ModelRef | null;
  params: Record<string, string>;
  count: number;
  prompt: string;
  language: string;
  inputImageCount?: number;
  hasInputVideo?: boolean;
  selectedTexts?: string[];
}

export function GenerationCostEstimate({ type, modelId, modelRef, params, count, prompt, language, inputImageCount = 0, hasInputVideo = false, selectedTexts = [] }: Props) {
  const zh = language === 'zh';
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const close = (event: PointerEvent | KeyboardEvent) => {
      const details = detailsRef.current;
      if (!details) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        details.querySelector('summary')?.focus();
      } else if (event.target instanceof Node && details.contains(event.target)) {
        return;
      }
      details.open = false;
      setExpanded(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [expanded]);
  const profiles = useProviderProfiles();
  useSyncExternalStore(
    (listener) => modelPricingService.subscribe(listener),
    () => modelPricingService.getVersion()
  );
  // Also recheck TTL while the composer is left open.
  const [clock, setClock] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setClock((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  let request: ReturnType<typeof parseAIInput> | undefined;
  let plan: ReturnType<typeof resolveInvocationPlanFromRoute> = null;
  try {
    request = parseAIInput(prompt, { texts: selectedTexts, images: [], graphics: [], videos: [], audios: [] }, {
      generationType: type, modelId, modelRef, count,
      params: type === 'video' ? getTuziVideoComposerParams(modelId, params) : params,
    });
    plan = resolveInvocationPlanFromRoute(type, request.modelRef || request.modelId);
  } catch { /* Invalid or incomplete routes must never prevent generation. */ }
  const profile = profiles.find((item) => item.id === plan?.provider.profileId);
  const config = profile ? resolveProviderPricingConfig(profile) : null;
  const profileId = profile?.id;
  const apiKey = profile?.apiKey;
  const pricingUrl = config?.pricingUrl;
  const pricingGroup = config?.pricingGroup;
  const cnyPerUsd = config?.cnyPerUsd;
  const [fetchState, setFetchState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  const forceNextFetch = useRef(false);
  useEffect(() => {
    if (!profileId || !pricingUrl || pricingGroup === undefined || cnyPerUsd === undefined) { setFetchState('ready'); return; }
    let cancelled = false;
    setFetchState('loading');
    const force = forceNextFetch.current;
    forceNextFetch.current = false;
    modelPricingService.fetchAndCache(profileId, pricingUrl, apiKey || '', pricingGroup, cnyPerUsd, { forEstimate: true, force })
      .then(() => { if (!cancelled) setFetchState('ready'); })
      .catch(() => { if (!cancelled) setFetchState('error'); });
    return () => { cancelled = true; };
  }, [profileId, pricingUrl, pricingGroup, cnyPerUsd, apiKey, clock, retry]);

  const cache = profileId && config ? modelPricingService.getEstimateCache(profileId, config, apiKey || '') : null;
  // A duration-dependent route may call a differently priced model. Wait for an explicit contract.
  const mappedModel = plan?.binding.metadata?.video?.durationToModelMap;
  const customRequest = Boolean(plan?.binding.metadata?.manualHttp);
  const price = plan && !mappedModel && !customRequest ? cache?.prices[plan.modelRef.modelId] : null;
  const gatewayEnabled = Boolean(profile?.baseUrl && apiKey && plan && request && !customRequest && !mappedModel);
  const gateway = useGenerationEstimate({ enabled: gatewayEnabled, baseUrl: profile?.baseUrl || '', apiKey: apiKey || '',
    model: plan?.modelRef.modelId || '', kind: type, request, inputImageCount, hasInputVideo, revision: clock + retry,
    requestSchema: plan?.binding.requestSchema });
  const quote = gateway?.quote;
  const pending = gatewayEnabled && !gateway;
  const localEstimate = estimateGenerationCost(
    price,
    type,
    request?.count ?? count,
    request?.duration,
    { size: request?.size, ...(request?.extraParams || {}), ...params }
  );
  const estimate = quote?.available && typeof quote.amount_cny === 'number'
    ? { available: true as const, amount: quote.amount_cny, unitPrice: quote.amount_cny / quote.request_count, requests: quote.request_count, seconds: undefined }
    : (!gatewayEnabled || gateway?.fallback) && !inputImageCount && !hasInputVideo ? localEstimate : { available: false as const, reason: 'missing-price' as const };
  const reasons = {
    'missing-price': zh ? '该模型暂无可用价格' : 'No price available for this model',
    'unsupported-billing': zh ? '按用量或复杂规则计费，需以实际结果为准' : 'Usage or complex billing depends on the result',
    'unknown-duration': zh ? '请先选择明确的视频时长' : 'Select an explicit video duration',
    'invalid-count': zh ? '生成数量尚未确定' : 'Generation count is unknown',
  };
  const unavailableReason = pending ? (zh ? '正在获取网关报价…' : 'Loading gateway quote…')
    : gateway?.failed ? gatewayEstimateReason(gateway.reason || 'quote_failed', zh)
    : quote && !quote.available ? gatewayEstimateReason(quote.reason, zh)
    : !plan ? (zh ? '请先配置模型渠道' : 'Configure a model provider first')
    : !cache ? (fetchState === 'loading' ? (zh ? '正在获取价格…' : 'Loading prices…')
      : fetchState === 'error' ? (zh ? '价格获取失败，可重试' : 'Could not load prices; retry')
      : (zh ? '当前分组暂无有效价格' : 'No valid pricing for this group'))
    : customRequest ? (zh ? '自定义请求的计费数量尚未确定' : 'Custom request billing units are unknown')
    : mappedModel ? (zh ? '当前渠道按时长切换模型，暂不支持估算' : 'Duration-based model routing is not supported')
    : !estimate.available ? reasons[estimate.reason] : '';
  const basis = quote?.available ? `${zh ? '网关报价' : 'Gateway quote'} · ${quote.request_count}${zh ? ' 次生成' : ' requests'}` : estimate.available
    ? `${estimate.tierLabel ? `${estimate.tierLabel} · ` : ''}${formatEstimatedCny(estimate.unitPrice)}${estimate.seconds === undefined ? (zh ? '/次' : '/request') : (zh ? '/秒' : '/s')} × ${estimate.seconds === undefined ? '' : `${estimate.seconds}${zh ? ' 秒' : ' s'} × `}${estimate.requests}${zh ? ' 次' : ' requests'}`
    : unavailableReason;
  const source = quote ? `${profile?.name || ''} · ${zh ? '计费分组' : 'Billing group'} ${quote.group || ''}${quote.estimated_at ? ` · ${new Date(quote.estimated_at * 1000).toLocaleTimeString()}` : ''}` : config && profile
    ? `${profile.name} · ${zh ? '分组' : 'Group'} ${config.pricingGroup} · ${zh ? '折算系数' : 'Conversion'} ${config.cnyPerUsd}\n${config.pricingUrl}${cache ? `\n${zh ? '价格更新' : 'Updated'}: ${new Date(cache.fetchedAt).toLocaleString()}` : ''}`
    : '';
  return (
    <details ref={detailsRef} onToggle={(event) => setExpanded(event.currentTarget.open)} className="generation-cost-estimate" data-testid="generation-cost-estimate">
      <summary>
        <span className="generation-cost-estimate__summary" aria-live="polite">
          {estimate.available ? (
            <><span className="generation-cost-estimate__label">{quote?.assumptions?.includes('gpt_image_2_family_estimate') ? (zh ? '粗估' : 'Approx.') : (zh ? '预估' : 'Est.')}</span><strong>{formatEstimatedCny(estimate.amount)}</strong></>
          ) : (
            <><span className="generation-cost-estimate__status-icon" aria-hidden="true">¥</span><span>{pending || (!gatewayEnabled && !cache && plan && fetchState === 'loading') ? (zh ? '估价中' : 'Loading') : (zh ? '待估价' : 'Unknown')}</span></>
          )}
        </span>
        <span className="generation-cost-estimate__info" aria-hidden="true">⌄</span>
      </summary>
      {expanded && <div className="generation-cost-estimate__details">
        <strong className="generation-cost-estimate__title">{zh ? '本次生成费用预估' : 'Estimated generation cost'}</strong>
        <div className="generation-cost-estimate__amount">
          {estimate.available ? formatEstimatedCny(estimate.amount) : (zh ? '暂无法估算' : 'Unavailable')}
        </div>
        <div>{basis}</div>
        {quote?.available && <div>{gatewayEstimateAssumptions(quote.assumptions, zh)}</div>}
        {source && <div className="generation-cost-estimate__source">{source}</div>}
        <div>{zh ? '按当前价格和生成参数估算；实际输出用量、渠道调整和重试可能影响最终扣费。' : 'Based on provider group and conversion settings. Final billing, retries and additional processing may differ.'}</div>
        <button type="button" onClick={() => { forceNextFetch.current = true; if (profileId) modelPricingService.removeCache(profileId); setRetry((value) => value + 1); }}>{zh ? '刷新价格' : 'Refresh prices'}</button>
      </div>}
    </details>
  );
}
