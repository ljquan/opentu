## Context

OpenTu already has a service-worker version update prompt and a version changelog. The update prompt only appears when a newer service worker is ready, so it cannot reliably announce a feature to users who have already updated or whose update prompt has already been dismissed. The new announcement experience should have an independent lifecycle and should not interfere with generation tasks.

## Goals / Non-Goals

- Goals:
  - Show each active announcement once per browser profile
  - Let static application content define and schedule announcements
  - Present an image-led, responsive modal with accessible text and actions
  - Keep the app usable if storage or the announcement image is unavailable
  - Keep Muse Video 2.0 unpublished until a real sample is bundled
- Non-Goals:
  - Cross-device acknowledgement synchronization
  - Admin authoring, targeting, analytics, or server-side delivery
  - Replacing the existing version update prompt or changelog
  - Blocking application startup or generation while an announcement is visible

## Decisions

- Decision: Store announcements in a typed static catalog bundled with the web app. Each item has a stable ID, publication window, content, image path, and optional action metadata.
- Decision: Store acknowledgement in local storage under an announcement-specific key. A new ID represents a new announcement and can be shown independently of older acknowledgements.
- Decision: Treat both explicit dismissal and successful action activation as acknowledgement. Do not persist acknowledgement merely because the modal was rendered.
- Decision: If local storage cannot be read or written, keep an in-memory acknowledgement for the current page session and allow the application to continue.
- Decision: Display announcements after the initial app shell is ready and avoid opening over active generation tasks or another blocking dialog.
- Decision: Bundle a model-generated sample image or a frame from the model's video. Omit entries without a sample. Preload the image before mounting the modal. Failed loads leave the modal hidden and the ID unacknowledged so a corrected asset can be shown later.
- Decision: Use existing i18n conventions for controls and provide localized announcement text where the product currently supports it.
- Decision: Keep the initial announcement and its image in static assets. No user-generated URL or remote HTML is accepted by the renderer.

## Risks / Trade-offs

- Clearing site data or using another browser can show the same announcement again because acknowledgement is local to one browser profile.
- A static announcement requires an application deployment to publish or retire it.
- Showing an announcement after app readiness reduces startup disruption, but timing must account for active tasks and other dialogs.
- A malformed publication window or duplicate ID could cause missed or repeated announcements, so catalog validation and tests are required.

## Migration Plan

No data migration is needed. The catalog ships with the application and may be empty. Existing acknowledgement keys remain valid. Rollback removes the renderer and catalog without changing user business data.
