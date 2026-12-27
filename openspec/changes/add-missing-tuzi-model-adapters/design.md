# Design: Tuzi Seedance 2.6 and Muse Image 2.0

## Context

Two Seedance 2.6 IDs are served via the async `/v1/videos` endpoint. The pricing page quickstart presents a Seedance 2 content JSON request. Existing Seedance 2 dispatch recognizes only explicit 2.0 and 2.5 IDs, and its capability selector contains only those versions. Pricing-page edit controls are not proof that the OpenTu editor adapter is compatible.

Muse Image 2.0 advertises synchronous `/v1/images/generations` and multipart `/v1/images/edits`. Runtime endpoint discovery already classifies these paths, but no static Muse Image ID exists and generic edit hints are deliberately limited to GPT Image models.

## Decisions

- Extend the explicit Seedance 2 family with 2.6 standard and Flash IDs; do not match arbitrary future 2.x suffixes.
- Reuse the Seedance 2 JSON adapter only after confirming version-specific request controls through each model's read-only quickstart/test form. Keep separate capability entries if standard and Flash differ.
- Add exact Muse Image static identity and repair stale runtime discovery metadata similarly to other curated model exceptions.
- Add exact-model Tuzi image bindings for generation and edit rather than widening the generic edit allowlist.
- Reuse existing image response normalization and edit file/mask transport only after an adapter-level test demonstrates the exact model follows both paths.
- No schema migration, persisted-field addition, or billing-price copy.

## Verified request contracts

Seedance 2.6 standard and Flash use the same JSON contract while retaining
separate model IDs. The implementation sends the selected ID unchanged.

```json
{
  "model": "doubao-seedance-2-6-261215",
  "content": [{ "type": "text", "text": "A paper kite" }],
  "generate_audio": true,
  "ratio": "16:9",
  "duration": 8,
  "watermark": false,
  "resolution": "720p"
}
```

The Flash example uses `doubao-seedance-2-6-flash-261215` in the same body.
Both models accept 4–30 integer seconds, `16:9`, `9:16`, or `1:1`; the
application default remains 8 seconds. Standard accepts `720p` and `1080p`;
Flash accepts `480p`, `720p`, and `1080p`. One reference image is accepted.
Live requests showed that 1-second jobs are rejected and that `generate_audio`
must be true: the provider rejects muting. The UI therefore hides the audio
toggle for 2.6 and preflight rejects false values and last-frame output. Draft
fields, reference video/audio, 4K, and Seedance 2.5 output-format fields remain
unavailable.

Muse Image 2.0 generation uses JSON with `model` and `prompt`. Editing uses
multipart form data with one `image` field and an optional PNG `mask` field.
The response is normalized through the existing `openai.image.data` flow.

Mock tests verify request construction and input rejection. Live requests with
audio disabled were rejected by the provider and fully refunded. Direct API
requests for standard (1280×720) and Flash (854×480) produced 4-second MP4s.
Both downloaded files passed full H.264 and AAC decoding. Separately, one
Flash job submitted from the OpenTu canvas at 480p, 16:9 and 4 seconds
completed, populated the canvas and played through after reload. The task
list still contained one completed Flash job.

One `muse-image-2.0` text-to-image request submitted from the OpenTu canvas
completed in 12 seconds. The 1152×2048 image appeared on the canvas, opened
in the preview and loaded again after refresh with one completed image task.
Multipart editing and masking have mock coverage only.

## Risks / Trade-offs

- Pricing data does not define complete inference capability. In particular, standard 2.6 resolution metadata differs between the pricing card's billing variants and quickstart UI. Avoid declaring unsupported options.
- Generic edit binding may be discoverable while task execution still selects a generation-only adapter. Test the complete binding-to-adapter path before claiming image editing is integrated.
- Keep the change limited to the three missing model contracts; Muse Video 2.0 already has a separate established adapter.
