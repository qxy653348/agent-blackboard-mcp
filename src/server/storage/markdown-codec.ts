import crypto from 'node:crypto';
import type {
  BoardMode,
  ConceptMastery,
  ExtraMarkdownSection,
  NoteItem,
  ParsedBoardMarkdown,
  QuestionItem,
  TodoItem,
} from '../../shared/types.js';

type StandardSectionKind = 'goal' | 'questions' | 'todo' | 'notes';
type HeadingModeFlavor = 'task' | 'learning';

const TASK_GOAL_HEADINGS = new Set([
  'goal',
  'goals',
  '目标',
  '核心目标',
  '项目目标',
]);

const LEARNING_GOAL_HEADINGS = new Set([
  'understanding',
  'feynman',
  'core understanding',
  'takeaway',
  'key takeaway',
  '我的理解',
  '核心理解',
  '费曼总结',
  '费曼理解',
  '费曼一句',
  '我的理解（费曼总结）',
  '我的理解(费曼总结)',
]);

const QUESTIONS_HEADINGS = new Set([
  'question',
  'questions',
  'open questions',
  'confusion',
  'confusions',
  'blockers',
  '疑问',
  '疑问与卡点',
  '卡点',
  '待解疑问',
  '未解疑问',
]);

const TASK_TODO_HEADINGS = new Set([
  'todo',
  'todos',
  'task',
  'tasks',
  '待办',
  '清单',
  '待办清单',
]);

const LEARNING_TODO_HEADINGS = new Set([
  'concept',
  'concepts',
  'checkpoints',
  'knowledge',
  'flashcards',
  '掌握清单',
  '概念清单',
  '概念卡',
  '知识点',
  '核心概念',
]);

const TASK_NOTES_HEADINGS = new Set([
  'note',
  'notes',
  'constraint',
  'constraints',
  '约束',
  '备忘',
  '笔记',
  '约束 / 决策便签',
  '约束/决策便签',
  '注意事项',
]);

const LEARNING_NOTES_HEADINGS = new Set([
  'pitfall',
  'pitfalls',
  'mistakes',
  'comparisons',
  'pitfalls & references',
  '易错',
  '易错点',
  '易错与对比',
  '易错 / 对比与出处',
  '易错/对比与出处',
  '避坑',
]);

