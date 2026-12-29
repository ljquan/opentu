## ADDED Requirements

### Requirement: Safe Version-Checked Node Operations
The system SHALL provide bounded deletion, ordinary connection editing, supported node resizing, and top-level layer ordering through the shared canvas director operation runtime. Every mutation SHALL validate current target versions and element constraints before any persistent mutation, commit as one undoable batch, and be available to both provider and local Codex engines.

#### Scenario: Delete a referenced or active element
- **WHEN** a requested element is locked, belongs to a group/frame, has an active generation task, or has unresolved incoming/outgoing dependencies
- **THEN** the runtime SHALL reject the entire batch with an actionable reason
- **AND** SHALL leave the canvas and undo history unchanged

#### Scenario: Create or remove an ordinary connection
- **WHEN** the model connects eligible existing elements or removes a version-checked ordinary connection
- **THEN** the runtime SHALL commit the canvas-only edge in one undoable batch
- **AND** SHALL NOT reinterpret it as a generation reference or submit media work

#### Scenario: Resize a supported node
- **WHEN** the model supplies a positive, bounded size for a version-checked supported node
- **THEN** the runtime SHALL preserve node type and enforce its minimum and maximum dimensions
- **AND** SHALL reject the whole batch if any target is unsupported or stale

#### Scenario: Reorder eligible top-level elements
- **WHEN** the model moves version-checked eligible elements relative to a valid layer position
- **THEN** the runtime SHALL preserve element data and update stacking order in one undoable batch
- **AND** SHALL reject locked, grouped, framed, unsupported or stale targets without partial changes

#### Scenario: Undo an operation batch
- **WHEN** the user or director undoes the latest eligible batch before a conflicting manual edit
- **THEN** all changes in that batch SHALL revert together
- **AND** later or unrelated canvas edits SHALL remain intact
