# Changelog

All notable changes to **Agent Blackboard MCP** are documented in this file.

## [0.5.0] - 2027-01-02

### Added
- **Dual-Mode Task & AI Co-Learning Blackboard (`task` ↔ `learning`)**:
  - Switch any project master board or sub-board between **Task Mode** (`Goal / TODO / Notes`) and **Learning Mode** (`💡 Understanding / ❓ Questions / 🧩 Concepts / ⚠️ Pitfalls`) — or mix task and learning sub-boards inside the same project with 100% lossless bidirectional Markdown conversion.
  - **4-Section Active-Recall Learning Layout**:
    - **💡 Understanding (Feynman Summary)**: write 1–3 sentences in your own words and click **`🎓 检验` (Verify)** to dispatch a Socratic critique prompt to the AI tutor.
    - **❓ Questions & Blockers**: park mid-study confusions without losing focus, click **`▶`** to ask AI in context, or click **`✨`** to resolve and **convert a question into a Concept Card** in one step.
    - **🧩 Concepts & 3-State Mastery (`○ new` → `◐ fuzzy` → `● mastered`)**: supports inline collapsible answers (`Prompt :: Answer` syntax, safely ignoring Rust/C++ `::` paths and URLs) and a 1-click **`👁 遮盖` (Flashcard Mask)** header toggle for active recall self-testing.
    - **⚠️ Pitfalls, Comparisons & References**: collapsible section for common misconceptions, counterexamples, and source page/line anchors.
  - **AI Co-Learning Closed Loop**:
    - Added **`🎲 抽查 1 题` (Random Quiz)** in the learning footer (weighted to prioritize `◐ fuzzy` concepts first, then unlearned concepts & open questions, then spaced review of mastered concepts).
    - Upgraded Context Capsule (`📎 带学情给 AI`) to attach a structured **Learning Profile** (master track, Feynman understanding, open questions, fuzzy concepts to reinforce, and mastered concepts to skip repeating).
    - Extended `propose_blackboard_update` & Proposal Approval Queue with `set_board_mode`, `add_question`, `resolve_question` (with atomic `convertToConcept`), `update_question`, `remove_question`, and `set_concept_mastery`, plus learning-aware Smart Document Auto-Import (`📥`) and Weekly Study Report export.
    - Added a **Cross-Board Fuzzy & Blocker Review View** (`🎯 待强化 / 卡点汇总`) in the wide Global Dashboard (`>= 640px`).

