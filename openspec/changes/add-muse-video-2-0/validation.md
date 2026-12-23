# Muse Video 2.0 validation

## Real ePhone checks (2026-12-23)

- Model: `muse-video-2.0`; text-to-video, 4 seconds, 720p, 16:9.
- Created one task from the actual canvas video dialog; it completed in 31 seconds.
- Automatic insertion and manual insertion both produced playable canvas videos. After reloading the isolated PR build, the saved canvas still loaded both videos and playback started without a media error.
- Browser metadata: duration 4 seconds, 1280×720. Earlier direct-provider verification also confirmed H.264 video and AAC audio.
- Found and fixed: ePhone's external storage URL plays in `<video>` but rejects browser fetch caching. Muse now prefers the original provider's authenticated `/videos/{id}/content` endpoint, retaining the direct URL if that endpoint is unavailable. Cancellation is not swallowed.
- Retested the final shared application resolver in a temporary browser validation page, using the already completed canvas task. Observed exactly GET status + GET content, no new POST. The browser read 8,299,840 bytes back from the local cache with network fallback disabled, and decoded a 4-second 1280×720 video.
- The temporary validation page and credentials are excluded from this PR.

## Automated checks on the isolated PR worktree

- Muse contract and content tests: 73 passed.
- Main-thread video API tests: 39 passed, including original-provider GET-only recovery and caching.
- `pnpm nx run drawnix:typecheck`: passed.
- `pnpm nx build web`: passed (web typecheck, production app and service worker).
- `git diff --check`: passed.
- Independent review: no remaining P1/P2 issues in the Muse changes.

## Full-suite baseline comparison

Both suites ran with the same dependencies and `vitest --config packages/drawnix/vite.config.ts --maxWorkers=2`, against `develop` commit `bfad95a254fcb717333f8e969380a3ff51d72e0e`.

| Checkout | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Unmodified develop | 5,525 | 50 | 12 |
| Isolated Muse changes | 5,617 | 49 | 12 |

Every failing Muse-branch test name also fails on unmodified develop; there are no newly failing test cases in this run. Existing failures remain in prompt history, Seedance preferences, video binding, workspace name validation, AI input parsing and workflow generation utilities. The baseline also had one timing-sensitive canvas image-tool failure that did not reproduce in the Muse run. This is a baseline comparison, not a claim that the full suite is green; CI and release gates must still be evaluated.

## Data and rollout compatibility

No database schema or migration changes. The new response `size` field is optional, with existing numeric `width`/`height` preserved. Existing task identity fields are reused. Persisted Muse catalogs previously classified as text are repaired at load time; explicit manual configurations remain authoritative. No historical database backfill is required.
