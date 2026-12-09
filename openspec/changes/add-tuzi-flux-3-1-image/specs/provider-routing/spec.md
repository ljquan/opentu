## ADDED Requirements

### Requirement: Choose a Tuzi FLUX 3.1 image endpoint per operation

For `flux-3.1-image` OpenTu SHALL select a Tuzi image endpoint according to the operation. It SHALL keep existing routing for other Flux IDs and reuse the configured provider credentials.

#### Scenario: Prompt-only generation
- **WHEN** the Tuzi task has a prompt and no reference images
- **THEN** the client sends JSON with `model: flux-3.1-image` to `POST /v1/images/generations`.

#### Scenario: Edit uses multipart
- **WHEN** the Tuzi task supplies reference images
- **THEN** the client sends `model`, `prompt` and ordered `image` file parts to `POST /v1/images/edits`.

#### Scenario: Other endpoints are advertised
- **WHEN** model discovery also advertises chat, native Flux tasks or asynchronous image generation under a video endpoint
- **THEN** the default canvas image flow uses the selected image operation and keeps the model classified as an image.

#### Scenario: An invalid response arrives after submission
- **WHEN** the selected endpoint returns HTML or a successful response with no image
- **THEN** the task reports the response error without submitting another request to an alternative endpoint.
