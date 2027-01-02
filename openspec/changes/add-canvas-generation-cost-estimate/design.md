## Context

Canvas image and video generation share the AI input bar. Pricing is already loaded per provider profile and pricing group from that profile's configured `pricingUrl`, falling back to `<baseUrl>/api/pricing`. The service accepts Tuzi and new-api pricing response shapes. For example, the business Tuzi profile defaults to `https://business.tu-zi.com/api/pricing`, while managed Tuzi profiles use the configured Tuzi API host's `/api/pricing`. The catalog supplies model unit prices and group ratios; the app applies the profile's CNY conversion factor (Tuzi has a `0.7` fallback, other providers default to `1`).

Request parameters include model-specific image options, video duration, and generation count. A catalog unit price alone is not a per-request estimate. Some models have tiered billing, unknown output-dependent billing, or ambiguous batch semantics. The estimate therefore reflects the selected provider's pricing endpoint and local group/conversion settings, not a universal price guarantee or necessarily the final provider charge.

## Goals / Non-Goals
- Goals: provide a useful pre-submit estimate for requests whose price formula and inputs are known; clearly identify estimates and unsupported cases.
- Non-Goals: guarantee the provider's final charge, estimate token-metered prompt workflows, or infer undocumented pricing formulas.

## Decisions
- Resolve pricing using the same selected provider profile and pricing group as the generation route, from its configured pricing endpoint and local CNY conversion factor.
- Tuzi's public `/api/pricing` directory must be requested anonymously using the existing service behavior. A generation API key verifies model access separately; it does not establish the actual billing group or cash conversion rate. Unsupported billing expressions must not fall back to token or flat estimation.
- Calculate an amount only when the billing type and all required inputs are known. Initially support clear per-request image prices and per-second video prices when duration is explicit; apply count only where the request contract confirms count maps to billable units.
- Treat tiered pricing as unavailable until the selected tier can be determined from request parameters. Treat `auto` duration, output-dependent pricing, missing price data, and ambiguous count semantics as unavailable rather than guessing.
- Present the result near the submit control as an estimate with a short basis (for example, unit price × duration × count). Include the estimate's pricing source freshness when available.
- Keep estimate calculation pure and separate from submission; it must not change task creation, routing, or block generation.
- Match in-memory caches by complete pricing URL, effective request identity, group, and conversion factor. Preserve the upstream fetch timestamp when deriving another group; manual refresh bypasses both cache layers. Revalidate historical caches before estimates and ignore late responses for superseded settings.
- Add no persisted fields; use existing pricing cache and current request state.

## Risks / Trade-offs
- Provider prices can change after the local pricing cache is fetched. Tuzi endpoint data is cached for up to 24 hours and other endpoints for 5 minutes. Label values as estimates and use the existing refresh/cache lifecycle.
- A provider may charge for factors absent from the local request. Hide the numeric estimate whenever required inputs or pricing rules are uncertain.
- Batch count may mean repeated calls or multiple outputs in one call. Support only model contracts that make the billable unit clear.

## Migration Plan
No migration is needed. Existing pricing caches and generation requests remain compatible.

## Open Questions
- None for the initial scope; add further billing formulas only when their provider contract is explicit.
