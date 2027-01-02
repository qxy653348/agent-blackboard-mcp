import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, GripVertical, Pencil, Plus, X } from 'lucide-react';
import type { NoteItem } from '../../shared/types.js';
import { extractBulkNotePaste, reorderNoteByIndex } from '../utils/todo-helpers.js';

export interface NotesSectionProps {
  notes: NoteItem[];
  expanded: boolean;
  filterQuery?: string;
  label?: string;
  placeholder?: string;
  emptyFilterText?: string;
  onToggleExpanded: () => void;
  onAddNote: (text: string) => void;
  onAddNotes: (texts: string[]) => void;
  onUpdateNote: (index: number, nextText: string) => void;
  onReorderNote: (fromIndex: number, targetIndex: number) => void;
  onDeleteNote: (index: number) => void;
}

interface ActiveNoteDrag {
  fromIdx: number;
  note: NoteItem;
  targetIdx: number;
  left: number;
  top: number;
  width: number;
  height: number;
  deltaY: number;
}

export function NotesSection({
  notes,
  expanded,
  filterQuery = '',
  label = 'NOTES / 约束',
  placeholder = '+ 添加约束或备忘，回车保存（支持多行粘贴）...',
  emptyFilterText = '无匹配的约束/备忘',
  onToggleExpanded,
  onAddNote,
  onAddNotes,
  onUpdateNote,
  onReorderNote,
  onDeleteNote,
}: NotesSectionProps) {
  const [newText, setNewText] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [dragState, setDragState] = useState<ActiveNoteDrag | null>(null);

  const rowRefs = useRef(new Map<number, HTMLDivElement>());
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const onReorderRef = useRef(onReorderNote);
  onReorderRef.current = onReorderNote;

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const setRowRef = useCallback(
    (idx: number) => (el: HTMLDivElement | null) => {
      if (el) {
        rowRefs.current.set(idx, el);
      } else {
        rowRefs.current.delete(idx);
      }
    },
    [],
  );

  const normalizedFilter = filterQuery.trim().toLowerCase();
  const isFiltered = normalizedFilter.length > 0;

  const displayNotes =
    !isFiltered && dragState && dragState.targetIdx !== dragState.fromIdx
      ? (reorderNoteByIndex(notes, dragState.fromIdx, dragState.targetIdx) ?? notes)
      : notes;

  const noteOriginalIndex = new Map<NoteItem, number>();
  notes.forEach((n, idx) => noteOriginalIndex.set(n, idx));

  const visibleEntries = displayNotes
    .map((note) => ({ note, idx: noteOriginalIndex.get(note) ?? -1 }))
    .filter(
      ({ note, idx }) =>
        idx >= 0 && (!isFiltered || note.text.toLowerCase().includes(normalizedFilter)),
    );

  const commitAdd = () => {
    const clean = newText.trim();
    if (!clean) return;
    onAddNote(clean);
    setNewText('');
  };

  const handleQuickAddPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    const items = extractBulkNotePaste(pasted);
    if (!items) return;
    e.preventDefault();
    onAddNotes(items);
  };

  const startEdit = (idx: number, text: string) => {
    setEditingIdx(idx);
    setEditingValue(text);
  };

  const commitEdit = () => {
    if (editingIdx === null) return;
    const clean = editingValue.trim();
    if (clean) {
      onUpdateNote(editingIdx, clean);
    }
    setEditingIdx(null);
  };

  const handleRowPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    note: NoteItem,
    fromIdx: number,
    forceFromHandle: boolean,
  ) => {
    if (e.button !== 0 || isFiltered || notes.length < 2 || editingIdx !== null) return;
    if (
      !forceFromHandle &&
      (e.target as HTMLElement).closest('.bb-todo-text, button, input, textarea')
    ) {
      return;
    }

    e.preventDefault();
    dragCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    let latestDrag: ActiveNoteDrag | null = null;
    let otherMidpoints: number[] = [];
    let dragRect: DOMRect | null = null;
    let pointerOffsetY = 0;

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;

    const beginDrag = (ev: PointerEvent) => {
      const rowEl = rowRefs.current.get(fromIdx);
      if (!rowEl) return false;
      dragRect = rowEl.getBoundingClientRect();
      pointerOffsetY = startY - dragRect.top;

      const siblings: Array<{ top: number; mid: number }> = [];
      for (const [idx, el] of rowRefs.current.entries()) {
        if (idx === fromIdx) continue;
        const r = el.getBoundingClientRect();
        siblings.push({ top: r.top, mid: r.top + r.height / 2 });
      }
      siblings.sort((a, b) => a.top - b.top);
      otherMidpoints = siblings.map((s) => s.mid);

      window.getSelection()?.removeAllRanges();
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'grabbing';

      latestDrag = {
        fromIdx,
        note,
        targetIdx: fromIdx,
        left: dragRect.left,
        top: dragRect.top,
        width: dragRect.width,
        height: dragRect.height,
        deltaY: ev.clientY - startY,
      };
      setDragState(latestDrag);
      return true;
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      setDragState(null);
      dragCleanupRef.current = null;
    };

    const onMove = (ev: PointerEvent) => {
      if (!latestDrag) {
        const dx = Math.abs(ev.clientX - startX);
        const dy = Math.abs(ev.clientY - startY);
        if (dx < 4 && dy < 4) return;
        if (!beginDrag(ev)) {
          cleanup();
          return;
        }
      }
      if (!latestDrag || !dragRect) return;

      const deltaY = ev.clientY - startY;
      const floatingMidY = ev.clientY - pointerOffsetY + dragRect.height / 2;

      let targetIdx = 0;
      for (const mid of otherMidpoints) {
        if (floatingMidY > mid) {
          targetIdx++;
        } else {
          break;
        }
      }

      latestDrag = { ...latestDrag, deltaY, targetIdx };
      setDragState(latestDrag);
    };

    const onUp = () => {
      const finalDrag = latestDrag;
      cleanup();
      if (finalDrag && finalDrag.targetIdx !== finalDrag.fromIdx) {
        onReorderRef.current(finalDrag.fromIdx, finalDrag.targetIdx);
      }
    };

    const onCancel = () => cleanup();
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        cleanup();
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown);
  };

  const showContent = expanded || (isFiltered && visibleEntries.length > 0);

  return (
    <section className="bb-section">
      <div className="bb-section-header">
        <button
          type="button"
          className="bb-section-label"
          onClick={onToggleExpanded}
        >
          {showContent ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>
            {label} (
            {isFiltered ? `${visibleEntries.length}/${notes.length}` : notes.length})
          </span>
        </button>
      </div>

      {showContent && (
        <>
          <div className="bb-todo-list">
            {visibleEntries.map(({ note, idx }) => {
              const isEditing = editingIdx === idx;
              const isBeingDragged = dragState?.fromIdx === idx;
              const canDrag = !isFiltered && notes.length >= 2 && !isEditing;

              const rowClasses = [
                'bb-note-row',
                canDrag ? 'bb-todo-row-draggable' : '',
                isBeingDragged ? 'bb-todo-row-placeholder' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <div
                  key={`${note.id}-${idx}`}
                  ref={setRowRef(idx)}
                  className={rowClasses}
                  style={isBeingDragged ? { minHeight: dragState.height } : undefined}
                  onPointerDown={(e) => handleRowPointerDown(e, note, idx, false)}
                >
                  <span
                    className={`bb-drag-handle ${!canDrag ? 'disabled' : ''}`}
                    role="presentation"
                    title={canDrag ? '按住右侧空白处或手柄上下拖动排序' : undefined}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      handleRowPointerDown(e, note, idx, true);
                    }}
                  >
                    <GripVertical size={12} />
                  </span>
                  <span className="bb-note-bullet">•</span>
                  {isEditing ? (
                    <input
                      type="text"
                      className="bb-inline-edit"
                      value={editingValue}
                      autoFocus
                      onChange={(e) => setEditingValue(e.target.value)}
                      onBlur={commitEdit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit();
                        if (e.key === 'Escape') setEditingIdx(null);
                      }}
                    />
                  ) : (
                    <div className={`bb-todo-main ${canDrag ? 'draggable' : ''}`}>
                      <span className="bb-todo-text">{note.text}</span>
                    </div>
                  )}
                  {!isEditing && (
                    <div className="bb-row-actions">
                      <button
                        type="button"
                        className="bb-icon-btn bb-icon-btn-sm"
                        title="编辑约束"
                        aria-label="编辑约束"
                        onClick={() => startEdit(idx, note.text)}
                      >
                        <Pencil size={11} />
                      </button>
                      <button
                        type="button"
                        className="bb-icon-btn bb-icon-btn-sm"
                        title="删除"
                        aria-label="删除约束"
                        onClick={() => onDeleteNote(idx)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {isFiltered && visibleEntries.length === 0 && (
              <span className="bb-status-pill" style={{ paddingLeft: 18 }}>
                {emptyFilterText}
              </span>
            )}
          </div>

          <div className="bb-quick-add">
            <input
              type="text"
              className="bb-quick-add-input"
              placeholder={placeholder}
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onPaste={handleQuickAddPaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitAdd();
                }
              }}
            />
            {newText.trim().length > 0 && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                aria-label="添加约束"
                onClick={commitAdd}
              >
                <Plus size={14} />
              </button>
            )}
          </div>
        </>
      )}

      {dragState && (
        <div
          className="bb-todo-floating-card"
          style={{
            left: dragState.left,
            top: dragState.top,
            width: dragState.width,
            transform: `translate3d(0, ${dragState.deltaY}px, 0) scale(1.015)`,
          }}
        >
          <span className="bb-drag-handle" style={{ opacity: 0.9 }}>
            <GripVertical size={12} />
          </span>
          <span className="bb-note-bullet">•</span>
          <div className="bb-todo-main">
            <span className="bb-todo-text">{dragState.note.text}</span>
          </div>
        </div>
      )}
    </section>
  );
}
