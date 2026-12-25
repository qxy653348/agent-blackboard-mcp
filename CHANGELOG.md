# Changelog

All notable changes to **Agent Blackboard MCP** are documented in this file.

## [0.1.0] - 2026-12-25

### Added
- **Hybrid Storage & Lossless Bidirectional Markdown Codec**:
  - Pure human-readable Markdown inside `<project>/.blackboard/project.md` (Master Board) and `.blackboard/boards/<slug>.md` (Sub-boards), with zero JSON pollution inside project repositories.
  - Global metadata store (`index.json`, `meta.json`, `proposals.json`, direct-write `snapshots/`, and `overlay-window.json`) in `--data-dir` / `${PLUGIN_DATA}` / `~/.agent-blackboard/`.
  - Lossless preservation of unknown custom Markdown sections (`extraSections`), English/Chinese heading aliases, multiline indented TODOs/Notes, deterministic item IDs, atomic writes with Windows `EPERM`/`EBUSY` retry backoff, and optimistic `revision` conflict detection.
  - Per-project `hybrid` ↔ `global-only` switching and `.git/info/exclude` helper (including Git worktree support).
- **Human-First Proposal Queue & Optional Direct-Write Undo**:
  - Default Proposal Approval Queue (`Accept All`, selective checkbox accept, inline edit-before-accept, `Dismiss`).
  - Optional per-board Direct-Write mode with automatic byte-level snapshots and 1-click Undo.
  - Zero artificial character caps across Goal, TODO, Notes, titles, and summaries.
- **Smart Document Auto-Import**:
  - Scan project documentation (`docs/`, `README*.md`, `TODO*.md`, etc.) or paste raw notes/PRD markdown directly in the UI.
  - Automatically classifies Goal, TODOs (checkboxes & Markdown feature tables), and Notes/Constraints while deduplicating against existing board items.
  - Always routes imported operations through the Proposal Approval Queue (`forceQueue: true`) for explicit human review and checkbox/inline confirmation.
- **Native Windows Floating Desktop Pet Overlay (`.NET 8 + WebView2`)**:
  - Zero Windows taskbar button and hidden from `Alt+Tab` (`ShowInTaskbar = false` + `WS_EX_TOOLWINDOW`).
  - Starts collapsed as a `44×44` floating Chalkboard icon anchored to the upper-left corner of Antigravity's conversation view; click to expand into a freely draggable, 8-edge resizable floating window, click `×` to collapse back into the icon.
  - Auto-follows Antigravity foreground visibility with optional global always-on-top pin (`📌`) and adjustable opacity.
  - Dynamic single-line auto-growing Goal editor, custom slim scrollbars, light/dark themes, and persisted window geometry.
- **Zero-Dependency Single-File Distribution & MCP Protocol**:
  - `tsup` single-file `dist/server/index.js` (zero runtime `node_modules`, zero `console.log`) + `vite-plugin-singlefile` `dist/ui/app.html` (< 1 MB combined) + single-file `dist/desktop/AgentBlackboardOverlay.exe`.
  - 5 focused Model-visible MCP tools (`open_blackboard`, `read_blackboard`, `propose_blackboard_update`, `list_blackboards`, `review_proposal`), 10 App-only tools, loopback HTTP+SSE bridge (24-byte random hex token), `ui://blackboard/app.html` resource, and on-demand `skills/blackboard/SKILL.md`.
