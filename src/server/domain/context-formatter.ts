import type {
  BoardDocument,
  ProjectSummary,
  QuestionItem,
  SubBoardSummary,
  TodoItem,
} from '../../shared/types.js';
import { getEffectiveTodoMastery } from '../storage/markdown-codec.js';

export interface FormatBoardTextOptions {
  includeCompleted?: boolean;
  includeIds?: boolean;
}

/**
 * Formats a BoardDocument into clean, scannable Markdown text for model consumption
 * or text-only MCP hosts (mode-aware for both Task and Learning boards).
 */
export function formatBoardText(
  board: BoardDocument,
  options?: FormatBoardTextOptions,
): string {
  const includeCompleted = options?.includeCompleted ?? true;
  const includeIds = options?.includeIds ?? false;

  const lines: string[] = [];

  if (board.mode === 'learning') {
    const scopeLabel =
      board.scope === 'project'
        ? 'Learning Master Board'
        : `Learning Sub-board (${board.subBoardSlug})`;
    lines.push(`# ${board.title} [${scopeLabel}]`);

    if (board.goal.trim().length > 0) {
      lines.push('', '## Understanding (Feynman Summary)', board.goal.trim());
    }

    const questions = board.questions ?? [];
    const openQuestionCount = questions.filter((q) => !q.resolved).length;
    const visibleQuestions = includeCompleted
      ? questions
      : questions.filter((q) => !q.resolved);
    lines.push('', `## Questions (${openQuestionCount} open / ${questions.length} total)`);
    if (visibleQuestions.length === 0) {
      lines.push('(none)');
    } else {
      for (const q of visibleQuestions) {
        const box = q.resolved ? '[x]' : '[ ]';
        const idSuffix = includeIds ? ` [${q.id}]` : '';
        lines.push(`- ${box} ${q.text}${idSuffix}`);
      }
    }

    const masteredCount = board.todos.filter(
      (t) => getEffectiveTodoMastery(t) === 'mastered',
    ).length;
    const fuzzyCount = board.todos.filter(
      (t) => getEffectiveTodoMastery(t) === 'fuzzy',
    ).length;
    const newCount = board.todos.length - masteredCount - fuzzyCount;
    const visibleConcepts = includeCompleted
      ? board.todos
      : board.todos.filter((t) => getEffectiveTodoMastery(t) !== 'mastered');

    lines.push(
      '',
      `## Concepts (●${masteredCount} mastered, ◐${fuzzyCount} fuzzy, ○${newCount} new)`,
    );
    if (visibleConcepts.length === 0) {
      lines.push('(none)');
    } else {
      for (const concept of visibleConcepts) {
        const mastery = getEffectiveTodoMastery(concept);
        const box = mastery === 'mastered' ? '[x]' : mastery === 'fuzzy' ? '[~]' : '[ ]';
        const detailPart = concept.detail ? ` :: ${concept.detail}` : '';
        const idSuffix = includeIds ? ` [${concept.id}]` : '';
        lines.push(`- ${box} ${concept.text}${detailPart}${idSuffix}`);
      }
    }

    if (board.notes.length > 0) {
      lines.push('', '## Pitfalls & References');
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

  const scopeLabel =
    board.scope === 'project' ? 'Project Master Board' : `Sub-board (${board.subBoardSlug})`;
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

function formatLearningCapsule(
  projectName: string,
  masterBoard: BoardDocument,
  activeBoard: BoardDocument,
): string {
  const isSub = activeBoard.scope === 'sub';
  const lines: string[] = [];
  lines.push(
    `[Agent Blackboard · Learning Profile] ${projectName}${isSub ? ` / ${activeBoard.title}` : ''}`,
  );

  if (isSub && masterBoard.goal.trim().length > 0) {
    lines.push(`Learning Track / Master Goal: ${masterBoard.goal.trim()}`);
  }
  if (activeBoard.goal.trim().length > 0) {
    lines.push(`Learner's Current Understanding (Feynman Draft): ${activeBoard.goal.trim()}`);
  }

  const openQuestions = (activeBoard.questions ?? []).filter((q) => !q.resolved);
  if (openQuestions.length > 0) {
    lines.push('', 'Open Questions / Blockers:');
    for (const q of openQuestions) {
      lines.push(`- [ ] ${q.text}`);
    }
  }

  const fuzzyConcepts = activeBoard.todos.filter(
    (t) => getEffectiveTodoMastery(t) === 'fuzzy',
  );
  const newConcepts = activeBoard.todos.filter(
    (t) => getEffectiveTodoMastery(t) === 'new',
  );
  const masteredConcepts = activeBoard.todos.filter(
    (t) => getEffectiveTodoMastery(t) === 'mastered',
  );

  if (fuzzyConcepts.length > 0) {
    lines.push('', 'Fuzzy Concepts (Needs Reinforcement / Clarify Misconceptions):');
    for (const c of fuzzyConcepts) {
      lines.push(`- [~] ${c.text}${c.detail ? ` :: ${c.detail}` : ''}`);
    }
  }

  if (newConcepts.length > 0) {
    lines.push('', 'Unlearned Concepts (Next Up):');
    for (const c of newConcepts) {
      lines.push(`- [ ] ${c.text}`);
    }
  }

  if (masteredConcepts.length > 0) {
    lines.push('', 'Already Mastered (Skip repetitive basics, feel free to connect/reference):');
    for (const c of masteredConcepts) {
      lines.push(`- [x] ${c.text}`);
    }
  }

  const combinedPitfalls = isSub
    ? [
        ...activeBoard.notes.map((n) => n.text),
        ...masterBoard.notes.map((n) => `[Master] ${n.text}`),
      ]
    : masterBoard.notes.map((n) => n.text);

  if (combinedPitfalls.length > 0) {
    lines.push('', 'Known Pitfalls / Comparisons & References:');
    for (const p of combinedPitfalls) {
      lines.push(`- ${p}`);
    }
  }

  return lines.join('\n');
}

/**
 * Builds the concise, zero-fluff context text attached via updateModelContext
 * (or copied to clipboard in fallback hosts).
 */
export function formatContextCapsule(input: ContextCapsuleInput): string {
  const { projectName, masterBoard, activeSubBoard } = input;
  const activeBoard = activeSubBoard ?? masterBoard;

  if (activeBoard.mode === 'learning') {
    return formatLearningCapsule(projectName, masterBoard, activeBoard);
  }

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
  board: Omit<BoardDocument, 'mode' | 'questions'> &
    Partial<Pick<BoardDocument, 'mode' | 'questions'>>,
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

export function buildFeynmanCheckPrompt(
  masterGoal: string,
  board: BoardDocument,
): string {
  const lines: string[] = [];
  lines.push(
    `Please act as a rigorous tutor and evaluate my Feynman understanding of "${board.title}":`,
  );
  lines.push(`> ${board.goal.trim()}`);
  lines.push(
    '',
    '1. Point out what is accurate vs any hidden misconceptions, missing conditions, or counterexamples.',
    '2. Ask me 1 short follow-up check question to verify I truly get it.',
  );
  if (board.scope === 'sub' && masterGoal.trim().length > 0) {
    lines.push('', `Overall Learning Track: ${masterGoal.trim()}`);
  }
  return lines.join('\n');
}

export function buildQuestionDispatchPrompt(
  masterGoal: string,
  board: BoardDocument,
  question: QuestionItem,
): string {
  const lines: string[] = [];
  lines.push(`Please help me resolve this learning question on "${board.title}":`);
  lines.push(`- [?] ${question.text}`);
  if (board.scope === 'sub' && masterGoal.trim().length > 0) {
    lines.push('', `Learning Track: ${masterGoal.trim()}`);
  }
  if (board.goal.trim().length > 0) {
    lines.push(`My Current Understanding: ${board.goal.trim()}`);
  }
  const mastered = board.todos.filter((t) => getEffectiveTodoMastery(t) === 'mastered');
  if (mastered.length > 0) {
    lines.push(
      `Already Mastered: ${mastered.map((t) => t.text).slice(0, 6).join('; ')}`,
    );
  }
  lines.push(
    '',
    'Explain clearly with an intuitive mental model or short example, and feel free to propose updating my learning blackboard once resolved.',
  );
  return lines.join('\n');
}

export function buildConceptQuizPrompt(
  masterGoal: string,
  board: BoardDocument,
  concept: TodoItem,
): string {
  const mastery = getEffectiveTodoMastery(concept);
  const masteryTag =
    mastery === 'fuzzy' ? 'fuzzy / needs reinforcement' : mastery === 'mastered' ? 'mastered (spaced review)' : 'new';
  const lines: string[] = [];
  lines.push(
    `Quiz me on this concept from my learning blackboard "${board.title}" (status: ${masteryTag}):`,
  );
  lines.push(`- Concept: ${concept.text}`);
  if (concept.detail) {
    lines.push(`- My current note (do NOT reveal directly; test whether I can apply it): ${concept.detail}`);
  }
  if (board.scope === 'sub' && masterGoal.trim().length > 0) {
    lines.push('', `Learning Track: ${masterGoal.trim()}`);
  }
  lines.push(
    '',
    'Give me 1 concise, counter-intuitive scenario question or Socratic prompt to test my understanding — wait for my answer before revealing the solution.',
  );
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
    const modeTag = proj.masterMode === 'learning' ? ' [learning]' : '';
    const fuzzyTag = proj.fuzzyCount > 0 ? `, ${proj.fuzzyCount} fuzzy` : '';
    const openLabel = proj.masterMode === 'learning' ? 'open items' : 'open TODOs';
    const location = proj.rootPath ?? 'Global Scratchpad';
    lines.push(
      `${marker} ${proj.name}${modeTag} (${proj.projectId}) — ${proj.openTodoCount} ${openLabel}${fuzzyTag}, ${proj.subBoardCount} sub-boards${pendingTag} [${proj.storageMode}] (${location})`,
    );
  }

  lines.push('', '# Active Project Sub-boards');
  if (subBoards.length === 0) {
    lines.push('(no sub-boards)');
  } else {
    for (const sb of subBoards) {
      const pin = sb.pinned ? '[pinned] ' : '';
      const modeTag = sb.mode === 'learning' ? '[learning] ' : '';
      const status = sb.status === 'archived' ? ' (archived)' : '';
      const prop = sb.pendingProposalCount > 0 ? `, ${sb.pendingProposalCount} proposals` : '';
      const learningStats =
        sb.mode === 'learning' && (sb.fuzzyCount > 0 || sb.openQuestionCount > 0)
          ? ` (◐${sb.fuzzyCount} fuzzy, ?${sb.openQuestionCount} questions)`
          : '';
      lines.push(
        `- ${pin}${modeTag}${sb.title} (slug: ${sb.slug})${status} — ${sb.todoDone}/${sb.todoTotal} done${learningStats}, mode=${sb.writeMode}${prop}`,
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
  const fuzzyAndQuestions: string[] = [];
  const notes: string[] = [];
  const hasLearningBoard =
    input.masterBoard.mode === 'learning' ||
    input.subBoards.some((entry) => entry.board.mode === 'learning');

  const collectBoardItems = (tag: string, board: BoardDocument) => {
    for (const todo of board.todos) {
      const mastery = getEffectiveTodoMastery(todo);
      if (board.mode === 'learning' && mastery === 'fuzzy') {
        const entry = `- [${tag}] ◐ 模糊待强化：${todo.text}`;
        open.push(entry);
        fuzzyAndQuestions.push(entry);
      } else if (todo.done || mastery === 'mastered') {
        completed.push(`- [${tag}] ${todo.text}`);
      } else {
        open.push(`- [${tag}] ${todo.text}`);
      }
    }
    for (const q of board.questions ?? []) {
      if (q.resolved) {
        completed.push(`- [${tag} · 已解疑问] ${q.text}`);
      } else {
        const entry = `- [${tag} · 待解疑问] ${q.text}`;
        open.push(entry);
        fuzzyAndQuestions.push(entry);
      }
    }
  };

  collectBoardItems('主黑板', input.masterBoard);
  for (const note of input.masterBoard.notes) {
    notes.push(`- ${note.text}`);
  }

  for (const { summary, board } of input.subBoards) {
    const tag = summary.status === 'archived' ? `${board.title} · 已归档` : board.title;
    collectBoardItems(tag, board);
    if (board.mode === 'learning') {
      for (const note of board.notes) {
        notes.push(`- [${tag}] ${note.text}`);
      }
    }
  }

  const reportTitle =
    input.masterBoard.mode === 'learning'
      ? `# ${input.projectName} — 学习复盘周报 (${dateStr})`
      : `# ${input.projectName} — 进度周报 (${dateStr})`;
  const lines: string[] = [reportTitle];

  if (input.masterBoard.goal.trim().length > 0) {
    const goalLabel = input.masterBoard.mode === 'learning' ? '核心理解 / 学习主线' : '项目目标';
    lines.push('', `> ${goalLabel}：${input.masterBoard.goal.trim().replace(/\r?\n+/g, ' ')}`);
  }

  lines.push(
    '',
    hasLearningBoard
      ? `## ✅ 已完成 / 已掌握 (${completed.length})`
      : `## ✅ 已完成 (${completed.length})`,
  );
  if (completed.length > 0) {
    lines.push(...completed);
  } else {
    lines.push('- （暂无已完成条目）');
  }

  lines.push(
    '',
    hasLearningBoard
      ? `## 🔄 待攻克 / 模糊与疑问 (${open.length})`
      : `## 🔄 进行中 / 待办 (${open.length})`,
  );
  if (open.length > 0) {
    lines.push(...open);
  } else {
    lines.push('- （全部待办/知识点已清零）');
  }

  if (hasLearningBoard && fuzzyAndQuestions.length > 0) {
    lines.push('', `## 🎯 重点待强化 / 未解卡点 (${fuzzyAndQuestions.length})`, ...fuzzyAndQuestions);
  }

  if (notes.length > 0) {
    const notesHeading = hasLearningBoard
      ? `## 📌 关键约束 / 易错备忘 (${notes.length})`
      : `## 📌 关键约束 / 备忘 (${notes.length})`;
    lines.push('', notesHeading, ...notes);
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
