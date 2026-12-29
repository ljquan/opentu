# Resize and Maximize the Chat Drawer

## Why

The desktop chat drawer currently stops at 600 pixels or 55% of the viewport. On wide displays this leaves the drawer too narrow for focused work and gives users no direct maximize or restore action.

## What Changes

- Allow desktop dragging across the available area while keeping the unified toolbar accessible.
- Add a header control to maximize the drawer and restore the width that was active before maximizing.
- Keep the existing saved normal width compatible. Maximize is a temporary view state and does not add a persisted field.
- Preserve the existing full-screen mobile drawer behavior.

## Impact

- Affected capability: `chat-drawer`.
- No database, canvas, or persisted data schema changes.
- Existing `chat-drawer-width` values continue to load and remain the restore width.