function normalizeHeadingKey(headingText: string): string {
  return headingText
    .replace(/\s+#+\s*$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function classifyH2Heading(
  rawLine: string,
): { kind: StandardSectionKind; flavor: HeadingModeFlavor } | null {
  const match = /^##\s+(.*)$/.exec(rawLine);
  if (!match) return null;
  const key = normalizeHeadingKey(match[1] ?? '');
  if (TASK_GOAL_HEADINGS.has(key)) return { kind: 'goal', flavor: 'task' };
  if (LEARNING_GOAL_HEADINGS.has(key)) return { kind: 'goal', flavor: 'learning' };
  if (QUESTIONS_HEADINGS.has(key)) return { kind: 'questions', flavor: 'learning' };
  if (TASK_TODO_HEADINGS.has(key)) return { kind: 'todo', flavor: 'task' };
  if (LEARNING_TODO_HEADINGS.has(key)) return { kind: 'todo', flavor: 'learning' };
  if (TASK_NOTES_HEADINGS.has(key)) return { kind: 'notes', flavor: 'task' };
  if (LEARNING_NOTES_HEADINGS.has(key)) return { kind: 'notes', flavor: 'learning' };
  return null;
}

export function getEffectiveTodoMastery(
  item: Pick<TodoItem, 'done' | 'mastery'>,
): ConceptMastery {
  if (item.mastery === 'new' || item.mastery === 'fuzzy' || item.mastery === 'mastered') {
    return item.mastery;
  }
  return item.done ? 'mastered' : 'new';
}

/**
 * Splits a single-line or multi-line concept entry on the first ` :: ` separator
 * (requiring whitespace on both sides so Rust/C++ `std::mem::swap` or URLs never split).
 */
export function splitConceptDetail(rawText: string): { text: string; detail?: string } {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  const firstNewline = normalized.indexOf('\n');
  const firstLine = firstNewline === -1 ? normalized : normalized.slice(0, firstNewline);
  const restLines = firstNewline === -1 ? '' : normalized.slice(firstNewline);

  const sepMatch = /^(.*?)\s+::\s+(.*)$/.exec(firstLine);
  if (!sepMatch) {
    return { text: normalized };
  }
  const prompt = sepMatch[1]!.trim();
  if (!prompt) {
    return { text: normalized };
  }
  const detail = `${sepMatch[2]!}${restLines}`.trim();
  return detail.length > 0 ? { text: prompt, detail } : { text: prompt };
}

function normalizeTextForId(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .trim()
    .replace(/[ \t]+/g, ' ');
}

export function computeItemId(
  prefix: 't' | 'n' | 'q',
  text: string,
  occurrenceIndex = 0,
): string {
  const normalized = normalizeTextForId(text);
  const digest = crypto
    .createHash('sha256')
    .update(`${normalized}\0${occurrenceIndex}`)
    .digest('hex')
    .slice(0, 8);
  return `${prefix}_${digest}`;
}

export interface AssignTodoIdsOptions {
  learningMode?: boolean;
  splitInlineDetail?: boolean;
}

export function assignStableTodoIds(
  items: Array<{
    text: string;
    done: boolean;
    mastery?: ConceptMastery;
    detail?: string;
  }>,
  options?: AssignTodoIdsOptions,
): TodoItem[] {
  const counts = new Map<string, number>();
  const learningMode = options?.learningMode ?? false;
  const shouldSplitInline = options?.splitInlineDetail ?? learningMode;

  return items.map((item) => {
    const rawClean = item.text.replace(/\r\n/g, '\n').trim();
    let cleanText = rawClean;
    let cleanDetail = item.detail !== undefined ? item.detail.replace(/\r\n/g, '\n').trim() : undefined;

    if (!cleanDetail && (shouldSplitInline || item.mastery !== undefined)) {
      const split = splitConceptDetail(rawClean);
      cleanText = split.text;
      if (split.detail) {
        cleanDetail = split.detail;
      }
    }

    const effectiveMastery: ConceptMastery | undefined =
      item.mastery !== undefined
        ? item.mastery
        : learningMode
          ? item.done
            ? 'mastered'
            : 'new'
          : undefined;

    const done =
      effectiveMastery !== undefined
        ? effectiveMastery === 'mastered'
        : Boolean(item.done);

    const norm = normalizeTextForId(cleanText);
    const occ = counts.get(norm) ?? 0;
    counts.set(norm, occ + 1);

    const out: TodoItem = {
      id: computeItemId('t', cleanText, occ),
      text: cleanText,
      done,
    };
    if (effectiveMastery !== undefined) {
      out.mastery = effectiveMastery;
    }
    if (cleanDetail && cleanDetail.length > 0) {
      out.detail = cleanDetail;
    }
    return out;
  });
}

export function assignStableQuestionIds(
  items: Array<{ text: string; resolved: boolean }>,
): QuestionItem[] {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const cleanText = item.text.replace(/\r\n/g, '\n').trim();
    const norm = normalizeTextForId(cleanText);
    const occ = counts.get(norm) ?? 0;
    counts.set(norm, occ + 1);
    return {
      id: computeItemId('q', cleanText, occ),
      text: cleanText,
      resolved: Boolean(item.resolved),
    };
  });
}

export function assignStableNoteIds(items: Array<{ text: string }>): NoteItem[] {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const cleanText = item.text.replace(/\r\n/g, '\n').trim();
    const norm = normalizeTextForId(cleanText);
    const occ = counts.get(norm) ?? 0;
    counts.set(norm, occ + 1);
    return {
      id: computeItemId('n', cleanText, occ),
      text: cleanText,
    };
  });
}

interface FenceState {
  char: '`' | '~';
  length: number;
}

function updateFenceState(line: string, current: FenceState | null): FenceState | null {
  if (!current) {
    const openMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (openMatch) {
      const marker = openMatch[1]!;
      const char = marker[0] as '`' | '~';
      // Backtick info strings cannot contain backticks per CommonMark
      const rest = line.slice(openMatch[0].length);
      if (char === '`' && rest.includes('`')) {
        return null;
      }
      return { char, length: marker.length };
    }
    return null;
  }

  const closeRe = new RegExp(`^ {0,3}${current.char}{${current.length},}\\s*$`);
  if (closeRe.test(line)) {
    return null;
  }
  return current;
}

function stripOneIndent(line: string): string {
  if (line.startsWith('\t')) return line.slice(1);
  if (line.startsWith('  ')) return line.slice(2);
  if (line.startsWith(' ')) return line.slice(1);
  return line;
}

