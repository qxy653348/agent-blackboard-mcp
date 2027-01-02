import type {
  BoardDocument,
  ConceptMastery,
  NoteItem,
  QuestionItem,
  TodoItem,
} from '../../shared/types.js';

export type DropPlacement = 'before' | 'after';

export interface ParsedPasteTodo {
  text: string;
  done: boolean;
  mastery?: ConceptMastery;
  detail?: string;
}

export interface ParsedPasteQuestion {
  text: string;
  resolved: boolean;
}

export function getClientTodoMastery(
  item: Pick<TodoItem, 'done' | 'mastery'>,
): ConceptMastery {
  if (item.mastery === 'new' || item.mastery === 'fuzzy' || item.mastery === 'mastered') {
    return item.mastery;
  }
  return item.done ? 'mastered' : 'new';
}

export function cycleConceptMastery(current: ConceptMastery): ConceptMastery {
  if (current === 'new') return 'fuzzy';
  if (current === 'fuzzy') return 'mastered';
  return 'new';
}

export function splitClientConceptInput(rawText: string): {
  text: string;
  detail?: string;
} {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  const firstNewline = normalized.indexOf('\n');
  const firstLine = firstNewline === -1 ? normalized : normalized.slice(0, firstNewline);
  const restLines = firstNewline === -1 ? '' : normalized.slice(firstNewline);
  const sepMatch = /^(.*?)\s+::\s+(.*)$/.exec(firstLine);
  if (!sepMatch) return { text: normalized };
  const prompt = sepMatch[1]!.trim();
  if (!prompt) return { text: normalized };
  const detail = `${sepMatch[2]!}${restLines}`.trim();
  return detail.length > 0 ? { text: prompt, detail } : { text: prompt };
}

/**
 * Reorders a TODO item within its completion group (open or completed)
 * relative to another item in the same group.
 * Returns null if the move is invalid or results in no order change.
 */
export function reorderTodoInGroup(
  todos: TodoItem[],
  fromIndex: number,
  targetIndex: number,
  placement: DropPlacement,
): TodoItem[] | null {
  if (
    fromIndex < 0 ||
    fromIndex >= todos.length ||
    targetIndex < 0 ||
    targetIndex >= todos.length ||
    fromIndex === targetIndex
  ) {
    return null;
  }

  const moved = todos[fromIndex]!;
  const target = todos[targetIndex]!;
  if (moved.done !== target.done) {
    return null;
  }

  const rest = todos.filter((_, idx) => idx !== fromIndex);
  const adjustedTargetIdx = targetIndex > fromIndex ? targetIndex - 1 : targetIndex;
  const insertIdx = placement === 'before' ? adjustedTargetIdx : adjustedTargetIdx + 1;

  const next = [
    ...rest.slice(0, insertIdx),
    moved,
    ...rest.slice(insertIdx),
  ];

  // Detect visual no-op within the same completion group
  const beforeGroup = todos.filter((item) => item.done === moved.done);
  const afterGroup = next.filter((item) => item.done === moved.done);
  const unchanged = beforeGroup.every((item, i) => item === afterGroup[i]);
  if (unchanged) {
    return null;
  }

  return next;
}

/**
 * Reorders a TODO item to a target 0-based position within its own completion
 * group (open or completed), keeping all items of the opposite group in place.
 * Returns null if invalid or unchanged.
 */
export function reorderTodoByGroupPosition(
  todos: TodoItem[],
  fromIndex: number,
  targetGroupPos: number,
): TodoItem[] | null {
  if (fromIndex < 0 || fromIndex >= todos.length) return null;

  const moved = todos[fromIndex]!;
  const groupIndices: number[] = [];
  for (let i = 0; i < todos.length; i++) {
    if (todos[i]!.done === moved.done) {
      groupIndices.push(i);
    }
  }

  const fromGroupPos = groupIndices.indexOf(fromIndex);
  if (fromGroupPos === -1 || groupIndices.length < 2) return null;

  const clampedTarget = Math.max(0, Math.min(groupIndices.length - 1, targetGroupPos));
  if (clampedTarget === fromGroupPos) return null;

  const groupItems = groupIndices.map((i) => todos[i]!);
  const [picked] = groupItems.splice(fromGroupPos, 1);
  groupItems.splice(clampedTarget, 0, picked!);

  const next = [...todos];
  for (let pos = 0; pos < groupIndices.length; pos++) {
    next[groupIndices[pos]!] = groupItems[pos]!;
  }
  return next;
}

