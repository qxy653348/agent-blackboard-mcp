import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BoardDocument,
  BoardMode,
  ConceptMastery,
  ProposalOperation,
} from '../../shared/types.js';
import { assertPathInsideDir, readTextFileIfExists } from '../storage/atomic-fs.js';
import { splitConceptDetail } from '../storage/markdown-codec.js';

export type DocCategory = 'todo' | 'prd' | 'plan' | 'spec' | 'readme' | 'doc';

export interface DiscoveredDocFile {
  relativePath: string;
  absolutePath: string;
  name: string;
  sizeBytes: number;
  category: DocCategory;
}

export interface ExtractDocumentOptions {
  sourceLabel?: string;
  boardMode?: BoardMode;
  includeGoal?: boolean;
  includeQuestions?: boolean;
  includeTodos?: boolean;
  includeNotes?: boolean;
  includeCompletedTodos?: boolean;
  existingBoard?:
    | (Pick<BoardDocument, 'goal' | 'todos' | 'notes'> &
        Partial<Pick<BoardDocument, 'mode' | 'questions'>>)
    | null;
  maxQuestions?: number;
  maxTodos?: number;
  maxNotes?: number;
}

export interface ExtractDocumentResult {
  summary: string;
  operations: ProposalOperation[];
  stats: {
    hasGoal: boolean;
    questionsExtracted: number;
    todosExtracted: number;
    notesExtracted: number;
    duplicatesSkipped: number;
  };
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.blackboard',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  'out',
  'bin',
  'obj',
  'target',
  '__pycache__',
  '.venv',
]);

const ALLOWED_DOC_EXTS = new Set(['.md', '.markdown', '.txt', '.mdx']);

const CATEGORY_PRIORITY: Record<DocCategory, number> = {
  todo: 0,
  plan: 1,
  prd: 2,
  spec: 3,
  readme: 4,
  doc: 5,
};

function classifyDocFilename(relPath: string): DocCategory {
  const lower = path.basename(relPath).toLowerCase();
  if (/todo|task|checklist|backlog/.test(lower)) return 'todo';
  if (/plan|roadmap|milestone|sprint/.test(lower)) return 'plan';
  if (/prd|requirement|feature|需求/.test(lower)) return 'prd';
  if (/spec|arch|design|rfc|设计|架构/.test(lower)) return 'spec';
  if (/^readme/.test(lower)) return 'readme';
  return 'doc';
}

/**
 * Shallowly scans a project root (and `docs/` or similar subfolders up to depth 2)
 * for candidate Markdown / text requirement and TODO documents.
 */
export async function scanProjectDocuments(
  projectRoot: string,
  maxFiles = 30,
): Promise<DiscoveredDocFile[]> {
  const results: DiscoveredDocFile[] = [];
  const resolvedRoot = path.resolve(projectRoot);

  async function walk(currentDir: string, depth: number): Promise<void> {
    if (depth > 2 || results.length >= maxFiles * 2) return;
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.github') continue;
      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        // At depth 0, scan docs/plan/specs folders (and up to depth 2 inside them)
        if (
          depth === 0 &&
          /^(docs?|documentation|specs?|plans?|rfcs?|notes?|tasks?)$/i.test(entry.name)
        ) {
          await walk(fullPath, depth + 1);
        } else if (depth >= 1) {
          await walk(fullPath, depth + 1);
        }
        continue;
      }

      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_DOC_EXTS.has(ext)) continue;
      if (/^(license|copying|code_of_conduct|security)/i.test(entry.name)) continue;

      try {
        const stat = await fs.stat(fullPath);
        if (stat.size === 0 || stat.size > 1024 * 1024) continue;
        const relativePath = path.relative(resolvedRoot, fullPath).replace(/\\/g, '/');
        results.push({
          relativePath,
          absolutePath: fullPath,
          name: entry.name,
          sizeBytes: stat.size,
          category: classifyDocFilename(relativePath),
        });
      } catch {
        // ignore transient file errors
      }
    }
  }

  await walk(resolvedRoot, 0);

  results.sort((a, b) => {
    const catCmp = CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category];
    if (catCmp !== 0) return catCmp;
    return a.relativePath.localeCompare(b.relativePath);
  });

  return results.slice(0, maxFiles);
}

/**
 * Safely reads a project-relative or absolute document file inside the project root.
 */
