# Validation — 2026-11-30

## Interface evidence

- Tuzi public model listing: https://api.tu-zi.com/api/pricing (both exact model IDs checked on this date).
- Tuzi published provider guide: https://api.tu-zi.com/docs/providers/qwen/image (retrieved through official documentation MCP).
- Alibaba request and constraint reference: https://help.aliyun.com/zh/model-studio/wan-image-generation-and-editing-api-reference.
- Tuzi model descriptions specify `/v1/images/generations`, `input.messages` for references, and nested `parameters`, unlike the original Alibaba endpoint.

## Live verification

User explicitly authorized using a supplied token. The token was supplied through a process environment variable only; it is absent from source, saved reports and generated assets. Four paid submissions were made through `wanImageAdapter.generateImage` and the real provider transport, without automatic retries. Each returned one downloadable PNG, decoded locally as 1024×1024.

| Model | Scenario | HTTP | Duration (including download) | Bytes |
| --- | --- | --- | --- | --- |
| wan2.7-image | Text generation | 200 | 5.8 s | 1464505 |
| wan2.7-image | Reference edit | 200 | 9.2 s | 1590836 |
| wan2.7-image-pro | Text generation | 200 | 11.5 s | 1439112 |
| wan2.7-image-pro | Reference edit | 200 | 9.5 s | 1552322 |

Prompt: a blue ceramic teapot on a cream background. Edit: change it to red while preserving shape and background. Both edited outputs were visually inspected and show a red teapot on a cream background. Each edit used the corresponding generated image URL. Parameters: 1K, n=1, watermark=false, thinking_mode=false for text generation.

Local outputs: `/tmp/opentu-wan-live/`; sanitized report: `/tmp/opentu-wan-live/report.json`. Signed image URLs are not persisted in this report.

## Automated verification

- 294 tests passed across Wan adapter, provider routing, model configuration, Flux adapter and image-routing integration suites.
- Web TypeScript check: `pnpm exec tsc -p apps/web/tsconfig.app.json --noEmit` passed.
- `git diff --check` passed.
- Wan contract tests cover both IDs, parameter UI metadata, stale cached routes, parameter nesting, reference order, ordinary/sequential count boundaries, Pro-only 4K, pixel-size validation, JSON advanced parameters, multiple outputs and failures without resubmission.
- OpenSpec CLI is not installed in this workspace; proposal/spec formatting was checked locally rather than claiming CLI validation.

## Limits of verification

Real calls covered 1K text generation and one-reference editing. 2K/4K, multiple-reference output quality, sequential output, palette and bounding-box behavior are covered by request validation tests, not paid live tests. Remote reference format/dimension limits and bbox boundaries relative to original image dimensions remain enforced by the provider. Browser UI has not been used to submit paid tasks in this validation.


## Guide-completion verification — 2026-11-30

The UI now offers landscape/portrait presets and custom width/height. Ordinary/sequential count limits are linked to mode; references/sequential mode remove 4K and normalize stale 4K UI selections to 2K. Input-parser tests cover its lowercasing of K tiers. Response format is sent explicitly at the top level. Business failures and every image item are validated; Base64 MIME comes from actual bytes.

### Extended live results

| Scenario | Model | Images | Decoded dimensions | Response format |
| --- | --- | --- | --- | --- |
| pro-2k | wan2.7-image-pro | 1 | 2048×2048 | url |
| pro-4k | wan2.7-image-pro | 1 | 4096×4096 | url |
| pro-portrait | wan2.7-image-pro | 1 | 1024×1536 | url |
| pro-sequential | wan2.7-image-pro | 2 | 1024×1024, 1024×1024 | url, url |
| standard-2k | wan2.7-image | 1 | 2048×2048 | url |
| standard-custom | wan2.7-image | 1 | 2048×1024 | url |
| standard-landscape-base64 | wan2.7-image | 1 | 1536×1024 | b64_json |
| standard-sequential | wan2.7-image | 2 | 1024×1024, 1024×1024 | url, url |

Each downloaded result was checked by signature and decoded with macOS sips. Image downloads used no API credential. Live results and response snapshots are local to `/tmp/opentu-wan-extended/`; signed URLs and Base64 bytes are excluded from this repository report. No browser paid submissions were made.

### Failure found and corrected