### Improved
- **Complete MCP Tool Annotations & Automated Guardrail**:
  - Added explicit boolean MCP `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) across all 16 registered tools (5 model-visible + 11 app-only) in `src/server/mcp-server.ts`, matching each handler's actual runtime behavior for MCP host safety prompts and directory submission compliance (OpenAI / Claude / M8ven).
  - Added a regression test guardrail in `tests/mcp-server.test.ts` and documented the invariant in `CONTRIBUTING.md` and `docs/MCP_SPEC.md` so any future MCP tool must declare all four explicit boolean hints.
- **Expanded Test Suite**:
  - Added comprehensive dual-mode codec, lossless mode switching, MCP AI co-learning proposal/import, and quiz prioritization tests in `tests/learning-mode.test.ts` (74 tests total across 13 test files).

## [0.4.0] - 2026-12-27

### Added
- **Cross-Platform Native Desktop Pet Overlays (Windows + macOS + Linux)**:
  - **macOS Native Overlay** (`desktop/macos-overlay/`): zero-Dock, zero-`Cmd+Tab` floating `NSPanel` (`NSApplication.ActivationPolicy.accessory`) + `WKWebView`, Carbon `RegisterEventHotKey` global hotkey (requires zero Accessibility TCC prompts), Antigravity window bounds & foreground tracking, companion/anchor positioning, and Unix domain socket single-instance IPC — compiled as a universal (`arm64` + `x86_64`) binary `dist/desktop/agent-blackboard-overlay-darwin`.
  - **Linux Native Overlay** (`desktop/linux-overlay/`): zero-taskbar, zero-pager borderless GTK3 utility window + `WebKitGTK` (`webkit2gtk-4.1` / `4.0`) + X11/XWayland `XGrabKey` global hotkey (with CapsLock/NumLock masks and safe `BadAccess` conflict detection), `_NET_ACTIVE_WINDOW` Antigravity foreground tracking, 8-edge native resize, and Unix domain socket single-instance IPC (`dist/desktop/agent-blackboard-overlay-linux-x64`).
  - **Unified Cross-Platform WebView Bridge & Launcher**: upgraded `desktop-host.ts` to bridge Windows `WebView2` (`window.chrome.webview`) and macOS/Linux `WebKit` (`window.webkit.messageHandlers.blackboard` + `window.__BLACKBOARD_ON_NATIVE__`), and updated `overlay-launcher.ts` + `install-antigravity` to resolve, `chmod +x`, and bundle all three OS binaries inside one unified `< 2 MB` package.
- **Interactive Global Hotkey Keyboard Recorder**:
  - Added a live **`录制` (Record)** button right next to the global hotkey selector in `⚙` Settings (`HeaderBar.tsx`), supporting direct keyboard shortcut recording (`Esc` to cancel, `Backspace`/`Delete` to disable), physical `KeyboardEvent.code` normalization (handling macOS `Option` dead-keys and `Shift+Digit` symbols cleanly), typing-safety validation, temporary native hotkey suspension while recording (`set-hotkey-recording`), and expanded `F1`–`F24` / `Space` / navigation / punctuation key support across Windows, macOS, and Linux.
- **Three-OS CI/Release Pipeline & npm Public Package Closed-Loop**:
  - Upgraded `.github/workflows/ci.yml` and `.github/workflows/release.yml` to compile and verify all three native overlays (`windows-latest`, `macos-latest`, `ubuntu-latest`) and package them into a single unified plugin zip & npm tarball.
  - Added dual-mode automated npm publishing with provenance (`--provenance --access public`) supporting both zero-secret **npm OIDC Trusted Publishing** (`id-token: write`) and `NPM_TOKEN`, idempotent duplicate-version detection, manual `workflow_dispatch` tag re-runs, and `package.json` ↔ `plugin.json` version parity checks in `verify:dist`.
- **Expanded Test Suite**:
  - Added 7 new unit tests in `tests/hotkey-and-cross-platform.test.ts` covering hotkey keyboard recording, macOS Option dead-key normalization, cross-platform binary resolution, and unified 3-OS plugin installation (68 tests total across 12 test files).

## [0.3.0] - 2026-12-27

### Added
- **Opt-In Third-Party Desktop Pet Integration (Companion Mode + Embed Mode)**:
  - **Companion Mode** (`--companion` / `--hide-orb`): hides the built-in `44×44` corner orb so any external desktop pet (Unity, Live2D, Python, C#, Electron, Tauri) can act as the trigger icon.
  - Added CLI service discovery & control subcommands (`status --json`, `badge --json`, `open`, `toggle`, `hide`, `serve-bridge [--port <n>]`) with screen-coordinate `--anchor-x` / `--anchor-y` placement (auto-flips cleanly near screen edges).
  - Added token-authenticated local HTTP endpoints (`GET /api/badge`, `POST /api/window/{open,toggle,hide}`), SSE `badge` & `window` events, and local-origin CORS (`localhost` / `127.0.0.1` / `tauri://` / `app://`).
  - **Embed Mode** (`?embed=1&theme=dark|light&transparent=1`): hides window chrome & orb for direct embedding inside another pet's WebView/iframe, with bidirectional `postMessage` events (`blackboard:ready`, `blackboard:badge`, `blackboard:dispatch-todo`, `blackboard:close`, `blackboard:set-theme`, `blackboard:select-board`, `blackboard:refresh`) and a 1-click "Copy Embed URL" button in `⚙` Settings.
  - Added developer integration guide [docs/EMBEDDING.md](./docs/EMBEDDING.md) and interactive zero-dependency demo [examples/pet-embed-demo.html](./examples/pet-embed-demo.html).
