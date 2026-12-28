## ADDED Requirements
### Requirement: Support Tuzi Suno V2 Model Versions And Catalogued Actions
The system SHALL submit Tuzi Suno V2 model versions and documented actions through the existing Tuzi provider route. It SHALL expose the V6.1 model identifier, preserve existing version values and defaults, and apply the catalogued request schema and provider-scoped resource checks to actions.

#### Scenario: Generate with V6.1
- **WHEN** the user selects `chirp-v6-1` for a Suno V2 music request
- **THEN** the system SHALL include that exact value in the `mv` request field and submit it through the configured Tuzi profile

#### Scenario: Use catalogued voice and accompaniment actions
- **WHEN** the user selects voice creation, add-instrumental, or add-vocals
- **THEN** the system SHALL expose the action's documented parameters and submit through the matching Tuzi Suno V2 action path
- **AND** SHALL reject resource identifiers that do not belong to the selected Tuzi profile

#### Scenario: Preserve historical Suno versions
- **WHEN** a saved task contains an existing Suno version identifier
- **THEN** the system SHALL retain and resubmit the stored identifier without rewriting it
