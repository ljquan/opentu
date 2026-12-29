## 1. Tuzi action parity
- [x] 1.1 Keep all documented Suno V2 actions on the existing Tuzi route.
- [x] 1.2 Expose voice creation, instrumental addition, and vocal addition in selectors and task conversion.
- [x] 1.3 Preserve provider-scoped resource validation and existing task result normalization.

## 2. V6.1 version selection
- [x] 2.1 Add `chirp-v6-1` to model/version selectors, Tuzi binding metadata, and MCP descriptions.
- [x] 2.2 Preserve existing V6 options, historical values, and default model selection.
- [x] 2.3 Verify Tuzi account acceptance with a live V6.1 generation on the main Suno music route.

## 3. Validation
- [x] 3.1 Run focused Suno v2, routing, model selection, and canvas generation tests.
- [x] 3.2 Run one real canvas generation using configured Tuzi credentials and inspect the completed audio result.

The one authorized submission used `suno_music`. The separate `/suno/v2/{action}` endpoint has automated coverage only.