The first eight-case run produced one fully verified Base64 result and seven URL-mode parsing errors: URL responses include an unused empty `b64_json` string. Strict validation incorrectly treated that empty field as an image. Fixed the adapter to use a valid URL when Base64 is empty/null, added regression coverage, then verified standard 2K in one targeted request. The remaining six cases were explicitly revalidated after the fix. There were 15 paid generation submissions during this extension (8 initial + 1 diagnostic verification + 6 final), with no automatic retry of uncertain submissions. The initial seven responses were not saved, so their output dimensions were not independently validated; do not count them as passing. Later response snapshots are retained locally to permit offline diagnosis without further generation.

### Final automated checks

- 367 tests passed across parameter UI, Wan adapter/input-parser, model configuration, provider routing and image adapter integration suites.
- `pnpm exec tsc -p apps/web/tsconfig.app.json --noEmit` passed.
- `git diff --check` passed.
- New source files and change documents checked for accidental API key literals: none found.

The earlier 1K text/reference tests plus these eight extended scenarios cover the requested verification. Live testing still does not establish palette quality, bbox editing accuracy, nine-reference quality or maximum 12-image group output. Those limits are enforced by request validation; only two-image groups were tested live. OpenSpec CLI remains unavailable; the delta spec structure was checked locally.

## Release-readiness review — 2026-11-30

A production-browser check caught a further integration defect that adapter-only live tests did not cover: the MCP image tool normalized Wan native sizes to legacy aspect ratios (custom became `1x1`). Wan now bypasses that conversion in both queue and async execution, with a 2K default when size is omitted. Regression tests cover both model IDs, K tiers, pixel presets, custom controls and both execution modes.

After this correction:

- 63 tests passed across the MCP image tool and Wan adapter suites (this overlaps the earlier 367-test run; counts are not additive).
- Web TypeScript check passed.
- Production Vite build, Service Worker build and startup-bundle validation passed. Existing Sass/chunk-size warnings remain.
- Isolated Chrome against the production preview passed: select 4K, enable sequential mode and verify 4K removal/count maximum 12; disable sequential mode and verify maximum 4; select custom 2048x1024; submit; capture `parameters.size: "2048*1024"`; return a mocked URL response with empty `b64_json`; verify decoded image displayed on canvas and developing indicator cleared. No browser JavaScript errors were captured.
- Browser provider calls were intercepted and used a dummy credential. No additional paid generations were made for this review. The returned image fixture is square, so this test verifies request dimensions and result rendering, not the provider's generated dimensions (those were verified in the earlier real calls).
- Local browser script/report/screenshots: `/tmp/opentu-wan-release-ui.cjs`, `/tmp/opentu-wan-release-ui-report.json`, `/tmp/opentu-wan-release-ui.png`. Build/test logs use `/tmp/opentu-wan-release-*.log`.
- `git diff --check` passed.

Recommendation: core Wan functionality is suitable for a limited customer rollout. This is not a guarantee of zero defects or acceptance of the untested advanced scenarios listed above. Changes are local and have not been committed, released or deployed by this review. Browser coverage uses a fresh profile with Service Workers blocked; existing-user cache upgrades and cross-browser behavior were not validated here.

## PR preparation

- Combined targeted regression: 447 tests passed across 10 suites (Wan, Vidu, provider routing, model configuration, parameter UI, MCP input and download toolbar).
- Following import cleanup, 63 adapter/MCP tests passed again; all 10 opt-in paid cases were skipped without credentials. Live test files explicitly use the Node environment to avoid jsdom/native-fetch AbortSignal incompatibility.
- Changed-file lint identified an existing `@nx/enforce-module-boundaries` error on the unchanged static `@aitu/utils` import in `default-adapters.ts`; the same import exists on the base branch. New Wan code uses a dynamic import. The PR CI excludes drawnix lint; this baseline issue is not represented as a clean lint pass.
- The Vidu real-call follow-up is recorded separately in `docs/qa-tuzi-video-model-parameters.md` (2026-11-30 section).
- Final production rebuild, Service Worker rebuild, startup validation and TypeScript check passed after the dynamic-import adjustment. Production-browser mocked generation was repeated successfully with the image decoded on canvas, no developing indicator remaining and no JavaScript errors.
- Final changed-file lint: one pre-existing error (`default-adapters.ts` static utils import), 52 warnings; no newly introduced lint errors remain.
