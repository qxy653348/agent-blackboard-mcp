import { describe, expect, it } from 'vitest';
import type { NoteItem, TodoItem } from '../src/shared/types.js';
import {
  extractBulkNotePaste,
  extractBulkTodoPaste,
  parseBulkTodoPaste,
  reorderNoteByIndex,
  reorderTodoByGroupPosition,
  reorderTodoInGroup,
} from '../src/ui/utils/todo-helpers.js';

describe('todo-helpers: reorderTodoInGroup', () => {
  const makeItems = (): TodoItem[] => [
    { id: 't_1', text: 'Open A', done: false },
    { id: 't_2', text: 'Done X', done: true },
    { id: 't_3', text: 'Open B', done: false },
    { id: 't_4', text: 'Done Y', done: true },
    { id: 't_5', text: 'Open C', done: false },
  ];

  it('moves a later open item before the first open item while preserving done items', () => {
    const result = reorderTodoInGroup(makeItems(), 4, 0, 'before');
    expect(result).not.toBeNull();
    expect(result!.filter((t) => !t.done).map((t) => t.id)).toEqual(['t_5', 't_1', 't_3']);
    expect(result!.filter((t) => t.done).map((t) => t.id)).toEqual(['t_2', 't_4']);
  });

  it('moves an earlier open item after a middle open item', () => {
    const result = reorderTodoInGroup(makeItems(), 0, 2, 'after');
    expect(result).not.toBeNull();
    expect(result!.filter((t) => !t.done).map((t) => t.id)).toEqual(['t_3', 't_1', 't_5']);
    expect(result!.filter((t) => t.done).map((t) => t.id)).toEqual(['t_2', 't_4']);
  });

  it('reorders completed items cleanly within the completed group', () => {
    const result = reorderTodoInGroup(makeItems(), 3, 1, 'before');
    expect(result).not.toBeNull();
    expect(result!.filter((t) => t.done).map((t) => t.id)).toEqual(['t_4', 't_2']);
    expect(result!.filter((t) => !t.done).map((t) => t.id)).toEqual(['t_1', 't_3', 't_5']);
  });

  it('returns null for visual no-op drops within the same group', () => {
    // Open A is already immediately before Open B in the open group
    expect(reorderTodoInGroup(makeItems(), 0, 2, 'before')).toBeNull();
    // Open C is already immediately after Open B in the open group
    expect(reorderTodoInGroup(makeItems(), 4, 2, 'after')).toBeNull();
  });

  it('returns null for invalid indices, self drops, or cross-group moves', () => {
    const items = makeItems();
    expect(reorderTodoInGroup(items, 0, 0, 'before')).toBeNull();
    expect(reorderTodoInGroup(items, -1, 2, 'before')).toBeNull();
    expect(reorderTodoInGroup(items, 0, 99, 'after')).toBeNull();
    // Cross-group (open -> done)
    expect(reorderTodoInGroup(items, 0, 1, 'before')).toBeNull();
  });

  it('reorders by target group position cleanly while preserving opposite-group slots', () => {
    const items = makeItems();
    // Move Open C (idx 4, open pos 2) to open pos 0
    const movedFirst = reorderTodoByGroupPosition(items, 4, 0);
    expect(movedFirst?.map((t) => t.id)).toEqual(['t_5', 't_2', 't_1', 't_4', 't_3']);

    // Move Open A (idx 0, open pos 0) to open pos 2 (end)
    const movedLast = reorderTodoByGroupPosition(items, 0, 2);
    expect(movedLast?.map((t) => t.id)).toEqual(['t_3', 't_2', 't_5', 't_4', 't_1']);

    // Move Done Y (idx 3, done pos 1) to done pos 0
    const movedDone = reorderTodoByGroupPosition(items, 3, 0);
    expect(movedDone?.map((t) => t.id)).toEqual(['t_1', 't_4', 't_3', 't_2', 't_5']);

    // Same position returns null (no-op)
    expect(reorderTodoByGroupPosition(items, 2, 1)).toBeNull();
  });
});

describe('todo-helpers: multi-line bulk TODO paste', () => {
  it('returns null for single-line pastes so normal input editing works', () => {
    expect(extractBulkTodoPaste('Just one single task')).toBeNull();
    expect(extractBulkTodoPaste('- [ ] Single line with trailing newline\n')).toBeNull();
  });

  it('parses Markdown checkboxes, Unicode symbols, bullets, and numbered lists', () => {
    const pasted = [
      '## Sprint TODO',
      '---',
      '- [ ] Implement Ctrl+Alt+B hotkey',
      '* [x] Verify atomic writes',
      '☐ Add drag-and-drop handles',
      '✅ Run full test suite',
      '1. Publish scoped npm package',
      '2、Update bilingual READMEs',
      '• Plain bullet item',
      '',
      'Raw plain line item',
    ].join('\n');

    const extracted = extractBulkTodoPaste(pasted);
    expect(extracted).toEqual([
      { text: 'Implement Ctrl+Alt+B hotkey', done: false },
      { text: 'Verify atomic writes', done: true },
      { text: 'Add drag-and-drop handles', done: false },
      { text: 'Run full test suite', done: true },
      { text: 'Publish scoped npm package', done: false },
      { text: 'Update bilingual READMEs', done: false },
      { text: 'Plain bullet item', done: false },
      { text: 'Raw plain line item', done: false },
    ]);
  });

  it('handles CRLF Windows line endings and skips empty lines', () => {
    const items = parseBulkTodoPaste('First item\r\n\r\nSecond item\r\nThird item');
    expect(items).toEqual([
      { text: 'First item', done: false },
      { text: 'Second item', done: false },
      { text: 'Third item', done: false },
    ]);
  });

  it('reorders notes by index and parses multi-line note pastes', () => {
    const notes: NoteItem[] = [
      { id: 'n_1', text: 'First constraint' },
      { id: 'n_2', text: 'Second constraint' },
      { id: 'n_3', text: 'Third constraint' },
    ];

    expect(reorderNoteByIndex(notes, 2, 0)?.map((n) => n.id)).toEqual(['n_3', 'n_1', 'n_2']);
    expect(reorderNoteByIndex(notes, 0, 2)?.map((n) => n.id)).toEqual(['n_2', 'n_3', 'n_1']);
    expect(reorderNoteByIndex(notes, 1, 1)).toBeNull();
    expect(reorderNoteByIndex([notes[0]!], 0, 0)).toBeNull();

    expect(extractBulkNotePaste('Single note')).toBeNull();
    expect(extractBulkNotePaste('- Rule A\n• Rule B\n1、Rule C')).toEqual([
      'Rule A',
      'Rule B',
      'Rule C',
    ]);
  });
});
