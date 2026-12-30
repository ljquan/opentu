## 1. Pricing estimate
- [x] 1.1 Add a pure estimator for supported image and video billing types using provider-scoped price data and request parameters.
- [x] 1.2 Return explicit unavailable reasons for missing or ambiguous pricing inputs, including unsupported tiered billing and automatic duration.

## 2. Canvas UI
- [x] 2.1 Show an estimated total and calculation basis near the image/video submit control.
- [x] 2.2 Recompute as provider route, model, count, duration, or other supported billing parameters change.
- [x] 2.3 Keep submission available when pricing is unavailable.

## 3. Validation
- [x] 3.1 Add focused tests for unit, per-second, count, and unavailable estimate cases.
- [x] 3.2 Validate the OpenSpec change and run relevant tests.

## 4. Release review fixes
- [x] 4.1 Force a new upstream fetch on manual price refresh and cover the real button path.
- [x] 4.2 Invalidate private pricing on credential changes without persisting credentials; preserve anonymous public Tuzi sharing.
- [x] 4.3 Preserve upstream freshness across derived caches and prevent late responses from overwriting the current configuration.
- [x] 4.4 Add cache lifecycle regressions and rerun related tests, typecheck, lint, builds, and strict spec validation.

## 5. Gateway quote integration
- [x] 5.1 Add authenticated, non-consuming gateway quote calculation for image and video rules.
- [x] 5.2 Reuse image/video request builders and discard stale quotes on route, credential or parameter changes.
- [x] 5.3 Validate authenticated HTTP behavior, browser display, and compare real generation charges.
- [x] 5.4 Complete regression checks and document model coverage and rollout order.