function isIndentedContinuation(line: string): boolean {
  return line.startsWith('  ') || line.startsWith('\t');
}

function trimBlankEdgeLines(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === '') start++;
  while (end > start && lines[end - 1]!.trim() === '') end--;
  return lines.slice(start, end);
}

interface RawParsedChecklistItem {
  text: string;
  done: boolean;
  fuzzy: boolean;
}

function parseChecklistSection(lines: string[]): RawParsedChecklistItem[] {
  const rawItems: Array<{ done: boolean; fuzzy: boolean; lines: string[] }> = [];
  let fence: FenceState | null = null;
  let pendingBlankLines: string[] = [];

  const checkboxRe = /^[-*+]\s+\[([ xX~?-])\](?:\s+(.*))?$/;
  const plainBulletRe = /^[-*+]\s+(.*)$/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const wasInFence = fence !== null;
    fence = updateFenceState(line, fence);

    if (wasInFence || fence !== null) {
      const openingStandaloneFence =
        !wasInFence && fence !== null && !isIndentedContinuation(line);
      if (rawItems.length > 0 && !openingStandaloneFence) {
        if (pendingBlankLines.length > 0) {
          rawItems[rawItems.length - 1]!.lines.push(...pendingBlankLines);
          pendingBlankLines = [];
        }
        rawItems[rawItems.length - 1]!.lines.push(
          isIndentedContinuation(line) ? stripOneIndent(line) : line,
        );
      } else {
        pendingBlankLines = [];
        rawItems.push({ done: false, fuzzy: false, lines: [line] });
      }
      continue;
    }

    if (line.trim() === '') {
      if (rawItems.length > 0) {
        pendingBlankLines.push('');
      }
      continue;
    }

    const cbMatch =
      checkboxRe.exec(line) ??
      (rawItems.length === 0 ? checkboxRe.exec(line.trimStart()) : null);
    if (cbMatch) {
      pendingBlankLines = [];
      const marker = cbMatch[1]!.toLowerCase();
      const done = marker === 'x';
      const fuzzy = marker === '~' || marker === '?' || marker === '-';
      const firstLine = (cbMatch[2] ?? '').trimEnd();
      rawItems.push({ done, fuzzy, lines: [firstLine] });
      continue;
    }

    // Continuation lines of an active item (indented with >=2 spaces or tab)
    if (rawItems.length > 0 && isIndentedContinuation(line)) {
      if (pendingBlankLines.length > 0) {
        rawItems[rawItems.length - 1]!.lines.push(...pendingBlankLines);
        pendingBlankLines = [];
      }
      rawItems[rawItems.length - 1]!.lines.push(stripOneIndent(line).trimEnd());
      continue;
    }

    // Hand-written plain bullet -> preserve as unchecked item
    const bulletMatch = plainBulletRe.exec(line);
    if (bulletMatch) {
      pendingBlankLines = [];
      rawItems.push({ done: false, fuzzy: false, lines: [bulletMatch[1]!.trimEnd()] });
      continue;
    }

    // Stray unindented text line -> preserve as unchecked item so nothing is lost
    pendingBlankLines = [];
    rawItems.push({ done: false, fuzzy: false, lines: [line.trim()] });
  }

  return rawItems
    .map((item) => ({
      done: item.done,
      fuzzy: item.fuzzy,
      text: trimBlankEdgeLines(item.lines).join('\n').trim(),
    }))
    .filter((item) => item.text.length > 0);
}