export async function readProjectDocumentFile(
  projectRoot: string,
  filePathInput: string,
): Promise<{ absolutePath: string; relativePath: string; content: string }> {
  const resolvedRoot = path.resolve(projectRoot);
  const candidate = path.isAbsolute(filePathInput)
    ? path.resolve(filePathInput)
    : path.resolve(resolvedRoot, filePathInput);

  const safePath = assertPathInsideDir(candidate, resolvedRoot);
  const content = await readTextFileIfExists(safePath);
  if (content === null) {
    throw new Error(`Document file not found: "${filePathInput}"`);
  }

  return {
    absolutePath: safePath,
    relativePath: path.relative(resolvedRoot, safePath).replace(/\\/g, '/'),
    content,
  };
}

// --- Smart Content Classifier & Extractor ---

type SectionRole = 'goal' | 'questions' | 'todo' | 'notes' | 'neutral';

interface FenceState {
  char: '`' | '~';
  length: number;
}

function updateFence(line: string, current: FenceState | null): FenceState | null {
  if (!current) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!m) return null;
    const marker = m[1]!;
    const char = marker[0] as '`' | '~';
    const rest = line.slice(m[0].length);
    if (char === '`' && rest.includes('`')) return null;
    return { char, length: marker.length };
  }
  const closeRe = new RegExp(`^ {0,3}${current.char}{${current.length},}\\s*$`);
  return closeRe.test(line) ? null : current;
}

