## ADDED Requirements

### Requirement: Muse Video 2.0 provider binding

The provider routing layer MUST resolve `muse-video-2.0` to the Tuzi unified asynchronous video protocol with JSON submission at `/videos`, polling at `/videos/{taskId}`, and content download at `/videos/{taskId}/content` when the provider exposes the corresponding endpoint.

#### Scenario: Tuzi provider binding is selected

- **WHEN** a Tuzi compatible provider contains `muse-video-2.0`
- **THEN** video generation uses the Muse 2.0 JSON request schema and the unified async task binding

#### Scenario: Other video models are unaffected

- **WHEN** an existing video model is selected
- **THEN** its current request schema, parameter validation and endpoint binding remain unchanged
