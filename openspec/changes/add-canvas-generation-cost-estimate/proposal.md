# Change: Add canvas generation cost estimates

## Why
Users cannot tell the expected charge for an image or video request before submitting it from the canvas. The application already has provider- and group-scoped pricing data, but does not combine it with the selected request parameters.

## What Changes
- Show a pre-submit estimated total for canvas image and video generation when the selected provider price and request billing inputs support a reliable calculation.
- Recompute the estimate when the model, provider route, generation count, or relevant parameters change.
- Explain the calculation basis and label the amount as an estimate; show a clear unavailable state when pricing or billing inputs are insufficient.
- Do not block generation when an estimate is unavailable.

## Impact
- Affected specs: `ai-input-generation`
- Affected code: AI input bar, model pricing utilities, and focused pricing tests.
- Add the gateway POST /api/pricing/estimate contract; no database fields or migrations. The canvas prefers authenticated gateway quotes and falls back to its existing fixed-price calculation only for old gateways returning 404/405.
