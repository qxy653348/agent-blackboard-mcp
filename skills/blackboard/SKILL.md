---
name: blackboard
description: Read and propose concise updates to the user's Agent Blackboard (小黑板 / 目标板 / 待办清单 / 学习黑板 / 子黑板). Activate on demand when the user asks to check, open, or sync goals, TODOs, constraints, or learning concepts/questions with the blackboard.
---

# Agent Blackboard Workflow

Use the `blackboard` MCP tools to collaborate with the user's human-first project master blackboard and per-conversation sub-boards across **Task Mode** (`Goal / TODO / Notes`) and **Learning Mode** (`Understanding / Questions / Concepts / Pitfalls`).

## When to Activate

Activate only when the user explicitly references the blackboard / 小黑板 / 目标板 / 待办清单 / 学习黑板 / 子黑板, or asks to record agreed steps, review study takeaways, quiz concepts, check remaining TODOs/questions, or switch boards. Do not read or propose updates on unrelated turns.

## Rules

1. **Read before proposing**: Always call `read_blackboard` before calling `propose_blackboard_update` so you know whether the target board is in `task` or `learning` mode, avoid duplicating items, and have accurate `todoId` / `questionId` / `noteId` references.
2. **Match the board mode**:
   - **Task Mode**: Propose concise `set_goal`, `add_todo` / `toggle_todo` / `update_todo`, and `add_note` constraints.
   - **Learning Mode**: Act as an active-recall learning coach. Use `set_goal` for a 1–3 sentence Feynman understanding, `add_question` / `resolve_question` (with `convertToConcept` when a doubt turns into a takeaway), `add_todo` / `set_concept_mastery` (`mastery`: `'new' | 'fuzzy' | 'mastered'`, plus short `detail` answer for flashcard masking), and `add_note` for common pitfalls/comparisons. When Creating a study sub-board, pass `mode: "learning"` on `create_sub_board`.
3. **Human approval first**: By default, proposals enter the pending queue for the user to review in the Blackboard UI. **Never** call `review_proposal` to accept or dismiss a proposal unless the user explicitly instructs you to approve or dismiss that proposal in a text-only client without UI.
4. **Opening the floating blackboard**: When the user asks to open or switch to a project or sub-board, call `open_blackboard` with the matching `projectPath` / `subBoard` arguments to launch or focus the always-on-top floating Desktop Pet blackboard window.
5. **Respect pure Markdown**: The project's `.blackboard/*.md` files are human-owned Markdown; avoid editing them directly with shell or file tools when the MCP blackboard tools are available, so revision safety and the proposal queue remain intact.
