// @vitest-environment node
/** Explicit opt-in only: sends four paid requests, never retried automatically. */
import { expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { wanImageAdapter } from '../model-adapters/wan-image-adapter';
import { WAN_IMAGE_MODEL_IDS } from '../../constants/wan-image';

it.skipIf(!process.env.WAN_LIVE_API_KEY)(
  'verifies both Wan models through real generation and reference editing',
  async () => {
    vi.stubGlobal('Image', undefined);
    const outputDir = process.env.WAN_LIVE_OUTPUT_DIR || '/tmp/opentu-wan-live';
    mkdirSync(outputDir, { recursive: true });
    const report: unknown[] = [];
    try {
      for (const model of WAN_IMAGE_MODEL_IDS) {
        let reference: string | undefined;
        for (const mode of ['generation', 'edit']) {
          const started = Date.now();
          let httpStatus = 0;
          const result = await wanImageAdapter.generateImage(
            {
              baseUrl: 'https://api.tu-zi.com/v1',
              apiKey: process.env.WAN_LIVE_API_KEY!,
              operation: 'image',
              signal: AbortSignal.timeout(240000),
              onResponse: async (response) => {
                httpStatus = response.status;
              },
            },
            {
              model,
              prompt:
                mode === 'generation'
                  ? 'A simple blue ceramic teapot on a plain cream background, clean product photography, one object, no text.'
                  : 'Change the blue teapot to red. Keep its shape, composition and cream background unchanged.',
              referenceImages: reference ? [reference] : undefined,
              params: {
                size: '1K',
                n: 1,
                thinking_mode: false,
                watermark: false,
              },
            }
          );
          expect(result.urls).toHaveLength(1);
          const imageResponse = await fetch(result.url);
          expect(imageResponse.ok).toBe(true);
          const bytes = new Uint8Array(await imageResponse.arrayBuffer());
          expect(bytes.length).toBeGreaterThan(1000);
          writeFileSync(`${outputDir}/${model}-${mode}.png`, bytes);
          reference = result.url;
          const entry = {
            model,
            mode,
            httpStatus,
            count: result.urls?.length,
            bytes: bytes.length,
            elapsedMs: Date.now() - started,
          };
          report.push(entry);
          writeFileSync(
            `${outputDir}/report.json`,
            JSON.stringify(report, null, 2)
          );
          console.log('WAN_LIVE_RESULT', JSON.stringify(entry));
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
  },
  1000000
);
