## ADDED Requirements
### Requirement: Wan 2.7 image generation and editing
The system SHALL support wan2.7-image and wan2.7-image-pro through the Tuzi images generation endpoint, including reference images in input.messages and generation options in parameters.

#### Scenario: Text-only generation
- **WHEN** either model is selected without references
- **THEN** the request SHALL explicitly specify output count and size and return generated images.

#### Scenario: Reference editing
- **WHEN** up to nine references are supplied
- **THEN** ordered image and text content SHALL be submitted to images/generations without using images/edits or a top-level image field.

#### Scenario: Invalid size and count
- **WHEN** standard model uses 4K, Pro uses 4K with references or sequential mode, or count exceeds its mode limit
- **THEN** validation SHALL reject the request before submitting a paid generation.

#### Scenario: Cached generic binding
- **WHEN** a Tuzi profile retains an old generic image binding for either model
- **THEN** invocation SHALL use the dedicated Wan protocol without an async or multipart fallback.

### Requirement: Complete Wan parameter controls and response validation
The system SHALL expose landscape, portrait and custom pixel dimensions alongside resolution tiers, explicitly support url and b64_json responses, and validate business status and all returned images.

#### Scenario: Conditional controls
- **WHEN** reference images are added or sequential mode is enabled
- **THEN** 4K SHALL be removed from available choices and a saved 4K selection SHALL move to 2K
- **AND** ordinary count SHALL be limited to four and sequential count to twelve
- **AND** thinking, palette and bounding-box controls SHALL be shown only in their applicable contexts.

#### Scenario: Input parser preserves size semantics
- **WHEN** UI size selection passes through input parsing
- **THEN** resolution case normalization SHALL remain compatible with Wan and custom pixel dimensions SHALL reach the request parameters.

#### Scenario: URL and Base64 responses
- **WHEN** a URL response contains an empty Base64 field
- **THEN** the URL SHALL be used without rejecting the valid image
- **WHEN** a Base64 image is returned
- **THEN** its actual MIME signature SHALL determine the data URI.

#### Scenario: Failed or malformed results
- **WHEN** success or code explicitly signals failure or any returned image is invalid
- **THEN** the request SHALL surface an error instead of treating partial or empty output as success.
