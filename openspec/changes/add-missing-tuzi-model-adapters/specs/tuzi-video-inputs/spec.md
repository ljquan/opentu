## ADDED Requirements

### Requirement: Route Seedance 2.6 models through their verified JSON contract

The application SHALL expose `doubao-seedance-2-6-261215` and `doubao-seedance-2-6-flash-261215` as distinct selectable video models and preserve each exact ID through asynchronous video submission and recovery. Version-specific request parameters SHALL follow the confirmed Tuzi model contract and SHALL NOT be inferred from billing tiers.

#### Scenario: Submit Seedance 2.6

- **GIVEN** a user selects either exact Seedance 2.6 model ID
- **WHEN** a video request is submitted
- **THEN** the request SHALL use the verified Seedance 2 JSON schema and exact selected model ID
- **AND** the task SHALL use the existing asynchronous video lifecycle

#### Scenario: Validate version-specific parameters

- **GIVEN** a Seedance 2.6 request
- **WHEN** a control is outside that exact model's confirmed contract
- **THEN** the UI SHALL not advertise the control and request validation SHALL reject it before submission

#### Scenario: Require supported audio mode

- **GIVEN** a Seedance 2.6 request
- **WHEN** audio generation is disabled or last-frame output is requested
- **THEN** the application SHALL reject the request before paid submission
- **AND** the UI SHALL not offer an audio-off control for these models
