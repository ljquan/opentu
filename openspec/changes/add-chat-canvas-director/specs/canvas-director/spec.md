## ADDED Requirements

### Requirement: Canvas Context Creation Menu
The system SHALL provide a canvas context menu for creating editable nodes at the pointer location. When a generation-capable image is targeted, the menu SHALL offer it as a reference for image and video drafts and SHALL keep image/video submission in the existing canvas generation flow. The menu SHALL offer a plain connector that carries no generation-reference semantics.

#### Scenario: Create a node from the canvas menu
- **WHEN** the user right-clicks an empty canvas area
- **THEN** the system SHALL offer text, image and video node creation
- **AND** selecting an option SHALL create an editable node at that canvas position without submitting a paid generation

#### Scenario: Use the image under the pointer as reference
- **WHEN** the user right-clicks a generation-capable image
- **THEN** the system SHALL offer text, image, video and quick image editing actions
- **AND** the text action SHALL open the existing image-aware creative input with that image
- **AND** image/video drafts SHALL retain the source element reference
- **AND** a later right-click on empty space SHALL NOT inherit an older image selection
- **AND** the menu SHALL close when the board changes, the user clicks away or presses Escape

#### Scenario: Keep the menu usable at viewport edges
- **WHEN** the user opens the menu near a screen edge or navigates it with a keyboard
- **THEN** the menu SHALL remain inside the viewport and expose keyboard-operable menu items

#### Scenario: Draw a plain connector
- **WHEN** the user selects the plain connector action and draws on the canvas
- **THEN** the system SHALL create an ordinary connector without adding a generation reference

#### Scenario: Undo a newly created draft
- **WHEN** the user creates a draft and undoes it without making further edits
- **THEN** a single undo SHALL remove the created draft
- **AND** automatic editor default hydration SHALL NOT create a separate undo step
- **AND** redo and reload SHALL retain the draft identity and stored data

#### Scenario: Source disappears while the menu is open
- **WHEN** the source image is removed after the menu opens and before a reference action is selected
- **THEN** the system SHALL report that the source is unavailable and SHALL NOT create a broken reference

### Requirement: Shared Canvas Director Runtime
The system SHALL provide an explicit creative mode in the existing chat drawer, with provider and local Codex engines sharing the same validated canvas tools, authorization rules, operation receipts and media queue adapters.

#### Scenario: Equivalent operations across engines
- **WHEN** a user selects either engine and requests creation of image generation drafts
- **THEN** the system SHALL apply the same canvas validation and create editable drafts on the bound board
- **AND** media generation SHALL use OpenTu model routing and task services

### Requirement: Bounded Context And Stable Targets
The system SHALL bind every director run to a board and session and provide bounded selected, visible and requested element context using stable IDs. Image understanding SHALL follow the selected text engine capabilities.

#### Scenario: Board changes during planning
- **WHEN** the user switches boards before a tool operation completes
- **THEN** the operation SHALL NOT modify the newly active board
- **AND** the run SHALL preserve its original target or pause with an explicit state

#### Scenario: Model cannot interpret images
- **WHEN** a required operation depends on visual understanding unsupported by the selected engine
- **THEN** the system SHALL identify that limitation rather than claim to have understood the image

### Requirement: Validated Canvas Operations And Undo
The system SHALL validate full operation batches, target versions and references before persistent mutation, reject stale conflicting changes, and record undo information for supported canvas edits.

#### Scenario: Partial model output
- **WHEN** a stream includes an incomplete operation or ends abnormally
- **THEN** the system SHALL treat streamed elements only as previews
- **AND** SHALL NOT persist those operations or submit generation tasks

#### Scenario: Concurrent manual changes
- **WHEN** a target element changes after the director reads it
- **THEN** the system SHALL detect the conflict and refresh or pause the affected operation
- **AND** SHALL NOT replace the board with an outdated snapshot

### Requirement: Version Checked Canvas Arrangement
The system SHALL provide a bounded arrangement operation for already-read canvas elements. Arrangement SHALL preserve each element's size, validate every target version before mutation, and create one undoable canvas history batch.

#### Scenario: Arrange a storyboard grid
- **WHEN** the director supplies up to 16 element IDs, their current versions, an origin, and valid grid settings
- **THEN** the system SHALL place the elements in row order using a shared cell size and configured gaps
- **AND** SHALL preserve each element's original width and height
- **AND** SHALL allow one undo to revert the complete arrangement

#### Scenario: Arrange after a manual edit
- **WHEN** any requested element has changed since the director read its version
- **THEN** the system SHALL reject the complete arrangement
- **AND** SHALL leave every requested element and the undo history unchanged

### Requirement: Media Routing And Submission Authorization
The system SHALL resolve media generation through complete OpenTu provider model references and explicit task input snapshots, independently of the selected conversational engine. Generation SHALL require explicit task authorization or previously granted bounded authorization.

#### Scenario: Codex proposes video generation
- **WHEN** the Codex engine requests a video using an approved draft
- **THEN** the system SHALL submit through the existing video task services using the authorized OpenTu model reference
- **AND** SHALL NOT transfer media provider credentials to Codex

### Requirement: Idempotent Recovery And Accurate Cancellation
The system SHALL associate operations and media tasks with durable run and request identifiers, reconcile existing submissions before retries and distinguish stopping director execution from cancelling an accepted media task.

#### Scenario: Connection drops after acceptance
- **WHEN** a generation submission has been accepted but its response is lost
- **THEN** recovery SHALL reconcile the existing task or report an unknown outcome
- **AND** SHALL NOT automatically submit a replacement paid generation

#### Scenario: Undo after media generation
- **WHEN** the user undoes canvas changes produced by a completed generation
- **THEN** the system SHALL preserve the original media task record
- **AND** SHALL NOT imply reversal of upstream generation charges

### Requirement: Historical Data Compatibility
The system SHALL provide versioned, repeatable migration, missing-field defaults, backup compatibility and old-client write coordination for newly persisted director data before release.

#### Scenario: Old conversation is opened
- **WHEN** a conversation has no director fields
- **THEN** it SHALL retain its existing provider chat behavior
- **AND** SHALL NOT acquire canvas mutation authorization or execute historical tool-like content

#### Scenario: Director history is imported
- **WHEN** backup data containing director runs is imported
- **THEN** the system SHALL preserve readable history without resubmitting tasks
- **AND** SHALL exclude machine-specific credentials and active execution authority