function parseNotesSection(lines: string[]): Array<{ text: string }> {
  const rawItems: Array<{ kind: 'bullet' | 'paragraph'; lines: string[] }> = [];
  let fence: FenceState | null = null;
  let pendingBlankLines: string[] = [];

  const bulletRe = /^[-*+]\s+(.*)$/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const wasInFence = fence !== null;
    fence = updateFenceState(line, fence);

    if (wasInFence || fence !== null) {
      const openingStandaloneFence =
        !wasInFence && fence !== null && !isIndentedContinuation(line);
      if (rawItems.length > 0 && !openingStandaloneFence) {
        const last = rawItems[rawItems.length - 1]!;
        if (pendingBlankLines.length > 0) {
          last.lines.push(...pendingBlankLines);
          pendingBlankLines = [];
        }
        last.lines.push(
          last.kind === 'bullet' && isIndentedContinuation(line)
            ? stripOneIndent(line)
            : line,
        );
      } else {
        pendingBlankLines = [];
        rawItems.push({ kind: 'paragraph', lines: [line] });
      }
      continue;
    }

    if (line.trim() === '') {
      if (rawItems.length > 0) {
        pendingBlankLines.push('');
      }
      continue;
    }

    const bulletMatch = bulletRe.exec(line);
    if (bulletMatch) {
      pendingBlankLines = [];
      rawItems.push({ kind: 'bullet', lines: [bulletMatch[1]!.trimEnd()] });
      continue;
    }

    if (
      rawItems.length > 0 &&
      rawItems[rawItems.length - 1]!.kind === 'bullet' &&
      isIndentedContinuation(line)
    ) {
      const last = rawItems[rawItems.length - 1]!;
      if (pendingBlankLines.length > 0) {
        last.lines.push(...pendingBlankLines);
        pendingBlankLines = [];
      }
      last.lines.push(stripOneIndent(line).trimEnd());
      continue;
    }

    // Free-form paragraph block (consecutive non-blank non-bullet lines)
    if (
      rawItems.length > 0 &&
      rawItems[rawItems.length - 1]!.kind === 'paragraph' &&
      pendingBlankLines.length === 0
    ) {
      rawItems[rawItems.length - 1]!.lines.push(line.trimEnd());
      continue;
    }

    pendingBlankLines = [];
    rawItems.push({ kind: 'paragraph', lines: [line.trimEnd()] });
  }

  return rawItems
    .map((item) => ({
      text: trimBlankEdgeLines(item.lines).join('\n').trim(),
    }))
    .filter((item) => item.text.length > 0);
}

export interface ParseBoardOptions {
  fallbackTitle: string;
  modeHint?: BoardMode;
}

/**
 * Parses a human-edited Markdown blackboard file into structured sections
 * (supporting both Task Mode and Learning Mode headings) while preserving
 * unknown ## headings verbatim (extraSections).
 */
