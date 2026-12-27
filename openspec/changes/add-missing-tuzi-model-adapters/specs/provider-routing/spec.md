## ADDED Requirements

### Requirement: Infer exact Muse Image 2.0 Tuzi image bindings

For a Tuzi provider profile and exact model ID `muse-image-2.0`, the system SHALL infer an OpenAI-compatible image generation binding for `/images/generations`. The system SHALL infer a multipart `/images/edits` binding only when the existing edit executor supports the model's request contract. The binding SHALL not depend on generic GPT Image model-name matching.

#### Scenario: Muse Image generation bindings

- **GIVEN** a Tuzi provider profile exposes the Muse Image 2.0 model
- **WHEN** bindings are inferred
- **THEN** a high-confidence `openai.images.generations` binding SHALL target `/images/generations`

#### Scenario: Muse Image edit binding

- **GIVEN** the Muse Image edit request has been verified compatible with the existing multipart executor
- **WHEN** bindings are inferred
- **THEN** an `openai.images.edits` binding SHALL target `/images/edits` with multipart transport metadata
