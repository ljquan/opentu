# Change: Prioritize domestic model requests through Tuzi acceleration endpoints

## Why
Domestic models currently use the provider profile's saved base URL. The Tuzi acceleration endpoint `https://apihk.tu-zi.com` should receive first priority for domestic model requests, while temporary endpoint failures should fall back to other trusted Tuzi sites without replaying an already accepted paid request.

## What Changes
- Classify domestic models using a maintained model ID/vendor pattern allowlist covering image, video, audio, and text model families already supported by the project.
- For Tuzi-managed or Tuzi-compatible provider profiles, route domestic model invocations through `https://apihk.tu-zi.com` first.
- Keep the existing provider credentials, protocol bindings, request paths, and `/v1` normalization behavior.
- Add `apihk.tu-zi.com` to the trusted Tuzi endpoint set and use the remaining trusted endpoints as ordered fallbacks.
- Permit automatic failover only for read-only requests or responses explicitly marked as not accepted and retryable by Tuzi. Preserve request-ID recovery for ambiguous image submissions and never replay an ambiguous media POST.
- Leave non-Tuzi custom provider profiles unchanged.

## Impact
- Affected specs: `provider-routing`
- Affected code: provider routing model classification, Tuzi endpoint registry, invocation planning, provider transport failover, and focused routing/transport tests.
- No persisted settings fields, database migrations, or provider credential changes are introduced.
