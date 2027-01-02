import type {
  BoardDocument,
  BoardMode,
  ProposalOperation,
  QuestionItem,
  TodoItem,
} from '../../shared/types.js';
import { getClientTodoMastery } from './todo-helpers.js';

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

export function buildClientFeynmanCheckPrompt(
  masterGoal: string,
  board: BoardDocument,
): string {
  const lines: string[] = [];
  lines.push(`请作为严格且善用苏格拉底追问的导师，检验我对「${board.title}」的费曼理解：`);
  lines.push(`> ${board.goal.trim()}`);
  lines.push(
    '',
    '1. 请指出这段理解里准确的部分，以及遗漏的前提条件、潜在误区或反例；',
    '2. 再追问我 1 个简短场景题来确认我是否真正吃透（若有值得沉淀的易错点或概念卡，可提案更新到我的学习小黑板）。',
  );
  if (board.scope === 'sub' && masterGoal.trim().length > 0) {
    lines.push('', `所属课程 / 学习主线：${masterGoal.trim()}`);
  }
  return lines.join('\n');
}

export function buildClientQuestionDispatchPrompt(
  masterGoal: string,
  board: BoardDocument,
  question: QuestionItem,
): string {
  const lines: string[] = [];
  lines.push(`请帮我讲透学习小黑板「${board.title}」中的这个疑问卡点：`);
  lines.push(`- ❓ ${question.text}`);
  if (board.scope === 'sub' && masterGoal.trim().length > 0) {
    lines.push('', `学习主线：${masterGoal.trim()}`);
  }
  if (board.goal.trim().length > 0) {
    lines.push(`我目前的核心理解：${board.goal.trim()}`);
  }
  const mastered = board.todos.filter((t) => getClientTodoMastery(t) === 'mastered');
  if (mastered.length > 0) {
    lines.push(`我已掌握的前置概念（无需重复铺垫）：${mastered.map((t) => t.text).slice(0, 6).join('；')}`);
  }
  lines.push(
    '',
    '请用直观心智模型 + 简短例子解答；解答清楚后可提交小黑板提案将该疑问标记解决并转化为一条概念卡。',
  );
  return lines.join('\n');
}

export function buildClientConceptQuizPrompt(
  masterGoal: string,
  board: BoardDocument,
  concept: TodoItem,
): string {
  const mastery = getClientTodoMastery(concept);
  const masteryLabel =
    mastery === 'fuzzy' ? '◐ 模糊待强化' : mastery === 'mastered' ? '● 已掌握（抽查巩固）' : '○ 初学';
  const lines: string[] = [];
  lines.push(`请围绕我学习小黑板「${board.title}」中的这个知识点考考我（当前状态：${masteryLabel}）：`);
  lines.push(`- 知识点：${concept.text}`);
  if (concept.detail) {
    lines.push(`- 我记的折叠要点（请先不要直接剧透，用来检验我能否活学活用）：${concept.detail}`);
  }
  if (board.scope === 'sub' && masterGoal.trim().length > 0) {
    lines.push('', `学习主线：${masterGoal.trim()}`);
  }
  lines.push(
    '',
    '请出一道简短、反直觉或贴近实战的追问/小测题，等我回答后再揭晓点评，并根据我的表现提案更新掌握度。',
  );
  return lines.join('\n');
}

