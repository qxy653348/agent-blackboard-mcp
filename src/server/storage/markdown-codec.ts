import crypto from 'node:crypto';
import type {
  ExtraMarkdownSection,
  NoteItem,
  ParsedBoardMarkdown,
  TodoItem,
} from '../../shared/types.js';

type StandardSectionKind = 'goal' | 'todo' | 'notes';

const GOAL_HEADINGS = new Set([
  'goal',
  'goals',
  '目标',
  '核心目标',
  '项目目标',
]);

const TODO_HEADINGS = new Set([
  'todo',
  'todos',
  'task',
  'tasks',
  '待办',
  '清单',
  '待办清单',
]);

const NOTES_HEADINGS = new Set([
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

function normalizeHeadingKey(headingText: string): string {
  return headingText
    .replace(/\s+#+\s*$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function classifyH2Heading(rawLine: string): StandardSectionKind | null {
  const match = /^##\s+(.*)$/.exec(rawLine);
  if (!match) return null;
  const key = normalizeHeadingKey(match[1] ?? '');
  if (GOAL_HEADINGS.has(key)) return 'goal';
  if (TODO_HEADINGS.has(key)) return 'todo';
  if (NOTES_HEADINGS.has(key)) return 'notes';
  return null;
}

function normalizeTextForId(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .trim()
    .replace(/[ \t]+/g, ' ');
}

export function computeItemId(
  prefix: 't' | 'n',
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

export function assignStableTodoIds(
  items: Array<{ text: string; done: boolean }>,
): TodoItem[] {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const cleanText = item.text.replace(/\r\n/g, '\n').trim();
    const norm = normalizeTextForId(cleanText);
    const occ = counts.get(norm) ?? 0;
    counts.set(norm, occ + 1);
    return {
      id: computeItemId('t', cleanText, occ),
      text: cleanText,
      done: Boolean(item.done),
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

function parseTodoSection(lines: string[]): Array<{ text: string; done: boolean }> {
  const rawItems: Array<{ done: boolean; lines: string[] }> = [];
  let fence: FenceState | null = null;
  let pendingBlankLines: string[] = [];

  const checkboxRe = /^[-*+]\s+\[([ xX])\](?:\s+(.*))?$/;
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
        rawItems.push({ done: false, lines: [line] });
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
      const done = cbMatch[1]!.toLowerCase() === 'x';
      const firstLine = (cbMatch[2] ?? '').trimEnd();
      rawItems.push({ done, lines: [firstLine] });
      continue;
    }

    // Continuation lines of an active TODO item (indented with >=2 spaces or tab)
    if (rawItems.length > 0 && isIndentedContinuation(line)) {
      if (pendingBlankLines.length > 0) {
        rawItems[rawItems.length - 1]!.lines.push(...pendingBlankLines);
        pendingBlankLines = [];
      }
      rawItems[rawItems.length - 1]!.lines.push(stripOneIndent(line).trimEnd());
      continue;
    }

    // Hand-written plain bullet under ## TODO -> preserve as unchecked TODO
    const bulletMatch = plainBulletRe.exec(line);
    if (bulletMatch) {
      pendingBlankLines = [];
      rawItems.push({ done: false, lines: [bulletMatch[1]!.trimEnd()] });
      continue;
    }

    // Stray unindented text line under ## TODO -> preserve as unchecked TODO so nothing is lost
    pendingBlankLines = [];
    rawItems.push({ done: false, lines: [line.trim()] });
  }

  return rawItems
    .map((item) => ({
      done: item.done,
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
}

/**
 * Parses a human-edited Markdown blackboard file into structured sections
 * while preserving unknown ## headings verbatim (extraSections).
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
  const todoItemsRaw: Array<{ text: string; done: boolean }> = [];
  const noteItemsRaw: Array<{ text: string }> = [];
  const extraSections: ExtraMarkdownSection[] = [];

  type ActiveSection =
    | { kind: 'preamble'; lines: string[] }
    | { kind: 'goal'; lines: string[] }
    | { kind: 'todo'; lines: string[] }
    | { kind: 'notes'; lines: string[] }
    | { kind: 'extra'; heading: string; lines: string[] };

  let current: ActiveSection = { kind: 'preamble', lines: preambleLines };
  let fence: FenceState | null = null;
  let sawExplicitGoalSection = false;

  const flushSection = (sec: ActiveSection): void => {
    if (sec.kind === 'preamble') return;
    if (sec.kind === 'goal') {
      const content = trimBlankEdgeLines(sec.lines).join('\n').trim();
      if (content.length > 0) {
        goalBlocks.push(content);
      }
      return;
    }
    if (sec.kind === 'todo') {
      todoItemsRaw.push(...parseTodoSection(sec.lines));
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
        const stdKind = classifyH2Heading(line);
        if (stdKind === 'goal') {
          sawExplicitGoalSection = true;
          current = { kind: 'goal', lines: [] };
        } else if (stdKind === 'todo') {
          current = { kind: 'todo', lines: [] };
        } else if (stdKind === 'notes') {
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
    if (!sawExplicitGoalSection || goalBlocks.length === 0) {
      goalBlocks.unshift(preambleText);
    } else {
      goalBlocks.unshift(preambleText);
    }
  }

  return {
    title,
    hasExplicitTitle,
    goal: goalBlocks.join('\n\n'),
    todos: assignStableTodoIds(todoItemsRaw),
    notes: assignStableNoteIds(noteItemsRaw),
    extraSections,
  };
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
  title: string;
  goal: string;
  todos: Array<{ text: string; done: boolean }>;
  notes: Array<{ text: string }>;
  extraSections?: ExtraMarkdownSection[];
}

/**
 * Serializes a structured blackboard into clean, Git-friendly canonical Markdown,
 * appending any preserved extraSections verbatim after ## Notes.
 */
export function serializeBoardMarkdown(board: SerializableBoardInput): string {
  const title = board.title.replace(/\r?\n/g, ' ').trim() || 'Blackboard';
  const goal = board.goal.replace(/\r\n/g, '\n').trim();

  const sections: string[] = [];

  sections.push(`# ${title}`);

  // ## Goal
  if (goal.length > 0) {
    sections.push(`## Goal\n${goal}`);
  } else {
    sections.push('## Goal');
  }

  // ## TODO
  const validTodos = board.todos
    .map((item) => ({
      done: Boolean(item.done),
      text: item.text.replace(/\r\n/g, '\n').trim(),
    }))
    .filter((item) => item.text.length > 0);

  if (validTodos.length > 0) {
    const todoLines = validTodos.map((item) =>
      serializeMultilineListItem(item.done ? '- [x] ' : '- [ ] ', item.text),
    );
    sections.push(`## TODO\n${todoLines.join('\n')}`);
  } else {
    sections.push('## TODO');
  }

  // ## Notes
  const validNotes = board.notes
    .map((item) => item.text.replace(/\r\n/g, '\n').trim())
    .filter((text) => text.length > 0);

  if (validNotes.length > 0) {
    const noteLines = validNotes.map((text) => serializeMultilineListItem('- ', text));
    sections.push(`## Notes\n${noteLines.join('\n')}`);
  } else {
    sections.push('## Notes');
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
