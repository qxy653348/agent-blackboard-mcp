import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Pencil,
  Play,
  Plus,
  X,
} from 'lucide-react';
import type { TodoItem } from '../../shared/types.js';
import {
  type ParsedPasteTodo,
  extractBulkTodoPaste,
  reorderTodoByGroupPosition,
} from '../utils/todo-helpers.js';

export interface TodoSectionProps {
  todos: TodoItem[];
  isSubBoard: boolean;
  canSendMessage: boolean;
  completedExpanded: boolean;
  filterQuery?: string;
  onToggleCompletedExpanded: () => void;
  onAddTodo: (text: string) => void;
  onAddTodos: (items: ParsedPasteTodo[]) => void;
  onToggleTodo: (index: number) => void;
  onUpdateTodoText: (index: number, nextText: string) => void;
  onMoveTodo: (index: number, direction: -1 | 1) => void;
  onReorderTodo: (fromIndex: number, targetGroupPos: number) => void;
  onDeleteTodo: (index: number) => void;
  onDispatchTodo: (todo: TodoItem) => void;
  onPromoteTodo?: (todoId: string) => void;
}

interface ActiveDragState {
  fromIdx: number;
  groupDone: boolean;
  item: TodoItem;
  fromGroupPos: number;
  targetGroupPos: number;
  left: number;
  top: number;
  width: number;
  height: number;
  deltaY: number;
}

