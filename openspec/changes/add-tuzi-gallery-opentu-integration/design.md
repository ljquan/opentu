# Design: Tuzi gallery ↔ OpenTu integration

## Existing contracts reused

### Tuzi API

- `GET /api/gallery/:id/detail` returns a published gallery case, including the editorial prompt and model name.
- `POST /api/gallery/self` accepts multipart `work`, optional `cover`, `title`, `author`, `topic`, `model_name`, `description`, `prompt`, `notes`, and `consent=true`.
- The submission route already authenticates the current user, stores media using the configured gallery storage profile, and sends the case through the existing review workflow.
- OpenTu's existing system-token request headers remain `Authorization: Bearer <token>` and `New-Api-User: <user id>`.

No Tuzi schema change is required for the first phase.

## Gallery case to OpenTu

1. The gallery action creates an OpenTu URL with an opaque positive `case_id` query parameter, for example `?tuzi_gallery_case=123`.
2. The URL never contains the prompt, system token, user ID, media URL, or return URL.
3. OpenTu validates the case ID, loads the published detail through the configured Tuzi API origin or the existing same-origin session proxy, and rejects non-published or malformed responses.
4. OpenTu maps the returned `model_name` only when an available model matches. If it does not match, the prompt is still imported and the user chooses a model manually.
5. OpenTu dispatches the existing AI-input prefill event with the prompt and source metadata, then removes the import query parameter using `history.replaceState`.
6. The user must explicitly press the existing generation action. Opening a case never causes a billable request.

The case ID is intentionally used instead of a raw prompt query parameter. This avoids browser history, reverse-proxy logs, analytics, URL length, and referrer leakage of the prompt.

## OpenTu result to gallery

1. A completed user-visible image, video, or audio result exposes `Submit to Tuzi creation gallery` from the task result/media action surface.
2. The action opens a confirmation form with title, category, description, notes, and consent. Prompt and model fields are prefilled from the task's trusted generation metadata but remain editable.
3. The client obtains the completed media as a `Blob` from the existing task/media storage path. It does not ask Tuzi to fetch an arbitrary URL.
4. The client submits a `FormData` request through `TuziSessionApiClient` to `POST /api/gallery/self`, forwarding the existing system-token headers without putting the token in the URL.
5. The UI reports the returned case ID and `pending review` state. It does not claim publication or reward issuance.
6. If the media is unavailable, exceeds the existing gallery upload limit, or cannot be converted to a readable blob, the action stays recoverable and offers retry/download instead of submitting a partial case.

## Authentication and trust boundaries

- Reuse the already verified Tuzi account context and system-token request path; do not introduce a second token storage mechanism.
- Validate the configured Tuzi origin before requests. The gallery case query parameter is data, not configuration.
- Do not include the system token, bearer headers, full prompt, or media bytes in logs, analytics, URL state, or postMessage payloads.
- The only cross-window message path remains the existing origin- and source-validated Tuzi bridge. Gallery launch itself is a normal navigation, not an unauthenticated credential handoff.
- The OpenTu submit button is shown only when a valid Tuzi account context is available. A stale/rotated token returns a normal re-authentication state.

## Failure and retry behavior

- Import failures leave the canvas usable and show a non-destructive error; the URL parameter is removed only after a successful or terminally rejected import attempt.
- Submit failures do not clear the generated result or form values. The user may retry with the same result.
- The submit button is disabled while a request is active to prevent accidental duplicate clicks. Durable idempotency is deferred until the gallery API exposes a submission idempotency contract.
- The integration must not silently downgrade an explicit user consent failure, missing prompt, unavailable model, or oversized media into a different submission.

## Versioning and rollout

- Ship the Tuzi-compatible OpenTu client and UI behind the existing configured Tuzi embedded mode.
- Keep the feature absent in standalone mode unless a user explicitly configures a trusted Tuzi API origin and account.
- Validate the existing Tuzi gallery route with system-token authentication before enabling the production button.
