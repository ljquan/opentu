# Change: Add Tuzi gallery ↔ OpenTu bidirectional integration

## Why

Tuzi's model marketplace already has a reviewed creation gallery, while OpenTu already has Tuzi account binding, generated media tasks, prompt metadata, and canvas insertion. The two products currently stop at the account/provider boundary: gallery works cannot seed an OpenTu canvas, and OpenTu results require a manual download/upload flow before they can be submitted to the gallery.

## What changes

- Add a trusted `gallery case -> OpenTu` launch flow that carries only a published case ID, then loads the prompt and model metadata from Tuzi.
- Prefill the OpenTu AI input bar without automatically starting a billable generation.
- Add a `Submit to Tuzi creation gallery` action for completed OpenTu image, video, and audio results.
- Reuse the existing Tuzi system-token session API and existing gallery review workflow; do not add a parallel gallery database or auto-publish path.
- Keep credentials out of URLs, query strings, canvas data, logs, and analytics payloads.

## Non-goals

- Do not automatically generate when a gallery link is opened.
- Do not automatically publish or bypass gallery review.
- Do not copy arbitrary remote URLs into Tuzi through a server-side fetch.
- Do not add persistent gallery provenance fields in the first version.
- Do not make gallery media editing or cross-site canvas synchronization a requirement.

## Compatibility and rollout

The OpenTu side will tolerate older Tuzi deployments by hiding the submit action when the required gallery endpoint is unavailable and by showing a recoverable error. The import action requires a published case and a configured Tuzi API base URL. Existing standalone OpenTu provider flows remain unchanged.
