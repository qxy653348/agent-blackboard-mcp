import type {
  BoardDocument,
  ProjectSummary,
  SubBoardSummary,
  TodoItem,
} from '../../shared/types.js';

export interface FormatBoardTextOptions {
  includeCompleted?: boolean;
  includeIds?: boolean;
}

/**
 * Formats a BoardDocument into clean, scannable Markdown text for model consumption
 * or text-only MCP hosts.
 */
export function formatBoardText(
  board: BoardDocument,
  options?: FormatBoardTextOptions,
): string {
  const includeCompleted = options?.includeCompleted ?? true;
  const includeIds = options?.includeIds ?? false;

  const lines: string[] = [];
  const scopeLabel = board.scope === 'project' ? 'Project Master Board' : `Sub-board (${board.subBoardSlug})`;
  lines.push(`# ${board.title} [${scopeLabel}]`);

  if (board.goal.trim().length > 0) {
    lines.push('', '## Goal', board.goal.trim());
  }

  const todos = includeCompleted ? board.todos : board.todos.filter((t) => !t.done);
  const doneCount = board.todos.filter((t) => t.done).length;
  lines.push('', `## TODO (${doneCount}/${board.todos.length} done)`);
  if (todos.length === 0) {
    lines.push('(none)');
  } else {
    for (const todo of todos) {
      const box = todo.done ? '[x]' : '[ ]';
      const idSuffix = includeIds ? ` [${todo.id}]` : '';
      lines.push(`- ${box} ${todo.text}${idSuffix}`);
    }
  }

  if (board.notes.length > 0) {
    lines.push('', '## Notes');
    for (const note of board.notes) {
      const idSuffix = includeIds ? ` [${note.id}]` : '';
      lines.push(`- ${note.text}${idSuffix}`);
    }
  }

  if (board.extraSections.length > 0) {
    for (const extra of board.extraSections) {
      lines.push('', extra.heading);
      if (extra.rawContent.trim().length > 0) {
        lines.push(extra.rawContent);
      }
    }
  }

  return lines.join('\n');
}

export interface ContextCapsuleInput {
  projectName: string;
  masterBoard: BoardDocument;
  activeSubBoard: BoardDocument | null;
}

/**
 * Builds the concise, zero-fluff context text attached via updateModelContext
 * (or copied to clipboard in fallback hosts).
 */
export function formatContextCapsule(input: ContextCapsuleInput): string {
  const { projectName, masterBoard, activeSubBoard } = input;
  const lines: string[] = [];

  if (activeSubBoard) {
    lines.push(`[Agent Blackboard] ${projectName} / ${activeSubBoard.title}`);
    if (masterBoard.goal.trim().length > 0) {
      lines.push(`Project Goal: ${masterBoard.goal.trim()}`);
    }
    if (activeSubBoard.goal.trim().length > 0) {
      lines.push(`Current Task Goal: ${activeSubBoard.goal.trim()}`);
    }

    const openTodos = activeSubBoard.todos.filter((t) => !t.done);
    if (openTodos.length > 0) {
      lines.push('', 'Open TODOs:');
      for (const todo of openTodos) {
        lines.push(`- [ ] ${todo.text}`);
      }
    } else if (activeSubBoard.todos.length > 0) {
      lines.push('', `All ${activeSubBoard.todos.length} TODOs in this sub-board are completed.`);
    }

    const combinedNotes = [
      ...activeSubBoard.notes.map((n) => n.text),
      ...masterBoard.notes.map((n) => `[Project] ${n.text}`),
    ];
    if (combinedNotes.length > 0) {
      lines.push('', 'Constraints / Notes:');
      for (const note of combinedNotes) {
        lines.push(`- ${note}`);
      }
    }
    return lines.join('\n');
  }

  lines.push(`[Agent Blackboard] ${projectName} (Project Master)`);
  if (masterBoard.goal.trim().length > 0) {
    lines.push(`Goal: ${masterBoard.goal.trim()}`);
  }

  const openTodos = masterBoard.todos.filter((t) => !t.done);
  if (openTodos.length > 0) {
    lines.push('', 'Open TODOs:');
    for (const todo of openTodos) {
      lines.push(`- [ ] ${todo.text}`);
    }
  } else if (masterBoard.todos.length > 0) {
    lines.push('', `All ${masterBoard.todos.length} master TODOs are completed.`);
  }

  if (masterBoard.notes.length > 0) {
    lines.push('', 'Constraints / Notes:');
    for (const note of masterBoard.notes) {
      lines.push(`- ${note.text}`);
    }
  }

  return lines.join('\n');
}

/**
 * Builds the concise dispatch message sent when the user clicks the play button on a single TODO.
 */
