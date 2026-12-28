## ADDED Requirements
### Requirement: Route DZWLAI Suno Actions By Provider Capability
The system SHALL route a DZWLAI Suno action only through a provider binding that advertises or is explicitly configured for that action and SHALL preserve the selected action identity through submission and polling.

#### Scenario: Select a verified DZWLAI action binding
- **GIVEN** a provider profile exposes a documented DZWLAI Suno action
- **WHEN** the user submits that action
- **THEN** the system SHALL select the matching provider binding
- **AND** SHALL not route it through an incompatible Suno protocol

#### Scenario: Preserve existing provider routing
- **GIVEN** an existing non-DZWLAI Suno provider profile is configured
- **WHEN** audio generation is submitted through that profile
- **THEN** the system SHALL retain its existing routing and request behavior