export function parseBoardMarkdown(
  rawMarkdown: string,
  options: ParseBoardOptions,
): ParsedBoardMarkdown {
  const normalized = rawMarkdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let title = options.fallbackTitle;
  let hasExplicitTitle = false;

  const preambleLines: string[] = [];
  const goalBlocks: string[] = [];
  const questionItemsRaw: Array<{ text: string; resolved: boolean }> = [];
  const todoItemsRaw: Array<RawParsedChecklistItem & { fromConceptsHeading: boolean }> = [];
  const noteItemsRaw: Array<{ text: string }> = [];
  const extraSections: ExtraMarkdownSection[] = [];

  type ActiveSection =
    | { kind: 'preamble'; lines: string[] }
    | { kind: 'goal'; lines: string[] }
    | { kind: 'questions'; lines: string[] }
    | { kind: 'todo'; fromConceptsHeading: boolean; lines: string[] }
    | { kind: 'notes'; lines: string[] }
    | { kind: 'extra'; heading: string; lines: string[] };

  let current: ActiveSection = { kind: 'preamble', lines: preambleLines };
  let fence: FenceState | null = null;
  let sawTaskCoreHeading = false;
  let sawLearningCoreHeading = false;
  let sawQuestionsHeading = false;
  let sawAnyTaskHeading = false;

  const flushSection = (sec: ActiveSection): void => {
    if (sec.kind === 'preamble') return;
    if (sec.kind === 'goal') {
      const content = trimBlankEdgeLines(sec.lines).join('\n').trim();
      if (content.length > 0) {
        goalBlocks.push(content);
      }
      return;
    }
    if (sec.kind === 'questions') {
      for (const item of parseChecklistSection(sec.lines)) {
        questionItemsRaw.push({ text: item.text, resolved: item.done });
      }
      return;
    }
    if (sec.kind === 'todo') {
      for (const item of parseChecklistSection(sec.lines)) {
        todoItemsRaw.push({ ...item, fromConceptsHeading: sec.fromConceptsHeading });
      }
      return;
    }
    if (sec.kind === 'notes') {
      noteItemsRaw.push(...parseNotesSection(sec.lines));
      return;
    }
    const rawContent = trimBlankEdgeLines(sec.lines).join('\n');
    extraSections.push({
      heading: sec.heading,
      rawContent,
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const wasInFence = fence !== null;
    fence = updateFenceState(line, fence);

    if (!wasInFence && fence === null) {
      // Top-level H1 title (only captured from preamble before first H2)
      if (current.kind === 'preamble' && !hasExplicitTitle) {
        const h1Match = /^#\s+(.*)$/.exec(line);
        if (h1Match) {
          const parsedTitle = h1Match[1]!.replace(/\s+#+\s*$/, '').trim();
          if (parsedTitle.length > 0) {
            title = parsedTitle;
            hasExplicitTitle = true;
          }
          continue;
        }
      }

      // H2 section boundary
      if (/^##\s+/.test(line)) {
        flushSection(current);
        const classified = classifyH2Heading(line);
        if (classified?.kind === 'goal') {
          if (classified.flavor === 'learning') sawLearningCoreHeading = true;
          else {
            sawTaskCoreHeading = true;
            sawAnyTaskHeading = true;
          }
          current = { kind: 'goal', lines: [] };
        } else if (classified?.kind === 'questions') {
          sawQuestionsHeading = true;
          current = { kind: 'questions', lines: [] };
        } else if (classified?.kind === 'todo') {
          const fromConceptsHeading = classified.flavor === 'learning';
          if (fromConceptsHeading) sawLearningCoreHeading = true;
          else {
            sawTaskCoreHeading = true;
            sawAnyTaskHeading = true;
          }
          current = { kind: 'todo', fromConceptsHeading, lines: [] };
        } else if (classified?.kind === 'notes') {
          if (classified.flavor === 'learning') sawLearningCoreHeading = true;
          else sawAnyTaskHeading = true;
          current = { kind: 'notes', lines: [] };
        } else {
          current = { kind: 'extra', heading: line.trimEnd(), lines: [] };
        }
        continue;
      }
    }

    current.lines.push(line);
  }

  flushSection(current);

  const preambleText = trimBlankEdgeLines(preambleLines).join('\n').trim();
  if (preambleText.length > 0) {
    goalBlocks.unshift(preambleText);
  }

  const sawFuzzyCheckbox = todoItemsRaw.some((t) => t.fuzzy);
  let detectedMode: BoardMode | undefined;
  if (sawLearningCoreHeading) {
    detectedMode = 'learning';
  } else if (sawTaskCoreHeading || sawAnyTaskHeading) {
    detectedMode = 'task';
  } else if (sawQuestionsHeading || sawFuzzyCheckbox) {
    detectedMode = 'learning';
  }

  const effectiveLearning =
    detectedMode === 'learning' || (detectedMode === undefined && options.modeHint === 'learning');

  const todos = assignStableTodoIds(
    todoItemsRaw.map((raw) => {
      const shouldSplit = effectiveLearning || raw.fromConceptsHeading || raw.fuzzy;
      const split = shouldSplit ? splitConceptDetail(raw.text) : { text: raw.text };
      const mastery: ConceptMastery | undefined = raw.fuzzy
        ? 'fuzzy'
        : effectiveLearning
          ? raw.done
            ? 'mastered'
            : 'new'
          : undefined;
      return {
        text: split.text,
        detail: split.detail,
        done: raw.done,
        mastery,
      };
    }),
    {
      learningMode: effectiveLearning,
      splitInlineDetail: effectiveLearning,
    },
  );

  const out: ParsedBoardMarkdown = {
    ...(detectedMode ? { detectedMode } : {}),
    title,
    hasExplicitTitle,
    goal: goalBlocks.join('\n\n'),
    questions: assignStableQuestionIds(questionItemsRaw),
    todos,
    notes: assignStableNoteIds(noteItemsRaw),
    extraSections,
  };
  return out;
}

function serializeMultilineListItem(prefix: string, text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  const lines = normalized.split('\n');
  if (lines.length <= 1) {
    return `${prefix}${normalized}`;
  }
  return lines
    .map((line, idx) => {
      if (idx === 0) return `${prefix}${line}`;
      return line === '' ? '' : `  ${line}`;
    })
    .join('\n');
}

export interface SerializableBoardInput {
  mode?: BoardMode;
  detectedMode?: BoardMode;
  title: string;
  goal: string;
  questions?: Array<{ text: string; resolved: boolean }>;
  todos: Array<{
    text: string;
    done: boolean;
    mastery?: ConceptMastery;
    detail?: string;
  }>;
  notes: Array<{ text: string }>;
  extraSections?: ExtraMarkdownSection[];
}

function formatTodoOrConceptBody(item: {
  text: string;
  detail?: string;
}): string {
  const prompt = item.text.replace(/\r\n/g, '\n').trim();
  const detail = item.detail ? item.detail.replace(/\r\n/g, '\n').trim() : '';
  if (!detail) return prompt;
  return `${prompt} :: ${detail}`;
}

function getTodoCheckboxPrefix(item: {
  done: boolean;
  mastery?: ConceptMastery;
}): string {
  if (item.mastery === 'fuzzy') return '- [~] ';
  if (item.mastery === 'mastered' || item.done) return '- [x] ';
  return '- [ ] ';
}

/**
 * Serializes a structured blackboard into clean, Git-friendly canonical Markdown
 * (either Task Mode `Goal / TODO / Notes` or Learning Mode `Understanding / Questions / Concepts / Pitfalls`),
 * appending any preserved extraSections verbatim.
 */
export function serializeBoardMarkdown(board: SerializableBoardInput): string {
  const effectiveMode: BoardMode = board.mode ?? board.detectedMode ?? 'task';
  const title = board.title.replace(/\r?\n/g, ' ').trim() || 'Blackboard';
  const goal = board.goal.replace(/\r\n/g, '\n').trim();

  const validQuestions = (board.questions ?? [])
    .map((item) => ({
      resolved: Boolean(item.resolved),
      text: item.text.replace(/\r\n/g, '\n').trim(),
    }))
    .filter((item) => item.text.length > 0);

  const validTodos = board.todos
    .map((item) => ({
      done: Boolean(item.done),
      mastery: item.mastery,
      detail: item.detail,
      text: item.text.replace(/\r\n/g, '\n').trim(),
    }))
    .filter((item) => item.text.length > 0);

  const validNotes = board.notes
    .map((item) => item.text.replace(/\r\n/g, '\n').trim())
    .filter((text) => text.length > 0);

  const sections: string[] = [];
  sections.push(`# ${title}`);

  if (effectiveMode === 'learning') {
    sections.push(goal.length > 0 ? `## Understanding\n${goal}` : '## Understanding');

    if (validQuestions.length > 0) {
      const qLines = validQuestions.map((q) =>
        serializeMultilineListItem(q.resolved ? '- [x] ' : '- [ ] ', q.text),
      );
      sections.push(`## Questions\n${qLines.join('\n')}`);
    } else {
      sections.push('## Questions');
    }

    if (validTodos.length > 0) {
      const cLines = validTodos.map((item) =>
        serializeMultilineListItem(getTodoCheckboxPrefix(item), formatTodoOrConceptBody(item)),
      );
      sections.push(`## Concepts\n${cLines.join('\n')}`);
    } else {
      sections.push('## Concepts');
    }

    if (validNotes.length > 0) {
      const pLines = validNotes.map((text) => serializeMultilineListItem('- ', text));
      sections.push(`## Pitfalls\n${pLines.join('\n')}`);
    } else {
      sections.push('## Pitfalls');
    }
  } else {
    sections.push(goal.length > 0 ? `## Goal\n${goal}` : '## Goal');

    if (validTodos.length > 0) {
      const todoLines = validTodos.map((item) =>
        serializeMultilineListItem(getTodoCheckboxPrefix(item), formatTodoOrConceptBody(item)),
      );
      sections.push(`## TODO\n${todoLines.join('\n')}`);
    } else {
      sections.push('## TODO');
    }

    if (validNotes.length > 0) {
      const noteLines = validNotes.map((text) => serializeMultilineListItem('- ', text));
      sections.push(`## Notes\n${noteLines.join('\n')}`);
    } else {
      sections.push('## Notes');
    }

    // Losslessly preserve non-empty questions if a learning board was switched to task mode
    if (validQuestions.length > 0) {
      const qLines = validQuestions.map((q) =>
        serializeMultilineListItem(q.resolved ? '- [x] ' : '- [ ] ', q.text),
      );
      sections.push(`## Questions\n${qLines.join('\n')}`);
    }
  }

  // Extra custom sections preserved verbatim
  for (const extra of board.extraSections ?? []) {
    const heading = extra.heading.trimEnd();
    if (!heading) continue;
    const rawContent = extra.rawContent.replace(/\r\n/g, '\n');
    if (rawContent.trim().length > 0) {
      sections.push(`${heading}\n${rawContent}`);
    } else {
      sections.push(heading);
    }
  }

  return `${sections.join('\n\n')}\n`;
}
