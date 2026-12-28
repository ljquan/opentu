## ADDED Requirements

### Requirement: Explicit Local Connection Lifecycle
The system SHALL expose a local Codex connection action with distinct installation, startup, pairing, connected, incompatible and disconnected states. It SHALL require an installed local helper for browser-to-CLI integration.

#### Scenario: Helper is not running
- **WHEN** a user selects connect and no compatible helper is available
- **THEN** the UI SHALL provide installation or startup guidance
- **AND** SHALL NOT report a successful Codex connection

### Requirement: Local Configuration And Dedicated Threads
The helper SHALL use the user's effective local Codex model configuration and authentication without exposing credentials to the browser, identify the effective model source and maintain dedicated creation threads.

#### Scenario: Configured model is absent from catalog
- **WHEN** a configured provider model does not appear in model discovery
- **THEN** the system SHALL preserve the configured selection and report its validation status
- **AND** SHALL NOT silently select another provider or model

### Requirement: Restricted Paired Tool Bridge
The helper SHALL restrict browser connections to approved origins and paired sessions, expose only validated creation protocol operations and enforce runtime tool restrictions beyond prompt instructions.

#### Scenario: Unsupported tool isolation
- **WHEN** an installed Codex version cannot enforce the required tool restrictions
- **THEN** the system SHALL block that integration mode and report the compatibility requirement
- **AND** SHALL NOT silently enable arbitrary local command or file access

#### Scenario: Foreign page requests a tool
- **WHEN** an unpaired page or mismatched run attempts to invoke or resolve a tool
- **THEN** the helper SHALL reject the request without forwarding it to Codex or the canvas

### Requirement: Negotiated Protocol And Recovery
The helper SHALL negotiate required App Server capabilities, map tool requests and results to the owning run and resume existing executions without replaying completed canvas mutations or paid submissions.

#### Scenario: Reconnect with previously completed tools
- **WHEN** the connection recovers and receives a repeated tool request
- **THEN** the system SHALL return the recorded result when the request matches a completed operation
- **AND** SHALL NOT duplicate the canvas effect or media submission

### Requirement: Browser Connectivity Verification
The system SHALL explicitly qualify support for local and hosted website connections based on tested browser and helper combinations.

#### Scenario: Hosted site cannot reach local helper
- **WHEN** the browser blocks the hosted site's connection to the local helper
- **THEN** the UI SHALL explain the connection failure and provide a supported local entry point
- **AND** SHALL NOT instruct the user to disable browser security protections
