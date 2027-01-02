## ADDED Requirements

### Requirement: Prioritize the Tuzi acceleration endpoint for domestic models

The system SHALL route domestic model invocations through `https://apihk.tu-zi.com` before other Tuzi endpoints when the selected provider profile is Tuzi-managed or Tuzi-compatible. The routing decision SHALL be transient and SHALL preserve the selected profile credentials, protocol binding, request path, and base URL strategy.

#### Scenario: Domestic image model uses acceleration first

- **GIVEN** a Tuzi-compatible profile selects `doubao-seedream-5-5-261028`
- **WHEN** an image invocation plan is resolved
- **THEN** the provider context SHALL target `https://apihk.tu-zi.com` first
- **AND** the Seedream binding path and request schema SHALL remain unchanged

#### Scenario: Non-domestic model keeps the saved Tuzi route

- **GIVEN** a Tuzi-compatible profile selects a non-domestic model
- **WHEN** an invocation plan is resolved
- **THEN** the provider context SHALL retain the profile's configured base URL

#### Scenario: Custom provider is not redirected

- **GIVEN** a non-Tuzi custom profile selects a domestic-looking model ID
- **WHEN** an invocation plan is resolved
- **THEN** the provider context SHALL retain the custom profile base URL

### Requirement: Fail over across Tuzi endpoints without duplicating accepted media requests

The system SHALL use trusted Tuzi endpoints after the accelerated endpoint only when a request is safe to retry. Read-only requests MAY fail over after an ambiguous network error. Mutating requests SHALL fail over only after the response explicitly indicates that the request was not accepted and is retryable, or after a known pre-admission gateway refusal such as error.code = not_admitted. An ambiguous mutating submission SHALL NOT be replayed automatically.

#### Scenario: Explicitly retryable submission switches endpoint

- **GIVEN** a Tuzi media POST receives `X-Tuzi-Request-Accepted: false` and `X-Tuzi-Request-Retryable: true`
- **WHEN** the transport handles the response
- **THEN** it SHALL try the next trusted Tuzi endpoint in order
- **AND** it SHALL preserve the request body, credentials, path, and version suffix

#### Scenario: Acceleration gateway refuses admission before upstream submission

- **GIVEN** the accelerated Tuzi endpoint returns HTTP 403 with error.code = not_admitted
- **WHEN** the transport handles the response
- **THEN** it SHALL try the next trusted Tuzi endpoint
- **AND** it SHALL preserve the request body, credentials, path, and version suffix

#### Scenario: Read-only polling switches endpoint

- **GIVEN** a Tuzi GET request fails with an ambiguous network error
- **WHEN** trusted fallback endpoints are available
- **THEN** the transport SHALL try the remaining endpoints without changing the request semantics

#### Scenario: Ambiguous generation submission is not replayed

- **GIVEN** a media POST loses its response after transmission and the acceptance state is unknown
- **WHEN** no explicit not-accepted retry signal exists
- **THEN** the transport SHALL report the outcome as unknown or enter the existing recovery path
- **AND** it SHALL NOT issue the same POST to another endpoint
