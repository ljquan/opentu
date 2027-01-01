## Context
The application already resolves a model reference to a provider profile and binding before sending text, image, video, or audio requests. Tuzi endpoint discovery and image request-ID recovery also exist, but the default base URL remains `https://api.tu-zi.com/v1` and generic network failover is intentionally disabled to avoid duplicate paid submissions.

## Goals / Non-Goals
- Goals: prioritize `https://apihk.tu-zi.com` for domestic models on Tuzi profiles; preserve protocol-specific paths; fail over safely; keep custom providers unchanged.
- Non-Goals: changing model APIs, adding a new settings field, replaying ambiguous generation POSTs, or forcing arbitrary third-party profiles through Tuzi.

## Decisions
- Domestic classification is centralized and deterministic. It uses known domestic vendor/model families (Doubao/Seedream/Seedance, Kling, Vidu, MiniMax, Qwen/Wan, Hunyuan, GLM, StepFun, DeepSeek, and HappyHorse) and can be extended without changing transport code.
- The acceleration origin is normalized to `https://apihk.tu-zi.com`; existing binding `baseUrlStrategy` values still decide whether `/v1` is trimmed or ensured.
- The invocation planner changes the transient provider context base URL only when the selected model is domestic and the selected profile is Tuzi-compatible. Stored profile settings remain untouched.
- Transport fallback is safe by construction: GET/HEAD requests can try trusted endpoints after an ambiguous network failure; mutating requests may switch only after a response explicitly reports `X-Tuzi-Request-Accepted: false` and `X-Tuzi-Request-Retryable: true`, or after the gateway returns the known pre-admission `not_admitted` error. A lost response with unknown acceptance remains on the existing recovery path.
- Fallback candidates preserve the requested version suffix and are deduplicated. The accelerated endpoint is excluded when already used as the primary target.

## Risks / Trade-offs
- A newly released domestic model with an unrecognized ID pattern will keep its saved route until the classifier is updated.
- Video/audio providers that do not emit explicit retryability headers will not be auto-replayed after an ambiguous POST; this prevents duplicate charges at the cost of requiring manual recovery.
- Endpoint health can change between a read-only probe and a generation request, so failover remains response-driven rather than pretending a probe guarantees availability.

## Migration Plan
No data migration is required. Existing saved profiles and task snapshots continue to resolve their original profile and binding. The acceleration URL is derived at invocation time and can be rolled back by removing the transient override and endpoint allowlist entry.

## Open Questions
- None for the approved safe-failover scope.
