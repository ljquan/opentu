## ADDED Requirements

### Requirement: Support Muse Image 2.0 generation and verified edits

The application SHALL expose `muse-image-2.0` as an image-generation model and preserve the exact model ID when submitting to the Tuzi image generation endpoint. Image editing SHALL be enabled only when the existing image task executor is verified to submit the model's input image using the Tuzi multipart edit contract and route the result through the normal image result flow.

#### Scenario: Generate a Muse Image 2.0 image

- **GIVEN** a user selects `muse-image-2.0` with a prompt
- **WHEN** image generation is submitted
- **THEN** the application SHALL send the exact model ID to `/images/generations`
- **AND** the returned image SHALL enter the existing canvas result flow

#### Scenario: Edit with a reference image

- **GIVEN** the current executor has a verified multipart edit binding for `muse-image-2.0`
- **AND** the user provides an edit image
- **WHEN** the image request is submitted
- **THEN** it SHALL send the prompt and original image through `/images/edits`
- **AND** the returned image SHALL enter the existing canvas result flow
