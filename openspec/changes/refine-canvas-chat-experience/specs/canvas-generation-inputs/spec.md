## ADDED Requirements

### Requirement: Responsive node manipulation
Canvas manipulation SHALL preserve pointer alignment, final geometry and undo semantics without using decorative interpolation to delay dragged node positions.

#### Scenario: Move a connected node
- **WHEN** the user drags a connected node
- **THEN** the node and affected connection endpoints SHALL follow the active pointer consistently
- **AND** releasing or cancelling SHALL leave accurate and undoable geometry.

#### Scenario: Zoom without editing
- **WHEN** the user only changes the viewport zoom
- **THEN** persistent references and connection identities SHALL remain unchanged
- **AND** the implementation SHALL avoid unnecessary thumbnail reloads.

### Requirement: Consistent canvas node presentation
Generation drafts, pending tasks and completed media SHALL present consistent titles, state cues and context-appropriate actions while preserving existing canvas identity and lifecycle behavior.

#### Scenario: Select a draft
- **WHEN** a user selects a generation draft
- **THEN** editing and generation review actions SHALL be available without relying on hover
- **AND** controls SHALL NOT accidentally trigger canvas dragging or generation submission.

#### Scenario: A task fails
- **WHEN** an existing generation task reports failure
- **THEN** its input context and error access SHALL remain available
- **AND** the redesign SHALL NOT automatically resubmit the provider request.

### Requirement: Visually distinct connection semantics
The canvas SHALL distinguish generation input references, historical provenance and ordinary drawing connections through visual and accessible cues.

#### Scenario: Remove a generation input connection
- **WHEN** a user removes an input connection
- **THEN** the authoritative draft reference SHALL be removed without deleting the source media
- **AND** undo SHALL restore the reference and its connection together.

#### Scenario: Select a result provenance connection
- **WHEN** a user selects a historical provenance connection
- **THEN** the UI SHALL identify it as origin information
- **AND** SHALL NOT treat it as authorization or input for a new generation.

### Requirement: Presentation changes preserve historical data
The redesign SHALL preserve existing drafts, media, references and saved drawer widths without requiring historical media to be converted into new node types.

#### Scenario: Open an older board
- **WHEN** a user opens a board created before the redesign
- **THEN** its existing data SHALL remain readable and editable
- **AND** no provider task SHALL be created merely by loading or rendering it.
