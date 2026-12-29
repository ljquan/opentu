# Tasks

## OpenTu client and import flow

- [x] Extend the Tuzi session API client to support multipart `FormData` requests without forcing `Content-Type: application/json`.
- [x] Add a public gallery-detail client method with strict positive-ID and published-case validation.
- [x] Add a URL launch hook for `tuzi_gallery_case`, including model matching, AI-input prefill, and query cleanup.
- [x] Add import tests for malformed IDs, hidden cases, unavailable models, prompt prefill, and no automatic generation.

## OpenTu submission flow

- [x] Identify completed user-visible image, video, and audio results that have a recoverable local/blob source.
- [x] Add a gallery submission dialog with editable metadata, category loading, consent, size/type validation, and pending-review messaging.
- [x] Add the result/media action and submit through `POST /api/gallery/self` using the existing Tuzi system-token context.
- [x] Preserve generated results and form data across retryable failures; prevent duplicate active submissions.
- [x] Add unit/component tests for successful submission, stale authentication, oversized media, failed blob retrieval, and retry.

## Tuzi integration and deployment coordination

- [x] Verify the gallery route accepts system-token authentication and multipart uploads using a local proxy-contract request fixture.
- [x] Configure and inspect production and preview proxy paths to forward `Authorization`, `New-Api-User`, and multipart bodies without logging credentials.
- [ ] Add the gallery action to the Tuzi marketplace only after the OpenTu import route is deployed and validated.
- [x] Document the cross-repository release order and rollback behavior.

## Validation

- [x] Run focused OpenTu unit/component tests for import and submission.
- [x] Run the relevant OpenTu typecheck/build checks.
- [x] Run the Tuzi gallery and system-token route tests against the supported test database setup.
- [ ] Deploy and manually verify image, video, and audio submission; published-case import; model mismatch fallback; expired-token handling; proxy behavior; and no auto-generation.
