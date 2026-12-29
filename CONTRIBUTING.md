# Contributing to Agent Blackboard MCP

Thank you for your interest in contributing to **Agent Blackboard MCP**!

## Development Prerequisites

- **Node.js** `>= 20.0.0` (tested on Node 20, 22, and 24)
- **Optional (Windows floating overlay)**: [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) and Microsoft Edge WebView2 Runtime (pre-installed on Windows 10/11)

## Common Commands

```bash
# Install dependencies
npm install

# Typecheck
npm run typecheck

# Run unit & integration test suite
npm test

# Build single-file MCP server (dist/server/index.js) + single-file UI (dist/ui/app.html)
npm run build

# Verify zero-node_modules execution, strict CSP, bundle budget, and zero console.log
npm run verify:dist

# (Windows) Build native floating Desktop Pet overlay (dist/desktop/AgentBlackboardOverlay.exe)
npm run build:desktop

# (Windows) Build everything
npm run build:all

# Launch standalone floating overlay locally without an MCP host
npm run overlay
```

## Architectural Invariants (Please Preserve)

1. **Zero `console.log` in server/shared code**: `stdout` is strictly reserved for stdio MCP JSON-RPC frames. Write diagnostics to `process.stderr.write` only. Enforced by `npm run verify:dist`.
2. **Zero runtime `node_modules`**: `dist/server/index.js` is bundled by `tsup` with all dependencies inlined and an LF `#!/usr/bin/env node` shebang. Avoid adding native Node addons.
3. **Pure human-readable Markdown in `.blackboard/`**: Never write JSON metadata, proposal queues, or window state into user repositories. Keep metadata strictly in the global data directory (`--data-dir`).
4. **No artificial character limits**: Do not add arbitrary `maxLength` caps on Goals, TODOs, Notes, titles, or summaries.
5. **Human-first approval**: Document auto-imports must always enter the Proposal Approval Queue (`forceQueue: true`), and AI agents must never auto-approve proposals without explicit user instruction.
6. **Strict CSP self-contained UI**: `dist/ui/app.html` must not load external HTTP/HTTPS scripts, fonts, or stylesheets.
7. **Complete MCP Tool Annotations**: Every tool registered in `src/server/mcp-server.ts` (both model-visible and app-only, including all future tools) MUST explicitly declare all four boolean MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) as inline boolean literals matching the handler's actual behavior. Enforced automatically by `tests/mcp-server.test.ts`.

## Pull Request Checklist

- [ ] `npm run typecheck` passes with 0 errors
- [ ] `npm test` passes (add tests for new storage/codec/import/MCP behaviors)
- [ ] `npm run build && npm run verify:dist` passes
- [ ] If touching `desktop/win-overlay/`, `npm run build:desktop` succeeds on Windows
