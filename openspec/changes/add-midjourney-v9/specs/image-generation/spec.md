## ADDED Requirements
### Requirement: Support Midjourney V9 Selection
The system SHALL allow users to select Midjourney V9 for image generation and SHALL serialize that selection as the `--v 9` parameter.

#### Scenario: Generate an image with Midjourney V9
- **GIVEN** a Midjourney image model is selected
- **AND** the user selects V9 in the MJ version parameter
- **WHEN** the image generation request is prepared
- **THEN** the prompt SHALL include `--v 9`
- **AND** existing MJ version choices and default behavior SHALL remain available
