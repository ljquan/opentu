# Design

Use the existing numeric drawer width preference as the normal and restore width. A temporary maximized state is held in component state. The maximum width is the viewport width. The temporary maximized state positions the drawer from the left to right viewport edges, including when the unified toolbar is docked on either side. Dragging to that edge also enters maximized state. Dragging while maximized can leave maximized state and save the new normal width when released. Resizing the viewport recalculates a maximized drawer against the current available area.

No new persisted keys or data fields are introduced. The mobile breakpoint retains the existing full-width CSS behavior.
