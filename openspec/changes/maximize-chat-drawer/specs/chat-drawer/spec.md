## ADDED Requirements

### Requirement: Resizable and Maximizable Chat Drawer
The desktop chat drawer SHALL allow resizing across the full desktop viewport. The drawer SHALL provide an accessible maximize action and a restore action that returns to the width active before maximization. Existing saved normal widths SHALL remain compatible, and maximizing SHALL NOT overwrite the saved normal width. Mobile SHALL continue to use its existing full-screen drawer layout.

#### Scenario: Drag the desktop drawer to its available maximum
- **WHEN** the user drags the drawer resize handle or the visible drawer boundary control toward the left edge
- **THEN** the drawer SHALL expand to both viewport edges
- **AND** the drawer SHALL expose its restore action

#### Scenario: Maximize and restore the drawer
- **WHEN** the user activates the maximize control
- **THEN** the drawer SHALL expand to both viewport edges
- **AND** the control SHALL expose a restore action
- **WHEN** the user activates restore
- **THEN** the drawer SHALL return to its previous width

#### Scenario: Preserve existing saved drawer width
- **WHEN** a user maximizes and restores a drawer with an existing saved width preference
- **THEN** the existing preference SHALL remain valid and SHALL NOT be replaced by the temporary maximized width

#### Scenario: Keep mobile drawer full-screen
- **WHEN** the viewport is at or below the existing mobile breakpoint
- **THEN** the drawer SHALL continue to fill the viewport and SHALL NOT show a redundant desktop maximize control