export function describeProposalOp(
  op: ProposalOperation,
  boardMode: BoardMode = 'task',
): {
  badge: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  text: string;
  editableField?: 'goal' | 'text' | 'title';
} {
  const isLearning = boardMode === 'learning';
  switch (op.op) {
    case 'set_goal':
      return {
        badge: isLearning ? '核心理解' : '目标',
        tone: 'info',
        text: op.goal,
        editableField: 'goal',
      };
    case 'set_board_mode':
      return {
        badge: '切模式',
        tone: 'info',
        text: op.mode === 'learning' ? '切换为学习模式 (Learning)' : '切换为任务模式 (Task)',
      };
    case 'add_todo': {
      const display = op.detail ? `${op.text} :: ${op.detail}` : op.text;
      const badge =
        isLearning || op.mastery || op.detail
          ? op.mastery === 'fuzzy'
            ? '+◐概念'
            : op.mastery === 'mastered'
              ? '+●概念'
              : '+概念卡'
          : '+待办';
      return { badge, tone: 'success', text: display, editableField: 'text' };
    }
    case 'toggle_todo':
      return {
        badge:
          op.mastery === 'fuzzy'
            ? '◐模糊'
            : op.done
              ? isLearning
                ? '●掌握'
                : '✓完成'
              : isLearning
                ? '○未学'
                : '○重开',
        tone: op.mastery === 'fuzzy' ? 'warning' : 'info',
        text: op.matchText ?? op.todoId ?? '更新状态',
      };
    case 'update_todo':
      return {
        badge: isLearning || op.detail || op.mastery ? '改概念' : '改待办',
        tone: 'warning',
        text: op.detail ? `${op.text} :: ${op.detail}` : op.text,
        editableField: 'text',
      };
    case 'set_concept_mastery':
      return {
        badge:
          op.mastery === 'mastered'
            ? '●掌握'
            : op.mastery === 'fuzzy'
              ? '◐模糊'
              : '○未学',
        tone:
          op.mastery === 'mastered'
            ? 'success'
            : op.mastery === 'fuzzy'
              ? 'warning'
              : 'info',
        text: `${op.matchText ?? op.todoId ?? '更新掌握度'}${op.detail ? ` :: ${op.detail}` : ''}`,
      };
    case 'remove_todo':
      return {
        badge: isLearning ? '-删概念' : '-删待办',
        tone: 'danger',
        text: op.matchText ?? op.todoId ?? '删除条目',
      };
    case 'add_question':
      return { badge: '+疑问', tone: 'warning', text: op.text, editableField: 'text' };
    case 'resolve_question':
      return {
        badge: op.convertToConcept ? '解疑→概念' : op.resolved === false ? '?重开疑问' : '✓已解疑',
        tone: 'success',
        text: op.convertToConcept
          ? `${op.convertToConcept.text ?? op.matchText ?? op.questionId ?? '疑问'}${op.convertToConcept.detail ? ` :: ${op.convertToConcept.detail}` : ''}`
          : (op.matchText ?? op.questionId ?? '标记疑问已解决'),
      };
    case 'update_question':
      return { badge: '改疑问', tone: 'warning', text: op.text, editableField: 'text' };
    case 'remove_question':
      return {
        badge: '-删疑问',
        tone: 'danger',
        text: op.matchText ?? op.questionId ?? '删除疑问',
      };
    case 'add_note':
      return {
        badge: isLearning ? '+易错/出处' : '+约束',
        tone: 'success',
        text: op.text,
        editableField: 'text',
      };
    case 'update_note':
      return {
        badge: isLearning ? '改易错' : '改约束',
        tone: 'warning',
        text: op.text,
        editableField: 'text',
      };
    case 'remove_note':
      return {
        badge: isLearning ? '-删易错' : '-删约束',
        tone: 'danger',
        text: op.matchText ?? op.noteId ?? '删除备忘',
      };
    case 'create_sub_board':
      return {
        badge: op.mode === 'learning' ? '+学习子板' : '+子黑板',
        tone: 'success',
        text: `${op.title}${op.todos?.length ? ` (${op.todos.length} 项)` : ''}`,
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
      mode: 'task' as const,
      projectId: '__global__',
      title: 'Agent Blackboard Preview',
      goal: 'Standalone preview outside an MCP host. Connect via Antigravity or an MCP Apps host for live disk persistence.',
      questions: [],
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
        masterMode: 'task' as const,
        storageMode: 'global-only' as const,
        gitExcluded: false,
        subBoardCount: 0,
        openTodoCount: 1,
        fuzzyCount: 0,
        openQuestionCount: 0,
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
      questionsExpanded: true,
      resolvedQuestionsExpanded: false,
      flashcardMaskMode: false,
    },
    gitRepo: false,
    antigravityConversationsAvailable: false,
    formattedContextCapsule: '[Agent Blackboard] Standalone Preview',
  };
}
