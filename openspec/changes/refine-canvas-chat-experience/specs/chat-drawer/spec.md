## ADDED Requirements

### Requirement: Unified conversation content alignment
The drawer SHALL align conversation content, result receipts, task summaries and the composer within the same horizontal content boundaries, including maximized mode.

#### Scenario: Maximize a conversation with existing results
- **WHEN** a user maximizes the drawer
- **THEN** messages, receipts, task summaries and input SHALL use a centered column no wider than 760px
- **AND** restoring SHALL preserve the previous normal width preference.

### Requirement: Compact creation controls
The drawer SHALL provide a single creation conversation without a chat/creation mode switch. Engine and model selection SHALL be available through creation settings while connection errors and generation confirmation remain visible.

#### Scenario: Open a previously saved ordinary-chat preference
- **WHEN** the drawer opens with an old ordinary-chat preference
- **THEN** new messages SHALL use the creation conversation
- **AND** existing conversation history SHALL remain readable without migration.

#### Scenario: Activate a suggested creation prompt
- **WHEN** the user selects an empty-state suggestion
- **THEN** it SHALL populate editable input without sending a request or creating a node.

#### Scenario: Local assistant is disconnected
- **WHEN** the selected engine requires an unavailable local assistant
- **THEN** the composer SHALL display an actionable connection state instead of pretending it can send.

### Requirement: Receipts retain ownership
The drawer SHALL show operation receipts alongside their owning conversation and keep board-wide tasks separately identifiable.

#### Scenario: A historical result lacks session ownership
- **WHEN** a historical result cannot be associated with a reliable session identifier
- **THEN** it SHALL remain accessible as a board result and SHALL NOT be attributed to an unrelated message.

### Requirement: Creation references reach the engine
The creation conversation SHALL deliver accepted current image attachments to the selected engine and allow generation drafts to reference them through the existing reference schema.

#### Scenario: Submit reference images
- **WHEN** a user submits supported images to an image-capable engine
- **THEN** image content SHALL be included in engine requests and subsequent tool rounds
- **AND** draft references SHALL retain the corresponding image without inventing canvas element ownership.

#### Scenario: Engine or attachment is unsupported
- **WHEN** the model or local helper lacks image input support, or attachments exceed supported type/count/size limits
- **THEN** the request SHALL fail with an actionable message instead of silently omitting images.

#### Scenario: Context changes while an image is being resolved
- **WHEN** the run is stopped or its board/session changes during image preparation
- **THEN** the old run SHALL NOT send the prepared request or mutate the new context.
