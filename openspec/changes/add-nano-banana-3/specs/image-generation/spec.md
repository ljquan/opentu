## ADDED Requirements

### Requirement: Nano Banana 3 image generation and editing

OpenTu SHALL expose `gemini-nano-banana-3` as an image model for prompt-only generation and single-turn reference editing. It SHALL support 1K (default), 2K, 4K and 8K, and automatic aspect ratio or one of 1:1, 3:2, 2:3, 3:4, 1:4, 4:1, 4:3, 4:5, 5:4, 1:8, 8:1, 9:16, 16:9 and 21:9.

#### Scenario: Generate at the selected resolution
- **WHEN** the user selects 8K and 9:16 and submits a prompt
- **THEN** the image request includes `generationConfig.imageConfig.imageSize` set to `8K` and `aspectRatio` set to `9:16`
- **AND** the final image from the response is available to the existing canvas result flow.

#### Scenario: Edit with automatic aspect ratio
- **WHEN** the user submits reference images with automatic aspect ratio
- **THEN** the request omits `aspectRatio` and includes the reference images in their supplied order.

#### Scenario: Reject excess references
- **WHEN** a Nano Banana 3 task includes more than 14 reference images
- **THEN** OpenTu reports the limit before any generation request is submitted.

#### Scenario: Retain older model limits
- **WHEN** the user switches to Nano Banana 2.1
- **THEN** that model retains its existing resolution and Thinking options.