function classifyHeadingRole(headingText: string, learningMode: boolean): SectionRole {
  const clean = headingText
    .replace(/^#+\s*/, '')
    .replace(/\s+#+\s*$/, '')
    .trim()
    .toLowerCase();

  if (
    learningMode &&
    (/\b(questions?|open questions?|faq|confusions?|doubts?|blockers?)\b/.test(clean) ||
      /(疑问|卡点|待解问题|未解问题|常见问题|困惑)/.test(clean))
  ) {
    return 'questions';
  }

  // Notes / constraints / pitfalls / comparisons / references
  if (
    /\b(notes?|constraints?|rules?|principles?|non-goals?|risks?|caveats?|limitations?|guidelines?|assumptions?|decisions?|architecture constraints?|pitfalls?|mistakes?|comparisons?|references?)\b/.test(
      clean,
    ) ||
    /(约束|原则|非目标|风险|限制|注意事项|备忘|笔记|非功能|规范|缓解|基线|易错|避坑|对比|参考|出处)/.test(
      clean,
    )
  ) {
    return 'notes';
  }

  // TODO / tasks / concepts / checkpoints / syllabus / flashcards
  if (
    /\b(todos?|tasks?|roadmap|milestones?|phases?|next steps?|checklist|backlog|action items?|deliverables?|requirements?|features?|mvp|p0|p1|p2|sprint|concepts?|checkpoints?|flashcards?|syllabus|chapters?|key points?|topics?)\b/.test(
      clean,
    ) ||
    /(待办|清单|任务|里程碑|开发计划|功能需求|需求清单|迭代|阶段|下一步|验收|排期|路线图|概念|知识点|掌握|学习大纲|章节|考点|要点)/.test(
      clean,
    )
  ) {
    return 'todo';
  }

  // Goal / vision / understanding / feynman / takeaway / summary
  if (
    /\b(goals?|objectives?|vision|overview|summary|mission|purpose|background|why|understanding|feynman|takeaways?|tldr|tl;dr)\b/.test(
      clean,
    ) ||
    /(核心目标|项目目标|目标|产品愿景|愿景|背景|概述|简介|痛点|核心理解|我的理解|费曼|一句话总结)/.test(
      clean,
    )
  ) {
    return 'goal';
  }

  return 'neutral';
}

function stripMarkdownDecorations(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDedupKey(text: string): string {
  return stripMarkdownDecorations(text)
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, ' ')
    .trim();
}

function parseTableCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null;
  const cells = trimmed
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());
  if (cells.length < 2) return null;
  if (cells.every((c) => /^:?-{2,}:?$/.test(c))) return null;
  return cells;
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return false;
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells = inner.split('|').map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function formatTableRowAsItem(headers: string[], cells: string[]): string | null {
  const cleaned = cells.map(stripMarkdownDecorations).filter((c) => c.length > 0);
  if (cleaned.length === 0) return null;

  if (cleaned.length >= 3 && /^[A-Za-z]{1,4}[-_]?\d+$/.test(cleaned[0]!)) {
    return `[${cleaned[0]}] ${cleaned[1]}：${cleaned[2]}`;
  }
  if (cleaned.length >= 2) {
    const h0 = headers[0]?.toLowerCase() ?? '';
    if (/编号|id|#/.test(h0) && cleaned.length >= 3) {
      return `[${cleaned[0]}] ${cleaned[1]}：${cleaned[2]}`;
    }
    return `${cleaned[0]}：${cleaned[1]}`;
  }
  return cleaned[0] ?? null;
}

/**
 * Intelligently parses an arbitrary Markdown or plain-text document (PRD, TODO,
 * roadmap, spec, README, or pasted text) into structured ProposalOperations
 * categorized into Goal, TODOs, and Notes — ready for human review & selective approval.
 */
export function extractOperationsFromDocument(
  rawContent: string,
  options?: ExtractDocumentOptions,
): ExtractDocumentResult {
  const boardMode: BoardMode =
    options?.boardMode ?? options?.existingBoard?.mode ?? 'task';
  const isLearning = boardMode === 'learning';
  const includeGoal = options?.includeGoal ?? true;
  const includeQuestions = options?.includeQuestions ?? isLearning;
  const includeTodos = options?.includeTodos ?? true;
  const includeNotes = options?.includeNotes ?? true;
  const includeCompletedTodos = options?.includeCompletedTodos ?? false;
  const maxQuestions = options?.maxQuestions ?? 25;
  const maxTodos = options?.maxTodos ?? 40;
  const maxNotes = options?.maxNotes ?? 25;

  const normalized = rawContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  const existingQuestionKeys = new Set<string>(
    (options?.existingBoard?.questions ?? []).map((q) => normalizeDedupKey(q.text)),
  );
  const existingTodoKeys = new Set<string>(
    (options?.existingBoard?.todos ?? []).map((t) => normalizeDedupKey(t.text)),
  );
  const existingNoteKeys = new Set<string>(
    (options?.existingBoard?.notes ?? []).map((n) => normalizeDedupKey(n.text)),
  );
  const existingGoalKey = options?.existingBoard?.goal
    ? normalizeDedupKey(options.existingBoard.goal)
    : '';

  let extractedGoal: string | null = null;
  let fallbackIntroQuote: string | null = null;
  const extractedQuestions: Array<{ text: string; resolved: boolean }> = [];
  const extractedTodos: Array<{
    text: string;
    detail?: string;
    done: boolean;
    mastery?: ConceptMastery;
  }> = [];
  const extractedNotes: string[] = [];
  let duplicatesSkipped = 0;

  const seenQuestionKeys = new Set<string>(existingQuestionKeys);
  const seenTodoKeys = new Set<string>(existingTodoKeys);
  const seenNoteKeys = new Set<string>(existingNoteKeys);

  const pushQuestion = (rawText: string, resolved = false) => {
    if (!includeQuestions) return;
    if (resolved && !includeCompletedTodos) return;
    if (extractedQuestions.length >= maxQuestions) return;

    const clean = stripMarkdownDecorations(rawText);
    if (clean.length < 2) return;
    const key = normalizeDedupKey(clean);
    if (!key) return;
    if (seenQuestionKeys.has(key)) {
      duplicatesSkipped += 1;
      return;
    }
    seenQuestionKeys.add(key);
    extractedQuestions.push({ text: clean, resolved });
  };

  const pushTodo = (rawText: string, done: boolean, mastery?: ConceptMastery) => {
    if (!includeTodos) return;
    if (done && !includeCompletedTodos) return;
    if (extractedTodos.length >= maxTodos) return;

    const split = isLearning ? splitConceptDetail(rawText) : { text: rawText };
    const clean = stripMarkdownDecorations(split.text);
    const cleanDetail = split.detail ? stripMarkdownDecorations(split.detail) : undefined;
    if (clean.length < 2) return;
    const key = normalizeDedupKey(clean);
    if (!key) return;
    if (seenTodoKeys.has(key)) {
      duplicatesSkipped += 1;
      return;
    }
    seenTodoKeys.add(key);
    extractedTodos.push({
      text: clean,
      detail: cleanDetail,
      done,
      mastery:
        mastery ??
        (isLearning ? (done ? 'mastered' : 'new') : undefined),
    });
  };

  const pushNote = (rawText: string) => {
    if (!includeNotes) return;
    if (extractedNotes.length >= maxNotes) return;

    const clean = stripMarkdownDecorations(rawText.replace(/^[❌✅⚠️•]\s*/, ''));
    if (clean.length < 2) return;
    const key = normalizeDedupKey(clean);
    if (!key) return;
    if (seenNoteKeys.has(key)) {
      duplicatesSkipped += 1;
      return;
    }
    seenNoteKeys.add(key);
    extractedNotes.push(clean);
  };

  let fence: FenceState | null = null;
  let currentRole: SectionRole = 'neutral';
  let currentHeadingLevel = 0;
  let currentPhasePrefix = '';
  let goalParagraphLines: string[] = [];
  let activeTableHeaders: string[] | null = null;

  const flushGoalParagraph = () => {
    if (goalParagraphLines.length === 0) return;
    if (!extractedGoal) {
      const candidate = stripMarkdownDecorations(goalParagraphLines.join(' '));
      if (candidate.length >= 4) {
        extractedGoal = candidate;
      }
    }
    goalParagraphLines = [];
  };

  const checkboxRe = /^\s*[-*+]\s+\[([ xX~?-])\]\s+(.+)$/;
  const bulletRe = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/;
  const looksLikeOpenQuestion = (s: string): boolean =>
    isLearning && !/\s+::\s+/.test(s) && /[?？]\s*$/.test(s.trim());

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const wasInFence = fence !== null;
    fence = updateFence(line, fence);
    if (wasInFence || fence !== null) {
      activeTableHeaders = null;
      continue;
    }

    const trimmed = line.trim();

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushGoalParagraph();
      activeTableHeaders = null;
      const level = headingMatch[1]!.length;
      const headingText = headingMatch[2]!.replace(/\s+#+\s*$/, '').trim();

      if (level === 1) {
        currentHeadingLevel = 1;
        currentRole = 'neutral';
        currentPhasePrefix = '';
        continue;
      }

      const detectedRole = classifyHeadingRole(headingText, isLearning);
      if (detectedRole !== 'neutral') {
        currentRole = detectedRole;
        currentHeadingLevel = level;
      } else if (level <= currentHeadingLevel) {
        currentRole = 'neutral';
        currentHeadingLevel = level;
      }

      const phaseMatch = /^(Phase\s+\d+|P\d+|阶段\s*\d+|Milestone\s*\d+)/i.exec(headingText);
      if (phaseMatch) {
        currentPhasePrefix = `${phaseMatch[1]}: `;
      } else if (level <= 2) {
        currentPhasePrefix = '';
      }
      continue;
    }

    if (trimmed === '' || /^[-*_]{3,}$/.test(trimmed)) {
      flushGoalParagraph();
      activeTableHeaders = null;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteBody = stripMarkdownDecorations(trimmed.replace(/^>+\s*/, ''));
      if (
        !fallbackIntroQuote &&
        quoteBody.length >= 12 &&
        !/^(版本|仓库名|开源协议|目标生态|version|license|note|tip|warning)/i.test(quoteBody)
      ) {
        fallbackIntroQuote = quoteBody;
      }
      continue;
    }

    const cbMatch = checkboxRe.exec(line);
    if (cbMatch) {
      flushGoalParagraph();
      activeTableHeaders = null;
      const marker = cbMatch[1]!.toLowerCase();
      const done = marker === 'x';
      const fuzzy = marker === '~' || marker === '?' || marker === '-';
      const body = cbMatch[2]!.trim();
      if (currentRole === 'questions') {
        pushQuestion(body, done);
      } else {
        pushTodo(
          `${currentPhasePrefix}${body}`,
          done,
          fuzzy ? 'fuzzy' : undefined,
        );
      }
      continue;
    }

    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      flushGoalParagraph();
      const nextLine = lines[i + 1] ?? '';
      if (!activeTableHeaders && isTableSeparatorRow(nextLine)) {
        activeTableHeaders = parseTableCells(trimmed);
        i += 1;
        continue;
      }
      if (activeTableHeaders && (currentRole === 'todo' || currentRole === 'notes')) {
        const cells = parseTableCells(trimmed);
        if (cells) {
          const formatted = formatTableRowAsItem(activeTableHeaders, cells);
          if (formatted) {
            if (currentRole === 'todo') pushTodo(formatted, false);
            else pushNote(formatted);
          }
        }
      }
      continue;
    } else {
      activeTableHeaders = null;
    }

    const bulletMatch = bulletRe.exec(line);
    if (bulletMatch) {
      flushGoalParagraph();
      const body = bulletMatch[1]!.trim();
      if (currentRole === 'questions') {
        pushQuestion(body, false);
      } else if (currentRole === 'todo') {
        if (looksLikeOpenQuestion(body) && includeQuestions) {
          pushQuestion(body, false);
        } else {
          pushTodo(`${currentPhasePrefix}${body}`, false);
        }
      } else if (currentRole === 'notes') {
        pushNote(body);
      } else if (currentRole === 'goal' && !extractedGoal) {
        const clean = stripMarkdownDecorations(body);
        if (clean.length >= 6) extractedGoal = clean;
      } else if (looksLikeOpenQuestion(body)) {
        pushQuestion(body, false);
      } else if (isLearning && /\s+::\s+/.test(body)) {
        pushTodo(body, false);
      }
      continue;
    }

    if (currentRole === 'goal' && !extractedGoal) {
      goalParagraphLines.push(trimmed);
    }
  }

  flushGoalParagraph();

  if (
    extractedQuestions.length === 0 &&
    extractedTodos.length === 0 &&
    extractedNotes.length === 0 &&
    !extractedGoal
  ) {
    const plainLines = lines
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#') && !/^[-*_]{3,}$/.test(l));

    if (plainLines.length === 1 && includeGoal && !looksLikeOpenQuestion(plainLines[0]!)) {
      extractedGoal = stripMarkdownDecorations(plainLines[0]!);
    } else if (plainLines.length >= 1) {
      for (const pl of plainLines) {
        const cleaned = pl.replace(/^[-*+•]\s+/, '').replace(/^\d+[.)]\s+/, '');
        if (looksLikeOpenQuestion(cleaned) && includeQuestions) {
          pushQuestion(cleaned, false);
        } else {
          pushTodo(cleaned, false);
        }
      }
    }
  }

  const finalGoal = includeGoal ? (extractedGoal ?? fallbackIntroQuote) : null;
  const operations: ProposalOperation[] = [];
  let hasGoalOp = false;

  if (finalGoal && normalizeDedupKey(finalGoal) !== existingGoalKey) {
    operations.push({ op: 'set_goal', goal: finalGoal });
    hasGoalOp = true;
  }

  for (const q of extractedQuestions) {
    operations.push({
      op: 'add_question',
      text: q.text,
      ...(q.resolved ? { resolved: true } : {}),
    });
  }

  for (const todo of extractedTodos) {
    operations.push({
      op: 'add_todo',
      text: todo.text,
      ...(todo.done ? { done: true } : {}),
      ...(todo.mastery ? { mastery: todo.mastery } : {}),
      ...(todo.detail ? { detail: todo.detail } : {}),
    });
  }

  for (const note of extractedNotes) {
    operations.push({ op: 'add_note', text: note });
  }

  const label = options?.sourceLabel?.trim() || '文档';
  const summaryParts: string[] = [];
  if (hasGoalOp) summaryParts.push(isLearning ? '1 条核心理解' : '1 条目标');
  if (extractedQuestions.length > 0) summaryParts.push(`${extractedQuestions.length} 条疑问`);
  if (extractedTodos.length > 0) {
    summaryParts.push(
      isLearning ? `${extractedTodos.length} 条知识点` : `${extractedTodos.length} 条待办`,
    );
  }
  if (extractedNotes.length > 0) {
    summaryParts.push(
      isLearning ? `${extractedNotes.length} 条易错/参考` : `${extractedNotes.length} 条约束/备忘`,
    );
  }

  const summary =
    summaryParts.length > 0
      ? `从「${label}」识别导入：${summaryParts.join('、')}`
      : `从「${label}」未发现新增条目`;

  return {
    summary,
    operations,
    stats: {
      hasGoal: hasGoalOp,
      questionsExtracted: extractedQuestions.length,
      todosExtracted: extractedTodos.length,
      notesExtracted: extractedNotes.length,
      duplicatesSkipped,
    },
  };
}
