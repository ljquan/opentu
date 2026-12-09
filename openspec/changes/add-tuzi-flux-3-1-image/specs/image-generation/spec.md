## ADDED Requirements

### Requirement: FLUX 3.1 Image canvas inputs and output

OpenTu SHALL expose `flux-3.1-image` as an image model on the Tuzi profile. An image task SHALL retain the exact selected model ID, input order, aspect ratio and requested resolution across queuing and retry.

#### Scenario: Automatic dimensions
- **WHEN** the user submits a prompt with automatic dimensions
- **THEN** the image request omits `size`, `aspect_ratio` and `resolution` and preserves the supplied prompt.

#### Scenario: Independent resolution and framing
- **WHEN** a user selects 1K, 2K or 4K for generation or editing
- **THEN** the request sends lowercase `resolution` and sends `aspect_ratio` only for an explicit frame, without a fixed pixel size.

#### Scenario: Retry an older task
- **WHEN** a queued task contains an old explicit pixel size and no resolution tier
- **THEN** its request retains the original `size`.

#### Scenario: Reference edit
- **WHEN** the user selects an explicit supported ratio and provides reference images
- **THEN** the request includes that ratio and the reference files in selection order
- **AND** a successful URL or Base64 image enters the existing canvas result flow.

#### Scenario: Invalid edit
- **WHEN** the task has more than ten files including the mask, an unreadable reference, or an invalid mask
- **THEN** the task reports a validation error before submitting a generation request.

#### Scenario: Tuzi FLUX image settings
- **WHEN** the user chooses a fixed ratio, JPEG or PNG, a response representation or a moderation tolerance
- **THEN** the corresponding fields are sent in JSON for generation and as text parts for edits, with zero tolerance preserved and unspecified fields omitted.

#### Scenario: Mask editing
- **WHEN** the user supplies a PNG mask for the first reference image
- **THEN** the edit request attaches its original bytes as a single `mask` part and preserves the reference image order.
- **AND** a missing target, non-PNG mask, mask of 4 MiB or more, or mismatched dimensions is rejected before submission.

#### Scenario: The returned encoding differs from its name or the selected format
- **WHEN** FLUX 3.1 returns image bytes as Base64 or behind a URL
- **THEN** OpenTu identifies the raster encoding from the file signature and preserves matching bytes.
- **AND** an explicit PNG or JPEG selection is delivered in that encoding at the original dimensions, including recovered results and downloads of previous tasks that retained the selection.