export function TodoSection({
  todos,
  isSubBoard,
  canSendMessage,
  completedExpanded,
  filterQuery = '',
  onToggleCompletedExpanded,
  onAddTodo,
  onAddTodos,
  onToggleTodo,
  onUpdateTodoText,
  onMoveTodo,
  onReorderTodo,
  onDeleteTodo,
  onDispatchTodo,
  onPromoteTodo,
}: TodoSectionProps) {
  const [newText, setNewText] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);

  const rowRefs = useRef(new Map<number, { el: HTMLDivElement; done: boolean }>());
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const onReorderRef = useRef(onReorderTodo);
  onReorderRef.current = onReorderTodo;

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const setRowRef = useCallback(
    (idx: number, done: boolean) => (el: HTMLDivElement | null) => {
      if (el) {
        rowRefs.current.set(idx, { el, done });
      } else {
        rowRefs.current.delete(idx);
      }
    },
    [],
  );

  const normalizedFilter = filterQuery.trim().toLowerCase();
  const isFiltered = normalizedFilter.length > 0;

  // Build visual preview order during drag so rows smoothly shift out of the way in real time
  const displayTodos =
    !isFiltered && dragState && dragState.targetGroupPos !== dragState.fromGroupPos
      ? (reorderTodoByGroupPosition(todos, dragState.fromIdx, dragState.targetGroupPos) ?? todos)
      : todos;

  // Preserve original index reference for each item so callbacks map back cleanly
  const itemOriginalIndex = new Map<TodoItem, number>();
  todos.forEach((item, idx) => itemOriginalIndex.set(item, idx));

  const openEntries = displayTodos
    .map((item) => ({ item, idx: itemOriginalIndex.get(item) ?? -1 }))
    .filter(
      ({ item, idx }) =>
        idx >= 0 &&
        !item.done &&
        (!isFiltered || item.text.toLowerCase().includes(normalizedFilter)),
    );
  const doneEntries = displayTodos
    .map((item) => ({ item, idx: itemOriginalIndex.get(item) ?? -1 }))
    .filter(
      ({ item, idx }) =>
        idx >= 0 &&
        item.done &&
        (!isFiltered || item.text.toLowerCase().includes(normalizedFilter)),
    );
  const totalDoneCount = todos.filter((t) => t.done).length;

  const commitAdd = () => {
    const clean = newText.trim();
    if (!clean) return;
    onAddTodo(clean);
    setNewText('');
  };

  const handleQuickAddPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    const items = extractBulkTodoPaste(pasted);
    if (!items) return;
    e.preventDefault();
    onAddTodos(items);
  };

  const startEdit = (idx: number, text: string) => {
    setEditingIdx(idx);
    setEditingValue(text);
  };

  const commitEdit = () => {
    if (editingIdx === null) return;
    const clean = editingValue.trim();
    if (clean) {
      onUpdateTodoText(editingIdx, clean);
    }
    setEditingIdx(null);
  };

  const handleRowPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    item: TodoItem,
    fromIdx: number,
    fromGroupPos: number,
    groupLength: number,
    forceFromHandle: boolean,
  ) => {
    if (e.button !== 0 || isFiltered || groupLength < 2 || editingIdx !== null) return;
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
    const groupDone = item.done;
    let latestDrag: ActiveDragState | null = null;
    let otherMidpoints: number[] = [];
    let dragRect: DOMRect | null = null;
    let pointerOffsetY = 0;

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;

    const beginDrag = (ev: PointerEvent) => {
      const rowMeta = rowRefs.current.get(fromIdx);
      if (!rowMeta) return false;
      dragRect = rowMeta.el.getBoundingClientRect();
      pointerOffsetY = startY - dragRect.top;

      // Snapshot immutable initial midpoints of all sibling rows in the same group (zero jitter)
      const siblings: Array<{ top: number; mid: number }> = [];
      for (const [idx, meta] of rowRefs.current.entries()) {
        if (meta.done !== groupDone || idx === fromIdx) continue;
        const r = meta.el.getBoundingClientRect();
        siblings.push({ top: r.top, mid: r.top + r.height / 2 });
      }
      siblings.sort((a, b) => a.top - b.top);
      otherMidpoints = siblings.map((s) => s.mid);

      window.getSelection()?.removeAllRanges();
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'grabbing';

      latestDrag = {
        fromIdx,
        groupDone,
        item,
        fromGroupPos,
        targetGroupPos: fromGroupPos,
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

      let targetGroupPos = 0;
      for (const mid of otherMidpoints) {
        if (floatingMidY > mid) {
          targetGroupPos++;
        } else {
          break;
        }
      }

      latestDrag = {
        ...latestDrag,
        deltaY,
        targetGroupPos,
      };
      setDragState(latestDrag);
    };

    const onUp = () => {
      const finalDrag = latestDrag;
      cleanup();
      if (finalDrag && finalDrag.targetGroupPos !== finalDrag.fromGroupPos) {
        onReorderRef.current(finalDrag.fromIdx, finalDrag.targetGroupPos);
      }
    };

    const onCancel = () => {
      cleanup();
    };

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

  const renderRow = (item: TodoItem, idx: number, positionInGroup: number, groupLength: number) => {
    const isEditing = editingIdx === idx;
    const isBeingDragged = dragState?.fromIdx === idx;
    const canDrag = !isFiltered && groupLength >= 2 && !isEditing;

    const rowClasses = [
      'bb-todo-row',
      canDrag ? 'bb-todo-row-draggable' : '',
      isBeingDragged ? 'bb-todo-row-placeholder' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div
        key={`${item.id}-${idx}`}
        ref={setRowRef(idx, item.done)}
        className={rowClasses}
        style={isBeingDragged ? { minHeight: dragState.height } : undefined}
        onPointerDown={(e) => handleRowPointerDown(e, item, idx, positionInGroup, groupLength, false)}
      >
        <span
          className={`bb-drag-handle ${!canDrag ? 'disabled' : ''}`}
          role="presentation"
          title={canDrag ? '按住条目或手柄上下拖动排序' : undefined}
          onPointerDown={(e) => {
            e.stopPropagation();
            handleRowPointerDown(e, item, idx, positionInGroup, groupLength, true);
          }}
        >
          <GripVertical size={12} />
        </span>

        <button
          type="button"
          className={`bb-checkbox ${item.done ? 'checked' : ''}`}
          aria-label={item.done ? '标记为未完成' : '标记为已完成'}
          onClick={() => onToggleTodo(idx)}
        >
          {item.done && <Check size={11} strokeWidth={3} />}
        </button>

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
              if (e.altKey && e.key === 'ArrowUp') {
                e.preventDefault();
                commitEdit();
                onMoveTodo(idx, -1);
              }
              if (e.altKey && e.key === 'ArrowDown') {
                e.preventDefault();
                commitEdit();
                onMoveTodo(idx, 1);
              }
            }}
          />
        ) : (
          <div className={`bb-todo-main ${canDrag ? 'draggable' : ''}`}>
            <span className={`bb-todo-text ${item.done ? 'done' : ''}`}>
              {item.text}
            </span>
          </div>
        )}

        {!isEditing && (
          <div className="bb-row-actions">
            {!item.done && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title={canSendMessage ? '派发给 AI 执行' : '复制该条任务指令'}
                aria-label="派发给 AI"
                onClick={() => onDispatchTodo(item)}
              >
                <Play size={12} />
              </button>
            )}
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              title="编辑待办"
              aria-label="编辑待办"
              onClick={() => startEdit(idx, item.text)}
            >
              <Pencil size={11} />
            </button>
            {isSubBoard && onPromoteTodo && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="提升到项目主黑板"
                aria-label="提升到主黑板"
                onClick={() => onPromoteTodo(item.id)}
              >
                <ArrowUpRight size={13} />
              </button>
            )}
            {positionInGroup > 0 && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="上移"
                aria-label="上移"
                onClick={() => onMoveTodo(idx, -1)}
              >
                <ArrowUp size={12} />
              </button>
            )}
            {positionInGroup < groupLength - 1 && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="下移"
                aria-label="下移"
                onClick={() => onMoveTodo(idx, 1)}
              >
                <ArrowDown size={12} />
              </button>
            )}
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              title="删除"
              aria-label="删除"
              onClick={() => onDeleteTodo(idx)}
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="bb-section">
      <div className="bb-section-header">
        <span className="bb-section-label">
          TODO (
          {isFiltered
            ? `匹配 ${openEntries.length + doneEntries.length}/${todos.length}`
            : `${totalDoneCount}/${todos.length}`}
          )
        </span>
      </div>

      <div className="bb-todo-list">
        {openEntries.map(({ item, idx }, pos) => renderRow(item, idx, pos, openEntries.length))}
        {isFiltered && openEntries.length === 0 && doneEntries.length === 0 && (
          <span className="bb-status-pill" style={{ paddingLeft: 18 }}>
            无匹配的待办事项
          </span>
        )}
      </div>

      <div className="bb-quick-add">
        <input
          type="text"
          className="bb-quick-add-input"
          placeholder="+ 添加待办，回车保存（支持多行粘贴批量添加）..."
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
            aria-label="添加待办"
            onClick={commitAdd}
          >
            <Plus size={14} />
          </button>
        )}
      </div>

      {doneEntries.length > 0 && (
        <div style={{ marginTop: 4 }}>
          <button
            type="button"
            className="bb-section-label"
            onClick={onToggleCompletedExpanded}
            style={{ padding: '2px 0' }}
          >
            {completedExpanded || isFiltered ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>已完成 ({doneEntries.length})</span>
          </button>
          {(completedExpanded || isFiltered) && (
            <div className="bb-todo-list" style={{ marginTop: 4 }}>
              {doneEntries.map(({ item, idx }, pos) =>
                renderRow(item, idx, pos, doneEntries.length),
              )}
            </div>
          )}
        </div>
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
          <span className={`bb-checkbox ${dragState.item.done ? 'checked' : ''}`}>
            {dragState.item.done && <Check size={11} strokeWidth={3} />}
          </span>
          <div className="bb-todo-main">
            <span className={`bb-todo-text ${dragState.item.done ? 'done' : ''}`}>
              {dragState.item.text}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
