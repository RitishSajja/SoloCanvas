# SoloCanvas development plan

## Product focus
System Architecture & Code Map: a local-first spatial workspace for developers to map systems and relate components to code. The supplied README is the product blueprint. Its alternatives and later roadmap remain proposals, not completed features.

## Initial decisions
- Start with a Vite, React and TypeScript web application, as recommended in the README.
- Provisionally use React Flow for the component-and-connection workflow; verify current licensing and suitability before adoption.
- Decide local persistence after evaluating the README's options. Document authoritative data, durability, export and any limitations before implementing sync.
- Keep desktop filesystem access, AI, MCP, publishing and cloud features in later milestones. Do not promise browser access to arbitrary files.

## Milestones
1. Define MVP and architecture decisions; scaffold and run the application with meaningful checks.
2. Create, edit, move and connect component cards on a board; persist and restore the board locally. Verify the full workflow after reload.
3. Support multiple boards and reusable components with shared edits, search and backlinks. Organize Home and the board switcher by task or team. Verify older workspaces, nested board navigation and recovery after saving.
4. Add user-selected repository import and an inspectable code map within the chosen runtime's access limits; document supported languages and import limitations.
5. Add Mermaid interoperability with explicit supported syntax and round-trip limitations.
6. Add spatial context serialization, a narrow AI workflow and MCP integration; verify permission boundaries and handle credentials safely.
7. Evaluate desktop packaging, optional sync and read-only publishing against concrete requirements.

Each milestone requires observable acceptance criteria, relevant checks and an updated handoff. The README's timeline is an estimate, not a guarantee. Clarify product decisions that materially change scope before treating the overall product as complete.

## Current code-map priorities

1. Verify folder refresh against the shared branch head. Create a path-only map, reselect the folder after a file's size or modification time changes, and review that file individually. On an older map, establish the first metadata baseline. Mark a file missing, save and reload, then restore the same path and check its placement, nested board and connections.
2. Exercise the opt-in source workflow with a file component reused on another board. Confirm an accepted source edit appears in both placements. Review the specifier, line, import kind and target for each inferred relationship change. Accept one change, leave another unchecked, and verify a manual relationship survives. Include an unreadable or over-limit file in the selection.
3. Follow both **Depends on** and **Used by** in the dependency explorer. Use the next level to follow a shared component onto a different board and verify that its link selects the expected placement after navigation. Record the branch head, checks and outstanding gaps in the agent handoff.
4. Milestone 6 begins with a local JSON preview and download for one board or its connected placements. Verify stable IDs and ordering, privacy defaults, explicit note-text inclusion, empty boards, repeated placements, nested board references and preservation of existing saved data.
5. Use the preview for one local architecture-question workflow. Let the user inspect a question alongside its exact context and explicitly copy it for an assistant. Test scope changes and cancellation before adding any external provider or MCP integration.
6. Add the rectangular selection described in the spatial compiler roadmap as a third context scope. Define how a placement intersects the rectangle in board coordinates, handle zoom and pan, and offer a keyboard-accessible selection method. Use the same filtered context for the JSON preview, download and question. Verify empty selections, repeated placements, crossing links and note privacy.
7. Expose one explicitly chosen board-context export as a read-only MCP resource over local stdio. Confirm the supported protocol against official documentation, validate the exported format, and verify discovery and reading with a client. Cover invalid input and attempts to request other files. Document how to use a fresh export after the board changes.
8. Make the reviewed snapshot usable for an explicit architecture question in a compatible MCP host. Let the user supply their question and inspect the context used by the host. Keep the local server read-only and independent of a model provider.
9. Support a reviewable proposal from an assistant for one sticky note on the board named by an exported snapshot. Define a small versioned proposal with a board ID, position and plain text. Show the destination and content, and reject unknown board IDs before applying. Verify cancellation, explicit save and reload, and preservation of existing notes and placements. The MCP server stays read-only.
10. Let a compatible MCP host request a draft sticky-note proposal for its reviewed snapshot. Include the destination ID and the versioned JSON example in the prompt. Verify that a proposed response can be previewed, cancelled or explicitly added in the browser. Keep host-side generation independent of the model provider.
11. Make diagram import available from Home and the board with Board tools closed. Reuse the existing Mermaid review and validation. Verify cancellation, keyboard focus, opening the imported board and explicit saving on desktop and narrow screens.
12. Let a developer start a code map from Home or the open board’s Import / export menu. Review selected files and folders with paths only by default. Verify opt-in source handling, cancellation during a read, opening the new board and explicit saving.
13. Give an open code-map board direct access to folder refresh. Use the existing file and dependency review with Board tools closed. Verify availability on older maps, cancellation of a pending review, selective application, and explicit saving.

## Local prototype acceptance and next decision

The 13 code-map priorities above are complete on `ritishsajja-nested-boards-and-notes`. The [December 4 handoff](STATUS.md) records the browser walkthrough, production checks and local preview verification.

For milestone 7, use the daily task the owner wants to support to select the next feature.

| Next use case | What works today | Decision before implementation |
| --- | --- | --- |
| Refresh the same repository throughout the day | The user reselects a folder and reviews changes before applying them. Source text is opt-in. | Is remembering a chosen folder on Windows important enough to add desktop filesystem access? Confirm how the user can revoke access. |
| Use the map on a second device | Workspace JSON export and import transfers the full map manually. | Which devices need to sync, and what should happen when both have unsaved changes? |
| Share an architecture diagram with a reviewer | Mermaid export carries component labels and relationships. | Does the reviewer need an interactive board link? Decide which notes, files and source text the owner may disclose, and how to revoke the link. |