- **Live External Markdown Auto-Sync (`BoardFileWatcher`)**:
  - Watches the active project's `.blackboard/` and `.blackboard/boards/` directories with 250ms debounce and self-write echo suppression so edits made in external editors sync automatically to the floating blackboard via SSE.
- **Weekly Progress Report Export & Quick Search**:
  - Added `app_export_report` tool and 1-click **Copy Weekly Report Markdown** button in `⚙` Settings, aggregating completed/open TODOs and constraints across the master board and sub-boards.
  - Added `🔍` Quick Search bar (`Ctrl/Cmd+F`) filtering TODOs (auto-revealing completed matches) and Notes in real time, plus clickable jump chips for matching active and archived sub-boards.
- **Unified Tactile Notes UX**:
  - Upgraded `NotesSection` to match TODOs: pure selectable/copyable text, inline `✎` edit button, grab-and-follow floating card drag-and-drop from the right-side blank area or left grip handle, and multi-line paste batch creation.
- **Expanded Test Suite**:
  - Added 5 new test cases across `tests/board-watcher.test.ts`, `tests/companion-embed.test.ts`, `tests/todo-helpers.test.ts`, and `tests/installer.test.ts` (61 tests total across 11 test files).

## [0.2.0] - 2026-12-26

### Added
- **System-Wide Global Hotkey (`Ctrl+Alt+Shift+B`, customizable) on Windows**:
  - Registers a Win32 global hotkey (`MOD_NOREPEAT`) in the native Desktop Pet overlay so pressing `Ctrl+Alt+Shift+B` from any application toggles between expanded/focused blackboard and collapsed corner icon without conflicting with Antigravity's built-in `Ctrl+Alt+B` sidebar shortcut, automatically restoring focus to your previous window upon collapse.
  - Gracefully detects conflicts if another application already owns the shortcut, surfaces live registration status in tooltips and the `⚙` Settings panel, and lets you switch presets (`Ctrl+Alt+Shift+B` / `Ctrl+Alt+K` / `Alt+Shift+B` / `Ctrl+Alt+O`) or disable it anytime (persisted in `overlay-window.json`).
  - Added NamedPipe `QUIT` (`--quit`) IPC support in the Windows overlay for cleaner upgrades.
- **Tactile TODO Drag-and-Drop Sorting & Multi-Line Bulk Paste**:
  - Added grab-and-follow floating card drag-and-drop with real-time slot shifting when dragging from the blank area to the right of TODO text or the left grip handle (`GripVertical`) inside WebView2 and standard MCP App iframes (preserving `Alt+↑/↓` keyboard shortcuts).
  - Kept TODO text purely selectable and copyable (`Ctrl+C`) without accidental click-to-edit triggers, adding an inline edit pencil (`✎`) button in the hover action bar.
  - Pasting multi-line text into the `+ 添加待办` quick-add input automatically splits lines into TODO items (preserving Markdown `- [ ]` / `- [x]`, Unicode `☐` / `✅`, bullets, and numbered lists including Chinese `1、`), saving atomically in one disk write.
  - Added a React `ErrorBoundary` recovery shell in `src/ui/main.tsx`.
- **Scoped npm Package (`@qxy653348/agent-blackboard-mcp`) & One-Click Installer CLI**:
  - Migrated package name to `@qxy653348/agent-blackboard-mcp` with `"publishConfig": { "access": "public" }` and bundled `dist/desktop/AgentBlackboardOverlay.exe` + plugin manifests inside the npm package for 1-step offline Windows installation.
  - Added `npx @qxy653348/agent-blackboard-mcp install-antigravity [--dir <path>] [--no-auto-overlay]` and `uninstall-antigravity [--dir <path>]` CLI commands, including live rename-aside replacement when upgrading a running Windows overlay executable and safety checks that preserve user blackboard data.
- **Expanded Test & Distribution Verification**:
  - Added 16 new Vitest unit tests covering drag-reorder edge cases, multi-line paste parsing, CLI arg parsing, and Antigravity plugin install/uninstall flows (56 tests total across 9 test files).
  - Extended `npm run verify:dist` to execute an isolated zero-`node_modules` `install-antigravity` smoke check.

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
