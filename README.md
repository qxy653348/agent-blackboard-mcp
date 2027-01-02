# Agent Blackboard MCP

> A lightweight, human-first **Floating Desktop Pet Blackboard** (Project Master Board + Per-Conversation Sub-boards) MCP server, synced with clean project Markdown.

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/qxy653348/agent-blackboard-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/qxy653348/agent-blackboard-mcp/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/qxy653348/agent-blackboard-mcp?include_prereleases&label=Release)](https://github.com/qxy653348/agent-blackboard-mcp/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![MCP Apps](https://img.shields.io/badge/MCP%20Apps-SEP--1865-green.svg)](https://github.com/modelcontextprotocol/ext-apps)
[![M8ven Score](https://m8ven.ai/badge/mcp/qxy653348-agent-blackboard-mcp-qwcp78?v=67b698cee46b2c3a60144723a2973f05)](https://m8ven.ai/mcp/qxy653348-agent-blackboard-mcp-qwcp78?s=readme)

---

## Why Agent Blackboard?

AI coding agents often generate long, verbose plans and status logs. After a few turns of debugging, your real goal, constraints, and remaining TODOs get buried dozens of messages up — while docked sidebar panes steal precious editor/chat space.

**Agent Blackboard MCP** floats a tiny, human-owned scratchpad right at the upper-left corner of your workspace:

- **Cross-Platform Desktop-Pet Floating Overlay (Windows, macOS & Linux)**:
  - **Zero taskbar / Dock clutter**: hidden from the Windows taskbar & `Alt+Tab` (`WS_EX_TOOLWINDOW`), macOS Dock & `Cmd+Tab` (`NSPanel` `.accessory`), and Linux taskbar/pager (`GTK3` utility hint).
  - **Expand / Collapse icon & Recordable Global Hotkey (`Ctrl+Alt+Shift+B`)**: starts as a `44×44` floating Chalkboard icon anchored to the upper-left of Antigravity's conversation view; click or press **`Ctrl+Alt+Shift+B`** (freely recordable via keyboard in `⚙` Settings, avoiding Antigravity's built-in `Ctrl+Alt+B` sidebar shortcut) from any app to expand/focus or collapse back into the icon (restoring focus to your previous window). Freely draggable and 8-edge resizable.
  - **Smart Window Following**: automatically appears when Antigravity is focused and hides when you switch to other apps — or click `📌` to pin it globally always-on-top with adjustable opacity.
- **Two-Level Hierarchy + Dual-Mode (`Task` ↔ `Learning`)**: One **Project Master Blackboard** (`.blackboard/project.md`) plus lightweight **Sub-boards** (`.blackboard/boards/<slug>.md`). Switch any board between **Task Mode** (`Goal / TODO / Notes`) and **AI Co-Learning Mode** (`💡 Feynman Understanding + 🎓 Verify`, `❓ Open Questions + 1-click Convert to Concept`, `🧩 3-State Concepts ○/◐/● + 👁 Flashcard Mask`, `⚠️ Pitfalls`, `🎲 Random Quiz`, and `📎 Attach Learning Profile`) — or mix task and study sub-boards inside the same repo losslessly.
- **Smart Document Auto-Import (Human-Confirmed)**: Click `📥` to scan project docs (`docs/`, `README*.md`, `TODO*.md`) or paste raw PRD/notes. Automatically classifies **Goal / TODO / Notes**, deduplicates against existing items, and **always** routes changes into the Proposal Approval Queue so you check, edit, and confirm before anything is written.
- **Human-First Editing, Tactile Drag-Sort & Quick Search**: Dynamic auto-height Goal editor, selectable/copyable TODO & Note text (edit via `✎`), grab-and-follow floating card drag-and-drop from the blank right space or grip handle (plus `Alt+↑/↓`), multi-line paste batch creation, `Ctrl/Cmd+F` live search across items & archived sub-boards, and 1-click Weekly Report Markdown export — **no artificial character limits**.
- **AI Proposal Queue + Optional Direct-Write Undo**: By default, AI agents can read anytime via `read_blackboard`, while AI updates (`propose_blackboard_update`) enter a **Pending Proposals** queue for 1-click *Accept All / Selective Accept / Inline Edit & Accept / Dismiss* (or flip a per-board toggle for *Direct Write + 1-Click Undo*).
- **Pure Markdown + Live Auto-Sync**: Clean `.blackboard/project.md` and `.blackboard/boards/*.md` files stay human-readable and Git-friendly (preserving any custom `##` sections you edit externally), with automatic file-watcher sync when edited in external IDEs. Metadata, proposals, undo snapshots, and window state live cleanly in the global data directory.
- **Opt-In Third-Party Desktop Pet Integration**: Use standalone out of the box — or plug Agent Blackboard into your own AI desktop pet in 5 minutes via **Companion Mode** (`--companion`, `toggle --anchor-x --anchor-y`, `GET /api/badge`) or **Embed Mode** (`?embed=1&transparent=1` + `postMessage` events). See [docs/EMBEDDING.md](./docs/EMBEDDING.md).
- **Zero-Dependency Bundle & Cross-Host Compatible**: `tsup` single-file `dist/server/index.js` + `vite-plugin-singlefile` `dist/ui/app.html` (< 1 MB combined, zero runtime `node_modules`) + lightweight native overlays for Windows (`AgentBlackboardOverlay.exe`), macOS (`agent-blackboard-overlay-darwin`), and Linux (`agent-blackboard-overlay-linux-x64`) under 2 MB total. Also works via stdio in Claude Desktop, Cursor, and VS Code with clean Markdown fallback.

---

## Preview

<table>
  <tr>
    <td align="center" width="33%">
      <img src="./assets/screenshot-dark-proposal.png" alt="Dark Theme Sub-board & AI Proposal Approval" width="260" /><br />
      <sub><b>Dark Theme · Sub-board &amp; AI Proposal Queue</b><br />Pinned Master Goal + Checkbox / Inline-Edit Approval</sub>
    </td>
    <td align="center" width="33%">
      <img src="./assets/screenshot-doc-import.png" alt="Smart Document Auto-Import Drawer" width="260" /><br />
      <sub><b>Smart Document Auto-Import (📥)</b><br />Scan Project Docs or Paste → Human-Confirmed Proposals</sub>
    </td>
    <td align="center" width="33%">
      <img src="./assets/screenshot-light-board.png" alt="Light Theme Master Blackboard" width="260" /><br />
      <sub><b>Light Theme · Master Blackboard</b><br />Auto-Height Goal, Instant TODOs &amp; Pure Markdown Sync</sub>
    </td>
  </tr>
</table>

---

## Clean Markdown Format (Task Mode & Learning Mode)

```markdown
# Agent Blackboard MCP

## Goal
Build a lightweight, human-first floating blackboard MCP synced with clean project Markdown.

## TODO
- [x] Finalize hybrid storage & lossless Markdown codec
- [x] Build cross-platform floating Desktop Pet overlays & smart doc import
- [ ] Ship v0.5.0 dual-mode learning blackboard

## Notes
- Keep project Markdown pure; store metadata, proposals, and snapshots globally.
```

In **Learning Mode**, boards use clean 4-section Markdown with 3-state mastery (`[ ]` new, `[~]` fuzzy, `[x]` mastered) and inline flashcard answers (`Prompt :: Answer`):

```markdown
# Pin and Unpin

## Understanding
Pin guarantees to the compiler that a value will not move in memory before Drop, keeping self-referential pointers valid.

## Questions
- [ ] Why can a Future still be moved before its first poll?

## Concepts
- [~] Why Unpin does not mean "unpinning" :: Auto-trait marking types safe to move even when pinned
- [x] Why self-referential structs fear std::mem::swap :: Internal pointers still point to the old stack address

## Pitfalls
- Unpin is an opt-out from pinning constraints, not an unlock operation
```

---

## Installation

### Option 1: One-Click `npx` Install for Antigravity (Recommended)

```bash
npx -y @qxy653348/agent-blackboard-mcp install-antigravity
```

This installs the zero-dependency MCP server, single-file UI, Skill, and bundled native Desktop Pet overlays (Windows, macOS & Linux) directly into `~/.gemini/config/plugins/agent-blackboard/`. Reload or restart Antigravity to activate.

- Pass `--no-auto-overlay` to disable auto-spawning the corner icon on startup.
- Uninstall anytime with `npx -y @qxy653348/agent-blackboard-mcp uninstall-antigravity` (preserves all `.blackboard/*.md` files and metadata).

### Option 2: Pre-built Zero-Dependency Zip (GitHub Releases)

1. Download `agent-blackboard-plugin-v*.zip` from [GitHub Releases](https://github.com/qxy653348/agent-blackboard-mcp/releases).
2. Extract it to:
   - **Windows**: `%USERPROFILE%\.gemini\config\plugins\agent-blackboard\`
   - **macOS / Linux**: `~/.gemini/config/plugins/agent-blackboard/`
3. Restart or refresh plugins in Antigravity — no `node_modules` or build step required.

Native floating overlay runtime notes:
- **Windows**: uses WebView2 (pre-installed on Windows 10/11) and [.NET 8 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/8.0).
- **macOS**: uses built-in AppKit `NSPanel` + `WKWebView` (macOS 12+, Apple Silicon & Intel universal, zero extra runtime required).
- **Linux**: uses system `libgtk-3` + `libwebkit2gtk-4.1` + X11/XWayland.
Toggle anytime with **`Ctrl+Alt+Shift+B`** or click **`录制`** in `⚙` Settings to record any custom shortcut.

### Option 3: Build from Source

```bash
git clone https://github.com/qxy653348/agent-blackboard-mcp.git
cd agent-blackboard-mcp
npm install
# Builds MCP server + single-file UI + native floating overlay for your current OS (Win/macOS/Linux):
npm run build:all && npm run install:antigravity
```

### Option 4: Standard MCP Clients (Claude Desktop / Cursor / VS Code)

```json
{
  "mcpServers": {
    "agent-blackboard": {
      "command": "npx",
      "args": [
        "-y",
        "@qxy653348/agent-blackboard-mcp",
        "--no-auto-overlay"
      ]
    }
  }
}
```

### Standalone CLI Usage

```bash
# Launch the floating Desktop Pet overlay directly without an MCP host
npx -y @qxy653348/agent-blackboard-mcp --open-overlay --default-project /path/to/your/project

# Print version / CLI commands and flags
npx -y @qxy653348/agent-blackboard-mcp --help
```

CLI commands & flags:
- `install-antigravity [--dir <path>] [--no-auto-overlay]` — Install or upgrade the Antigravity plugin.
- `uninstall-antigravity [--dir <path>]` — Remove the installed Antigravity plugin (preserves your blackboard files).
- `status [--json]` / `badge [--json]` — Inspect the running bridge, embed URL, and open TODO / pending proposal counts.
- `open` / `toggle` / `hide` (`--companion`, `--anchor-x <px>`, `--anchor-y <px>`, `--project <path>`) — Companion trigger commands for third-party desktop pets.
- `serve-bridge [--port <n>]` — Run headless local HTTP+SSE bridge for embedding into another desktop pet (`?embed=1`).
- `--data-dir <path>` — Global directory for metadata, proposals, undo snapshots, and window layout (default `~/.agent-blackboard/` or Antigravity `${PLUGIN_DATA}`).
- `--default-project <path>` — Fallback project directory when the MCP client does not supply `roots/list`.
- `--open-overlay` — Start the local loopback bridge and launch the floating Desktop Pet overlay standalone.
- `--no-auto-overlay` — Do not auto-spawn the floating icon on stdio MCP startup (also `AGENT_BLACKBOARD_NO_AUTO_OVERLAY=1`).

---

## MCP Tool Surface

| Tool | Visibility | Purpose |
| :--- | :--- | :--- |
| `open_blackboard` | Model + App | Open or focus the floating blackboard (and switch to a project or sub-board) |
| `read_blackboard` | Model + App | Read current master board and/or active sub-board as clean Markdown |
| `propose_blackboard_update` | Model + App | Submit structured Goal / TODO / Notes / Sub-board updates to the human approval queue (or direct-write with undo snapshot if enabled) |
| `list_blackboards` | Model + App | List registered projects and sub-boards with open TODO & pending proposal counts |
| `review_proposal` | Model + App | Text-only fallback for accepting/dismissing a proposal when explicitly instructed by the user |

Eleven additional `app_*` tools (`visibility: ["app"]`) power instant UI editing, project/sub-board management, proposal resolution, direct-write undo, smart document scanning/import, weekly report export, and optional local Antigravity conversation binding over a loopback HTTP+SSE bridge (24-byte random hex token) and SEP-1865 `ui://blackboard/app.html`.

---

## Development & Verification

```bash
npm run typecheck      # Strict TypeScript check
npm test               # Vitest unit & integration suite (74 tests)
npm run build:all      # Bundle server (tsup) + UI (vite singlefile) + current OS native overlay
npm run verify:dist    # Verify zero console.log, CSP, version parity, size budget & isolated install
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [CHANGELOG.md](./CHANGELOG.md) for details.

---

## Documentation

Design & protocol documents (in Chinese):

- **[Product Requirements (`docs/PRD.md`)](./docs/PRD.md)** — Problem statement, user journeys, scope, and non-goals.
- **[System Architecture (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)** — Hybrid storage engine, lossless bidirectional Markdown codec, proposal state machine, and Desktop Pet overlay bridge.
- **[MCP & UI Specification (`docs/MCP_SPEC.md`)](./docs/MCP_SPEC.md)** — Tool contracts, loopback bridge & SEP-1865 `ui://` resource, and Antigravity plugin packaging.
- **[Development Plan (`docs/DEVELOPMENT_PLAN.md`)](./docs/DEVELOPMENT_PLAN.md)** — Milestones, test strategy, and risk mitigations.
- **[Desktop Pet Embedding Guide (`docs/EMBEDDING.md`)](./docs/EMBEDDING.md)** — Optional Companion Mode & `?embed=1` WebView/iframe integration for third-party AI desktop pets.

---

## License

[MIT](./LICENSE)
