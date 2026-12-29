# Change: Complete Tuzi Suno V2 model and action support

## Why
OpenTu already routes Suno V2 tasks through Tuzi, but three actions present in the Tuzi action catalog are hidden or rejected, and the model selector does not include the requested V6.1 identifier.

## What Changes
- Keep Tuzi as the provider and reuse its existing `/suno/v2/{action}` submit and fetch flow.
- Expose `chirp-v6-1` alongside existing Suno versions while preserving the current default and historical values.
- Enable the catalogued voice creation, add-instrumental, and add-vocals actions through the existing action schema and resource ownership checks.
- Keep capability claims tied to the existing Tuzi contract catalog; account-level availability and live V6.1 acceptance require a real Tuzi request.

## Impact
- Affected specs: `audio-generation`
- Affected code: Suno V2 catalog, action gating, model version metadata, parameter/model selectors, task conversion, and protocol tests.
- No persisted field or database migration is introduced. Existing task payloads retain their stored `mv` strings and unknown provider parameters.
- A one-song live canvas smoke test may use Tuzi credits and needs a configured Tuzi account.
