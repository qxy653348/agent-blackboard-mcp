---
name: blackboard
description: Read and propose concise updates to the user's Agent Blackboard (小黑板 / 目标板 / 待办清单 / 子黑板). Activate on demand when the user asks to check, open, or sync goals, TODOs, or constraints with the blackboard.
---

# Agent Blackboard Workflow

Use the `blackboard` MCP tools to collaborate with the user's human-first project master blackboard and per-conversation sub-boards.

## When to Activate

Activate only when the user explicitly references the blackboard / 小黑板 / 目标板 / 待办清单 / 子黑板, or asks to record agreed steps, check remaining TODOs, or switch boards. Do not read or propose updates on unrelated turns.

## Rules

1. **Read before proposing**: Always call `read_blackboard` before calling `propose_blackboard_update` so you do not duplicate existing TODOs or notes, and so you have accurate `todoId` / `noteId` references.
2. **Keep proposals crisp and structured**: Prefer concise, actionable TODO items and bullet constraints in `propose_blackboard_update` (there is no artificial character cap, but avoid verbose essays). Always provide a short `summary` describing the intent of the proposal.
3. **Human approval first**: By default, proposals enter the pending queue for the user to review in the Blackboard UI. **Never** call `review_proposal` to accept or dismiss a proposal unless the user explicitly instructs you to approve or dismiss that proposal in a text-only client without UI.
4. **Opening the floating blackboard**: When the user asks to open or switch to a project or sub-board, call `open_blackboard` with the matching `projectPath` / `subBoard` arguments to launch or focus the always-on-top floating Desktop Pet blackboard window.
5. **Respect pure Markdown**: The project's `.blackboard/*.md` files are human-owned Markdown; avoid editing them directly with shell or file tools when the MCP blackboard tools are available, so revision safety and the proposal queue remain intact.