export function buildTodoDispatchPrompt(
  masterGoal: string,
  board: BoardDocument,
  todo: TodoItem,
): string {
  const lines: string[] = [];
  lines.push(`Please work on this TODO from the blackboard (${board.title}):`);
  lines.push(`- [ ] ${todo.text}`);

  if (board.scope === 'sub' && masterGoal.trim().length > 0) {
    lines.push('', `Project Goal: ${masterGoal.trim()}`);
  }
  if (board.goal.trim().length > 0) {
    lines.push(
      `${board.scope === 'sub' ? 'Sub-board Goal' : 'Project Goal'}: ${board.goal.trim()}`,
    );
  }
  if (board.notes.length > 0) {
    lines.push('', 'Key Constraints / Notes:');
    for (const note of board.notes) {
      lines.push(`- ${note.text}`);
    }
  }
  return lines.join('\n');
}

export function formatBlackboardListText(
  projects: ProjectSummary[],
  activeProjectId: string,
  subBoards: SubBoardSummary[],
): string {
  const lines: string[] = [];
  lines.push('# Registered Blackboard Projects');
  for (const proj of projects) {
    const marker = proj.projectId === activeProjectId ? '*' : '-';
    const pendingTag = proj.pendingProposalCount > 0 ? `, ${proj.pendingProposalCount} pending proposals` : '';
    const location = proj.rootPath ?? 'Global Scratchpad';
    lines.push(
      `${marker} ${proj.name} (${proj.projectId}) — ${proj.openTodoCount} open TODOs, ${proj.subBoardCount} sub-boards${pendingTag} [${proj.storageMode}] (${location})`,
    );
  }

  lines.push('', '# Active Project Sub-boards');
  if (subBoards.length === 0) {
    lines.push('(no sub-boards)');
  } else {
    for (const sb of subBoards) {
      const pin = sb.pinned ? '[pinned] ' : '';
      const status = sb.status === 'archived' ? ' (archived)' : '';
      const prop = sb.pendingProposalCount > 0 ? `, ${sb.pendingProposalCount} proposals` : '';
      lines.push(
        `- ${pin}${sb.title} (slug: ${sb.slug})${status} — ${sb.todoDone}/${sb.todoTotal} done, mode=${sb.writeMode}${prop}`,
      );
    }
  }

  return lines.join('\n');
}

export interface WeeklyReportSubBoardInput {
  summary: SubBoardSummary;
  board: BoardDocument;
}

export interface WeeklyReportInput {
  projectName: string;
  masterBoard: BoardDocument;
  subBoards: WeeklyReportSubBoardInput[];
  generatedAt?: Date;
}

export interface WeeklyReportResult {
  markdown: string;
  stats: {
    completedCount: number;
    openCount: number;
    noteCount: number;
    subBoardCount: number;
  };
}

/**
 * Generates a clean, ready-to-share project progress / weekly report Markdown
 * aggregating the master board and sub-boards.
 */
export function formatWeeklyReportMarkdown(input: WeeklyReportInput): WeeklyReportResult {
  const dateStr = (input.generatedAt ?? new Date()).toISOString().slice(0, 10);
  const completed: string[] = [];
  const open: string[] = [];
  const notes: string[] = [];

  for (const todo of input.masterBoard.todos) {
    const entry = `- [主黑板] ${todo.text}`;
    if (todo.done) completed.push(entry);
    else open.push(entry);
  }
  for (const note of input.masterBoard.notes) {
    notes.push(`- ${note.text}`);
  }

  for (const { summary, board } of input.subBoards) {
    const tag = summary.status === 'archived' ? `${board.title} · 已归档` : board.title;
    for (const todo of board.todos) {
      const entry = `- [${tag}] ${todo.text}`;
      if (todo.done) completed.push(entry);
      else open.push(entry);
    }
  }

  const lines: string[] = [`# ${input.projectName} — 进度周报 (${dateStr})`];

  if (input.masterBoard.goal.trim().length > 0) {
    lines.push('', `> 项目目标：${input.masterBoard.goal.trim().replace(/\r?\n+/g, ' ')}`);
  }

  lines.push('', `## ✅ 已完成 (${completed.length})`);
  if (completed.length > 0) {
    lines.push(...completed);
  } else {
    lines.push('- （暂无已完成待办）');
  }

  lines.push('', `## 🔄 进行中 / 待办 (${open.length})`);
  if (open.length > 0) {
    lines.push(...open);
  } else {
    lines.push('- （全部待办已清零）');
  }

  if (notes.length > 0) {
    lines.push('', `## 📌 关键约束 / 备忘 (${notes.length})`, ...notes);
  }

  return {
    markdown: lines.join('\n'),
    stats: {
      completedCount: completed.length,
      openCount: open.length,
      noteCount: notes.length,
      subBoardCount: input.subBoards.length,
    },
  };
}
