// @vitest-environment node
/** Paid integration tests: explicit environment opt-in, one submission per case. */
import { expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { wanImageAdapter } from '../model-adapters/wan-image-adapter';
import type { ImageGenerationRequest } from '../model-adapters/types';

const cases: Array<{
  id: string;
  model: string;
  params: Record<string, unknown>;
  expected: [number, number];
  prompt?: string;
}> = [
  {
    id: 'standard-2k',
    model: 'wan2.7-image',
    params: { size: '2K' },
    expected: [2048, 2048],
  },
  {
    id: 'pro-2k',
    model: 'wan2.7-image-pro',
    params: { size: '2K' },
    expected: [2048, 2048],
  },
  {
    id: 'pro-4k',
    model: 'wan2.7-image-pro',
    params: { size: '4K' },
    expected: [4096, 4096],
  },
  {
    id: 'standard-landscape-base64',
    model: 'wan2.7-image',
    params: { size: '1536x1024', response_format: 'b64_json' },
    expected: [1536, 1024],
  },
  {
    id: 'pro-portrait',
    model: 'wan2.7-image-pro',
    params: { size: '1024x1536' },
    expected: [1024, 1536],
  },
  {
    id: 'standard-sequential',
    model: 'wan2.7-image',
    params: { size: '1K', n: 2, enable_sequential: true },
    expected: [1024, 1024],
    prompt:
      'Generate exactly two separate images of the same blue ceramic teapot on a cream background. Image one: front view. Image two: side view. Each output must be one standalone image, not a collage.',
  },
  {
    id: 'pro-sequential',
    model: 'wan2.7-image-pro',
    params: { size: '1K', n: 2, enable_sequential: true },
    expected: [1024, 1024],
    prompt:
      'Generate exactly two separate images of the same blue ceramic teapot on a cream background. Image one: front view. Image two: side view. Each output must be one standalone image, not a collage.',
  },
  {
    id: 'standard-custom',
    model: 'wan2.7-image',
    params: { size: 'custom', custom_size: '2048x1024' },
    expected: [2048, 1024],
  },
];
const selectedCases = process.env.WAN_LIVE_CASES?.split(',');
for (const entry of cases) {
  it.skipIf(
    !process.env.WAN_LIVE_API_KEY ||
      (selectedCases && !selectedCases.includes(entry.id))
  )(
    `live Wan ${entry.id}`,
    async () => {
      vi.stubGlobal('Image', undefined);
      const outputDir =
        process.env.WAN_LIVE_OUTPUT_DIR || '/tmp/opentu-wan-extended';
      mkdirSync(outputDir, { recursive: true });
      const started = Date.now();
      let httpStatus = 0;
      try {
        const request: ImageGenerationRequest = {
          model: entry.model,
          prompt:
            entry.prompt ||
            'A simple blue ceramic teapot on a plain cream background, clean product photography, one object, no text.',
          params: {
            n: 1,
            response_format: 'url',
            thinking_mode: false,
            watermark: false,
            ...entry.params,
          },
        };
        const result = await wanImageAdapter.generateImage(
          {
            baseUrl: 'https://api.tu-zi.com/v1',
            apiKey: process.env.WAN_LIVE_API_KEY!,
            operation: 'image',
            signal: AbortSignal.timeout(240000),
            onResponse: async (response) => {
              httpStatus = response.status;
              writeFileSync(`${outputDir}/${entry.id}-response.json`, await response.clone().text());
            },
          },
          request
        );
        const urls = result.urls || [result.url];
        const outputs: unknown[] = [];
        for (const [index, url] of urls.entries()) {
          // No authentication header is used to download generated image assets.
          const response = await fetch(url);
          expect(response.ok).toBe(true);
          const bytes = Buffer.from(await response.arrayBuffer());
          const format = bytes
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            ? 'png'
            : bytes[0] === 255 && bytes[1] === 216
            ? 'jpg'
            : bytes.toString('ascii', 8, 12) === 'WEBP'
            ? 'webp'
            : null;
          expect(format).not.toBeNull();
          const filename = `${outputDir}/${entry.id}-${index}.${format}`;
          writeFileSync(filename, bytes);
          const dimensions = execFileSync(
            '/usr/bin/sips',
            ['-g', 'pixelWidth', '-g', 'pixelHeight', filename],
            { encoding: 'utf8' }
          );
          const width = Number(/pixelWidth:\s*(\d+)/.exec(dimensions)?.[1]);
          const height = Number(/pixelHeight:\s*(\d+)/.exec(dimensions)?.[1]);
          outputs.push({ width, height, format, bytes: bytes.length });
        }
        const raw = result.raw as {
          data: Array<{ url?: string; b64_json?: string }>;
        };
        const report = {
          id: entry.id,
          model: entry.model,
          params: request.params,
          httpStatus,
          elapsedMs: Date.now() - started,
          returnedFormats: raw.data.map((item) =>
            item.b64_json ? 'b64_json' : 'url'
          ),
          outputs,
        };
        writeFileSync(
          `${outputDir}/${entry.id}.json`,
          JSON.stringify(report, null, 2)
        );
        console.log('WAN_EXTENDED_RESULT', JSON.stringify(report));
        expect(urls.length).toBeGreaterThan(0);
        expect(urls.length).toBeLessThanOrEqual(Number(request.params!.n));
        if (entry.params.response_format === 'b64_json')
          expect(raw.data.every((item) => !!item.b64_json)).toBe(true);
        for (const output of outputs as Array<{
          width: number;
          height: number;
        }>) {
          // The provider documents small rounding differences for custom dimensions.
          expect(
            Math.abs(output.width - entry.expected[0])
          ).toBeLessThanOrEqual(32);
          expect(
            Math.abs(output.height - entry.expected[1])
          ).toBeLessThanOrEqual(32);
        }
      } finally {
        vi.unstubAllGlobals();
      }
    },
    300000
  );
}
