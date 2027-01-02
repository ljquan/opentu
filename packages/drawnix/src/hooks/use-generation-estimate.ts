import { useEffect, useState } from 'react';
import type { ParsedGenerationParams } from '../utils/ai-input-parser';
import {
  buildGenerationEstimateRequest,
  fetchGenerationEstimate,
  type GatewayEstimate,
} from '../utils/gateway-generation-estimate';

interface Inputs {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  kind: 'image' | 'video';
  request?: ParsedGenerationParams;
  inputImageCount: number;
  hasInputVideo: boolean;
  revision: number;
  requestSchema?: string;
}

export function useGenerationEstimate(inputs: Inputs) {
  // Memory only: an account, route, or parameter change invalidates old amounts
  // synchronously during render, before effects or pending responses can run.
  const key = JSON.stringify(inputs);
  const [state, setState] = useState<{
    key: string;
    quote?: GatewayEstimate;
    fallback?: boolean;
    failed?: boolean;
    reason?: string;
  }>();
  useEffect(() => {
    const request = inputs.request;
    if (!inputs.enabled || !request) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setState({ key, failed: true });
    }, 15_000);
    const debounce = window.setTimeout(async () => {
      try {
        const body = await buildGenerationEstimateRequest(
          inputs.kind,
          inputs.model,
          request,
          inputs.inputImageCount,
          inputs.hasInputVideo,
          inputs.requestSchema
        );
        if (controller.signal.aborted) return;
        const quote = await fetchGenerationEstimate(
          inputs.baseUrl,
          inputs.apiKey,
          body,
          controller.signal
        );
        if (!controller.signal.aborted)
          setState({ key, ...(quote ? { quote } : { fallback: true }) });
      } catch (error) {
        if (!controller.signal.aborted)
          setState({
            key,
            failed: true,
            reason:
              error instanceof Error &&
              error.message === 'unsupported_request_format'
                ? error.message
                : 'quote_failed',
          });
      } finally {
        window.clearTimeout(timeout);
      }
    }, 350);
    return () => {
      window.clearTimeout(timeout);
      window.clearTimeout(debounce);
      controller.abort();
    };
    // key contains every input; fresh object identities must not restart requests.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.key === key ? state : undefined;
}