const CHECKBOX_PREFIX_RE = /^(?:[-*+]\s+)?\[([ xX~?-])\]\s+(.+)$/;
const UNICODE_OPEN_BOX_RE = /^(?:☐|□|◯|○)\s+(.+)$/;
const UNICODE_FUZZY_BOX_RE = /^(?:◐|◑|◒|◓|~)\s+(.+)$/;
const UNICODE_DONE_BOX_RE = /^(?:☑|✅|✓|✔|●)\s+(.+)$/;
const BULLET_PREFIX_RE = /^(?:(?:[-*+•·▪▸►]|\d+[.)])\s+|\d+、\s*)(.+)$/;
const HEADING_RE = /^#{1,6}\s+/;
const DIVIDER_RE = /^[-*_]{3,}$/;

/**
 * Parses lines from a pasted text block into normalized TODO / Concept entries,
 * preserving Markdown/Unicode checkbox completion & fuzzy markers when present.
 */
export function parseBulkTodoPaste(
  raw: string,
  options?: { learningMode?: boolean },
): ParsedPasteTodo[] {
  const learningMode = options?.learningMode ?? false;
  const rawLines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !DIVIDER_RE.test(line));

  if (rawLines.length === 0) return [];

  const nonHeadingLines = rawLines.filter((line) => !HEADING_RE.test(line));
  const candidateLines = nonHeadingLines.length > 0 ? nonHeadingLines : rawLines;

  const parsed: ParsedPasteTodo[] = [];
  for (const line of candidateLines) {
    let done = false;
    let fuzzy = false;
    let text = line;

    const checkboxMatch = CHECKBOX_PREFIX_RE.exec(line);
    if (checkboxMatch) {
      const marker = checkboxMatch[1]!.toLowerCase();
      done = marker === 'x';
      fuzzy = marker === '~' || marker === '?' || marker === '-';
      text = checkboxMatch[2]!.trim();
    } else {
      const doneBoxMatch = UNICODE_DONE_BOX_RE.exec(line);
      if (doneBoxMatch) {
        done = true;
        text = doneBoxMatch[1]!.trim();
      } else {
        const fuzzyBoxMatch = UNICODE_FUZZY_BOX_RE.exec(line);
        if (fuzzyBoxMatch) {
          fuzzy = true;
          text = fuzzyBoxMatch[1]!.trim();
        } else {
          const openBoxMatch = UNICODE_OPEN_BOX_RE.exec(line);
          if (openBoxMatch) {
            text = openBoxMatch[1]!.trim();
          } else {
            const bulletMatch = BULLET_PREFIX_RE.exec(line);
            if (bulletMatch) {
              text = bulletMatch[1]!.trim();
            }
          }
        }
      }
    }

    if (text.length > 0) {
      if (learningMode || fuzzy) {
        const split = splitClientConceptInput(text);
        const mastery: ConceptMastery = fuzzy ? 'fuzzy' : done ? 'mastered' : 'new';
        parsed.push({
          text: split.text,
          ...(split.detail ? { detail: split.detail } : {}),
          mastery,
          done: mastery === 'mastered',
        });
      } else {
        parsed.push({ text, done });
      }
    }
  }

  return parsed;
}

/**
 * Returns parsed items only when pasted text contains multiple lines yielding
 * at least two TODO items; returns null for single-line pastes so standard
 * inline text editing works undisturbed.
 */
export function extractBulkTodoPaste(
  raw: string,
  options?: { learningMode?: boolean },
): ParsedPasteTodo[] | null {
  if (!/[\r\n]/.test(raw)) return null;
  const items = parseBulkTodoPaste(raw, options);
  return items.length >= 2 ? items : null;
}

export function extractBulkQuestionPaste(raw: string): ParsedPasteQuestion[] | null {
  if (!/[\r\n]/.test(raw)) return null;
  const items = parseBulkTodoPaste(raw).map((item) => ({
    text: item.text,
    resolved: item.done,
  }));
  return items.length >= 2 ? items : null;
}

