import type { BoardDocument, ProposalOperation, TodoItem } from '../../shared/types.js';

/**
 * Pure browser-safe conversion of Windows or POSIX local path to file:/// URI.
 */
export function pathToFileUriClient(fsPath: string): string {
  const normalized = fsPath.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(normalized)) {
    const parts = normalized.split('/');
    const encoded = parts
      .map((seg, idx) => (idx === 0 ? seg : encodeURIComponent(seg)))
      .join('/');
    return `file:///${encoded}`;
  }
  const encoded = normalized
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return normalized.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below inside restricted iframes
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function buildClientTodoDispatchPrompt(
  masterGoal: string,
  board: BoardDocument,
  todo: TodoItem,
): string {
  const lines: string[] = [];
  lines.push(`请按小黑板执行以下待办（${board.title}）：`);
  lines.push(`- [ ] ${todo.text}`);

  if (board.scope === 'sub' && masterGoal.trim().length > 0) {
    lines.push('', `项目主目标：${masterGoal.trim()}`);
  }
  if (board.goal.trim().length > 0) {
    lines.push(`${board.scope === 'sub' ? '当前子黑板目标' : '项目目标'}：${board.goal.trim()}`);
  }
  if (board.notes.length > 0) {
    lines.push('', '关键约束 / 备忘：');
    for (const note of board.notes) {
      lines.push(`- ${note.text}`);
    }
  }
  return lines.join('\n');
}

export function describeProposalOp(op: ProposalOperation): {
  badge: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  text: string;
  editableField?: 'goal' | 'text' | 'title';
} {
  switch (op.op) {
    case 'set_goal':
      return { badge: '目标', tone: 'info', text: op.goal, editableField: 'goal' };
    case 'add_todo':
      return { badge: '+待办', tone: 'success', text: op.text, editableField: 'text' };
    case 'toggle_todo':
      return {
        badge: op.done ? '✓完成' : '○重开',
        tone: 'info',
        text: op.matchText ?? op.todoId ?? '切换待办状态',
      };
    case 'update_todo':
      return { badge: '改待办', tone: 'warning', text: op.text, editableField: 'text' };
    case 'remove_todo':
      return {
        badge: '-删待办',
        tone: 'danger',
        text: op.matchText ?? op.todoId ?? '删除待办',
      };
    case 'add_note':
      return { badge: '+约束', tone: 'success', text: op.text, editableField: 'text' };
    case 'update_note':
      return { badge: '改约束', tone: 'warning', text: op.text, editableField: 'text' };
    case 'remove_note':
      return {
        badge: '-删约束',
        tone: 'danger',
        text: op.matchText ?? op.noteId ?? '删除约束',
      };
    case 'create_sub_board':
      return {
        badge: '+子黑板',
        tone: 'success',
        text: `${op.title}${op.todos?.length ? ` (${op.todos.length} TODOs)` : ''}`,
        editableField: 'title',
      };
  }
}

export function createStandaloneDemoState() {
  const now = new Date().toISOString();
  return {
    activeProject: {
      projectId: '__global__',
      name: 'Global Scratchpad (Preview)',
      rootPath: null,
      storageMode: 'global-only' as const,
      gitExcluded: false,
      createdAt: now,
      lastOpenedAt: now,
    },
    resolutionSource: 'global' as const,
    viewMode: 'auto' as const,
    masterBoard: {
      scope: 'project' as const,
      projectId: '__global__',
      title: 'Agent Blackboard Preview',
      goal: 'Standalone preview outside an MCP host. Connect via Antigravity or an MCP Apps host for live disk persistence.',
      todos: [
        { id: 't_demo1', text: 'Pin your overarching project goal here', done: false },
        { id: 't_demo2', text: 'Create per-conversation sub-boards when multitasking', done: true },
      ],
      notes: [
        { id: 'n_demo1', text: 'Clean .blackboard/*.md stays human-readable and Git-friendly' },
      ],
      extraSections: [],
      filePath: '~/.agent-blackboard/global-boards/__global__/project.md',
      revision: 'demo000000000000',
      updatedAt: now,
    },
    activeSubBoard: null,
    subBoards: [],
    projects: [
      {
        projectId: '__global__',
        name: 'Global Scratchpad (Preview)',
        rootPath: null,
        storageMode: 'global-only' as const,
        gitExcluded: false,
        subBoardCount: 0,
        openTodoCount: 1,
        pendingProposalCount: 0,
        lastOpenedAt: now,
      },
    ],
    pendingProposals: [],
    writeModes: { master: 'proposal' as const, activeSub: null },
    undoAvailable: { master: null, activeSub: null },
    uiPrefs: {
      notesExpanded: true,
      completedExpanded: false,
      masterGoalExpanded: false,
    },
    gitRepo: false,
    antigravityConversationsAvailable: false,
    formattedContextCapsule: '[Agent Blackboard] Standalone Preview',
  };
}
