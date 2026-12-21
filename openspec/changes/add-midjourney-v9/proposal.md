# Change: Add Midjourney V9 parameter support

## Why
The Tuzi Midjourney image models support V9, while the project’s MJ version selector currently stops at V8.2. Users cannot select V9 for the existing Midjourney model routes.

## What Changes
- Add an explicit V9 choice to the existing MJ version parameter.
- Preserve the current default selection and existing version choices.
- Verify that selecting V9 serializes to the existing `--v 9` request parameter for Midjourney generation.

## Impact
- Affected specs: `image-generation`
- Affected code: MJ image parameter configuration and parameter serialization tests
- No model IDs, provider routes, credentials, or database fields are added.
