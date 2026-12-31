import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGenerationEstimateRequest,
  fetchGenerationEstimate,
  generationEstimateUrl,
} from '../gateway-generation-estimate';
import type { ParsedGenerationParams } from '../ai-input-parser';
const input = {
  kind: 'video' as const,
  request_count: 2,
  body: { model: 'test-video' },
  input_image_count: 0,
  has_input_video: false,
};
afterEach(() => vi.unstubAllGlobals());
describe('gateway generation quote', () => {
  it('sends credentials only to the generation provider with no redirects or cookies', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            available: true,
            model: 'test-video',
            request_count: 2,
            amount_cny: 1.5,
          },
        }),
      });
    vi.stubGlobal('fetch', fetch);
    const quote = await fetchGenerationEstimate(
      'https://provider.example/v1',
      'test-key',
      input,
      new AbortController().signal
    );
    expect(quote?.amount_cny).toBe(1.5);
    expect(fetch).toHaveBeenCalledWith(
      'https://provider.example/api/pricing/estimate',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        headers: expect.objectContaining({ Authorization: 'Bearer test-key' }),
      })
    );
  });
  it('falls back only when the endpoint is absent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ status: 404, ok: false })
    );
    expect(
      await fetchGenerationEstimate(
        'https://provider.example',
        'key',
        input,
        new AbortController().signal
      )
    ).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ status: 401, ok: false })
    );
    await expect(
      fetchGenerationEstimate(
        'https://provider.example',
        'key',
        input,
        new AbortController().signal
      )
    ).rejects.toThrow();
  });
  it.each([-1, NaN, Infinity, undefined])(
    'rejects an invalid amount %s',
    async (amount) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue({
            ok: true,
            json: async () => ({
              success: true,
              data: {
                available: true,
                model: 'test-video',
                request_count: 2,
                amount_cny: amount,
              },
            }),
          })
      );
      await expect(
        fetchGenerationEstimate(
          'https://provider.example',
          'key',
          input,
          new AbortController().signal
        )
      ).rejects.toThrow('invalid-quote');
    }
  );
  it('does not accept a quote for a different model', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue({
          ok: true,
          json: async () => ({
            success: true,
            data: {
              available: true,
              model: 'other',
              request_count: 2,
              amount_cny: 1,
            },
          }),
        })
    );
    await expect(
      fetchGenerationEstimate(
        'https://provider.example',
        'key',
        input,
        new AbortController().signal
      )
    ).rejects.toThrow('invalid-quote');
  });
  it('retains exact Wan video parameters and count', async () => {
    const request = {
      prompt: 'A silent shot of a clay ball',
      count: 3,
      duration: '5',
      size: '720P',
      extraParams: { audio: 'false' },
    } as ParsedGenerationParams;
    const q = await buildGenerationEstimateRequest(
      'video',
      'wan3.0-video',
      request
    );
    expect(q.request_count).toBe(3);
    expect(q.body.duration).toBe(5);
    expect(q.body.resolution).toBe('720P');
  });
  it('retains exact Flare image parameters and references', async () => {
    const request = {
      prompt: 'A blue cube',
      count: 2,
      size: '1x1',
      extraParams: { resolution: '1K', quality: 'high' },
    } as ParsedGenerationParams;
    const q = await buildGenerationEstimateRequest(
      'image',
      'gpt-image-2.5-flare',
      request,
      1
    );
    expect(q.body.model).toBe('gpt-image-2.5-flare');
    expect(q.body.size).toBe('1024x1024');
    expect(q.body.quality).toBe('high');
    expect(q.input_image_count).toBe(1);
  });
  it('rejects credentials embedded in provider URLs', () => {
    expect(() =>
      generationEstimateUrl('https://user:pass@example.com')
    ).toThrow();
  });
  it('reuses the Seedream generation adapter when building an image quote', async () => {
    const request = {
      prompt: 'A blue cube',
      count: 1,
      size: '1x1',
      extraParams: { seedream_quality: '2k' },
    } as ParsedGenerationParams;
    const q = await buildGenerationEstimateRequest(
      'image',
      'doubao-seedream-4-5-251128',
      request,
      0,
      false,
      'openai.image.seedream-json'
    );
    expect(q.body).toMatchObject({
      model: 'doubao-seedream-4-5-251128',
      prompt: 'A blue cube',
      size: '2048x2048',
      response_format: 'b64_json',
    });
  });

  it('builds a Seedream Flash quote body with its native size tier', async () => {
    const request = {
      prompt: 'A blue cube',
      count: 1,
      size: '1K',
      extraParams: { output_format: 'png' },
    } as ParsedGenerationParams;
    const q = await buildGenerationEstimateRequest(
      'image',
      'doubao-seedream-5-0-flash-260915',
      request,
      0,
      false,
      'tuzi.image.seedream-flash-json'
    );
    expect(q.body).toMatchObject({
      model: 'doubao-seedream-5-0-flash-260915',
      size: '1K',
      output_format: 'png',
    });
  });
  it('does not substitute Tuzi bodies for an incompatible selected protocol', async () => {
    const request = {
      prompt: 'A blue cube',
      count: 1,
      size: '1x1',
    } as ParsedGenerationParams;
    await expect(
      buildGenerationEstimateRequest(
        'image',
        'gpt-image-2',
        request,
        0,
        false,
        'google.generate-content.image-inline'
      )
    ).rejects.toThrow('unsupported_request_format');
  });
  it('rejects unknown video adapters instead of sending an invented body', async () => {
    const request = {
      prompt: 'A silent shot',
      count: 1,
      duration: '5',
    } as ParsedGenerationParams;
    await expect(
      buildGenerationEstimateRequest('video', 'unknown-video', request)
    ).rejects.toThrow('unsupported_request_format');
  });
});
