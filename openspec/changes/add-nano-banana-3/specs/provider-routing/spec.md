## ADDED Requirements

### Requirement: Tuzi Nano Banana 3 image route

OpenTu SHALL resolve Nano Banana 3 as an image model on the Tuzi profile and use the native Gemini image binding for both prompt-only and reference-image requests.

#### Scenario: Use the exact provider model ID
- **WHEN** either operation is submitted through the Tuzi profile
- **THEN** OpenTu sends a POST to `/v1beta/models/gemini-nano-banana-3:generateContent` with the selected provider credentials
- **AND** the request contains neither inherited Nano Banana 2.1 Thinking settings nor unsupported sampling parameters.
