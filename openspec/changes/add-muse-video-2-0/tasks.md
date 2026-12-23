## 1. Model contract

- [x] 1.1 Add `muse-video-2.0` to video model types and static model catalog.
- [x] 1.2 Add duration, 720p resolution and ratio parameter definitions.
- [x] 1.3 Add reference media and continuation parameter descriptions.

## 2. Request and routing

- [x] 2.1 Implement Muse 2.0 JSON request construction and validation.
- [x] 2.2 Map image/video/audio media and previous task references to the upstream contract.
- [x] 2.3 Reuse `/videos` polling and `/content` download without changing existing models.
- [x] 2.4 Ensure runtime discovery and provider bindings select the Muse 2.0 contract.

## 3. Verification and release readiness

- [x] 3.1 Add unit tests for valid requests, boundaries, invalid media and continuation IDs.
- [x] 3.2 Add routing and recovery regression tests.
- [x] 3.3 Run affected package tests, typecheck and production build.
- [x] 3.4 Perform isolated real-provider smoke checks against ePhone with an authorized 4-second task: submit, resume with GET polling, parse `size: "1280x720"`, and download the returned MP4.
- [x] 3.5 Document any environment or backend prerequisites for release.

- [x] 3.6 Generate and play a real 4-second result in the canvas; verify refresh persistence.
- [x] 3.7 Fix browser CORS caching via the original provider content endpoint and retest GET-only cache recovery.
- [x] 3.8 Compare the isolated Muse full test suite against unmodified develop and obtain independent review.
