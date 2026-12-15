## ADDED Requirements

### Requirement: Nano Banana 3 provider-specific image controls
For the exact `gemini-nano-banana-3` model, OpenTu SHALL expose controls supported by the selected provider's native image contract and serialize the effective selection through the normal canvas, queued generation and retry paths.

#### Scenario: Existing ordinary image request
- **WHEN** a user submits an existing draft with no new settings
- **THEN** its model, provider, reference order, resolution and aspect ratio SHALL retain their prior semantics
- **AND** no search, special task, mask or explicit thinking level SHALL be inferred from another model's settings.

#### Scenario: Background and upscale
- **WHEN** a user requests an explicit background or upscaling on a supported provider
- **THEN** the request SHALL encode the background or task in `generationConfig.imageConfig`
- **AND** upscaling SHALL accept exactly one image and a 2K, 4K or 8K target without an explicit aspect ratio or mandatory text prompt
- **AND** invalid inputs SHALL be reported before a generation POST.

#### Scenario: Thinking and search on AI Gateway
- **WHEN** a user selects thinking or grounding on the documented AI Gateway route
- **THEN** the native request SHALL represent the selected thinking level and use top-level Google Search tools with the chosen search types
- **AND** changing provider SHALL not silently send unsupported saved settings or route the request to another provider.

### Requirement: Nano Banana 3 multimedia inputs and layer results
OpenTu SHALL preserve attachment identity, order, media type and provider-supported operations from the composer through delivery of the final image results.

#### Scenario: Video or PDF input
- **WHEN** the user adds supported video or PDF attachments on AI Gateway
- **THEN** the request SHALL send their actual bytes as inline parts and attach requested video metadata to the corresponding video part
- **AND** it SHALL validate the 14-input limit and the combined 50 MB video/PDF budget before sending.

#### Scenario: Multi-image raster layers
- **WHEN** a provider returns an ordered background and foreground images for one request
- **THEN** the task and canvas SHALL deliver all final images in that order, preserving MIME type and alpha, including when the response mixes links and inline data
- **AND** text, thought parts and source links embedded in explanatory prose SHALL not become layers.

#### Scenario: Tuzi-specific tasks
- **WHEN** the user submits a supported Tuzi mask or vector-layering operation
- **THEN** the native request SHALL mark the base image and mask roles or request SVG layering as appropriate
- **AND** valid SVG text SHALL be delivered through the existing SVG asset pipeline
- **AND** these operations SHALL not be offered on AI Gateway, whose contract rejects them.