export function reorderQuestionByGroupPosition(
  questions: QuestionItem[],
  fromIndex: number,
  targetGroupPos: number,
): QuestionItem[] | null {
  if (fromIndex < 0 || fromIndex >= questions.length) return null;

  const moved = questions[fromIndex]!;
  const groupIndices: number[] = [];
  for (let i = 0; i < questions.length; i++) {
    if (questions[i]!.resolved === moved.resolved) {
      groupIndices.push(i);
    }
  }

  const fromGroupPos = groupIndices.indexOf(fromIndex);
  if (fromGroupPos === -1 || groupIndices.length < 2) return null;

  const clampedTarget = Math.max(0, Math.min(groupIndices.length - 1, targetGroupPos));
  if (clampedTarget === fromGroupPos) return null;

  const groupItems = groupIndices.map((i) => questions[i]!);
  const [picked] = groupItems.splice(fromGroupPos, 1);
  groupItems.splice(clampedTarget, 0, picked!);

  const next = [...questions];
  for (let pos = 0; pos < groupIndices.length; pos++) {
    next[groupIndices[pos]!] = groupItems[pos]!;
  }
  return next;
}

export type QuizCandidate =
  | { kind: 'concept'; item: TodoItem }
  | { kind: 'question'; item: QuestionItem };

/**
 * Selects a high-value active-recall quiz target from a learning board:
 * 1. Fuzzy concepts (`◐`) first
 * 2. Unlearned (`○`) concepts & open questions (`❓`) second
 * 3. Mastered (`●`) concepts third (spaced review)
 */
export function pickQuizCandidate(
  board: Pick<BoardDocument, 'todos' | 'questions'>,
  lastPickedId?: string | null,
): QuizCandidate | null {
  const fuzzy: QuizCandidate[] = board.todos
    .filter((t) => getClientTodoMastery(t) === 'fuzzy')
    .map((item) => ({ kind: 'concept', item }));

  const activeNewAndQuestions: QuizCandidate[] = [
    ...board.todos
      .filter((t) => getClientTodoMastery(t) === 'new')
      .map((item): QuizCandidate => ({ kind: 'concept', item })),
    ...(board.questions ?? [])
      .filter((q) => !q.resolved)
      .map((item): QuizCandidate => ({ kind: 'question', item })),
  ];

  const mastered: QuizCandidate[] = board.todos
    .filter((t) => getClientTodoMastery(t) === 'mastered')
    .map((item) => ({ kind: 'concept', item }));

  for (const tier of [fuzzy, activeNewAndQuestions, mastered]) {
    if (tier.length === 0) continue;
    const nonRepeating = lastPickedId
      ? tier.filter((c) => c.item.id !== lastPickedId)
      : tier;
    const pool = nonRepeating.length > 0 ? nonRepeating : tier;
    const idx = Math.floor(Math.random() * pool.length);
    return pool[idx] ?? pool[0]!;
  }

  return null;
}

/**
 * Reorders a Note item from `fromIndex` to `targetIndex`.
 * Returns null if invalid or unchanged.
 */
export function reorderNoteByIndex(
  notes: NoteItem[],
  fromIndex: number,
  targetIndex: number,
): NoteItem[] | null {
  if (fromIndex < 0 || fromIndex >= notes.length || notes.length < 2) return null;
  const clampedTarget = Math.max(0, Math.min(notes.length - 1, targetIndex));
  if (clampedTarget === fromIndex) return null;

  const next = [...notes];
  const [picked] = next.splice(fromIndex, 1);
  next.splice(clampedTarget, 0, picked!);
  return next;
}

/**
 * Parses multi-line paste into Note strings (>= 2 non-empty items);
 * returns null for single-line paste.
 */
export function extractBulkNotePaste(raw: string): string[] | null {
  if (!/[\r\n]/.test(raw)) return null;
  const items = parseBulkTodoPaste(raw)
    .map((item) => item.text.trim())
    .filter((text) => text.length > 0);
  return items.length >= 2 ? items : null;
}
