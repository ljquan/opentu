# Tuzi gallery integration

## Purpose

Allow a bound OpenTu account to import reviewed Tuzi creation cases into the canvas and submit completed OpenTu media to the existing Tuzi gallery review workflow.

## ADDED Requirements

### Requirement: Import a published Tuzi gallery case

OpenTu SHALL accept a trusted gallery case identifier, load the published case from Tuzi, and make its prompt available in the AI input flow.

#### Scenario: Published case is opened from Tuzi

- **GIVEN** the OpenTu URL contains a positive `tuzi_gallery_case` identifier
- **AND** Tuzi returns a case whose status is `published`
- **WHEN** OpenTu processes the launch parameter
- **THEN** it SHALL prefill the editable AI input with the case prompt
- **AND** it SHALL use the case model name only when that model is available locally
- **AND** it SHALL remove the launch parameter from the browser URL
- **AND** it SHALL NOT submit a generation request automatically

#### Scenario: Case is not public

- **GIVEN** the launch identifier is malformed or Tuzi returns a non-published case
- **WHEN** OpenTu processes the launch parameter
- **THEN** it SHALL show a recoverable error
- **AND** it SHALL NOT import the prompt or media
- **AND** it SHALL NOT start a generation request

### Requirement: Keep gallery launch data non-sensitive

OpenTu SHALL NOT place system tokens, user IDs, raw prompts, media URLs, or bearer credentials in a gallery launch URL.

#### Scenario: Gallery launch URL is inspected

- **WHEN** a gallery action opens OpenTu
- **THEN** the URL SHALL contain only the case identifier and non-sensitive mode information
- **AND** the system token SHALL remain in the existing authenticated request context

### Requirement: Submit completed OpenTu media to Tuzi

OpenTu SHALL let an authenticated user submit a completed user-visible image, video, or audio result to the existing Tuzi gallery submission route.

#### Scenario: User confirms a valid submission

- **GIVEN** a completed result has a readable media blob and trusted prompt metadata
- **AND** the user has a valid Tuzi account context
- **WHEN** the user fills the required metadata, confirms consent, and submits
- **THEN** OpenTu SHALL send a multipart request to Tuzi with the work file, editable metadata, prompt, model name, and consent
- **AND** SHALL show the returned case as pending review
- **AND** SHALL NOT claim that the work is already published

#### Scenario: Result cannot be submitted

- **GIVEN** the result is unavailable, oversized, unsupported, or the Tuzi authentication is stale
- **WHEN** the user attempts submission
- **THEN** OpenTu SHALL preserve the result and form values
- **AND** SHALL show a retryable error
- **AND** SHALL NOT submit a partial or silently altered case

### Requirement: Explicit user action and review remain mandatory

The integration SHALL require explicit user actions for both generation and gallery submission, and SHALL preserve Tuzi's existing review workflow.

#### Scenario: Gallery case is imported

- **WHEN** a case prompt is loaded into OpenTu
- **THEN** no billable generation SHALL start until the user presses the generation action

#### Scenario: Media is submitted

- **WHEN** a user submits media from OpenTu
- **THEN** the case SHALL enter Tuzi's existing pending-review state
- **AND** OpenTu SHALL not bypass review, publish the case, or issue a reward
