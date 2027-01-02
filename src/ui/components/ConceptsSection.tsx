import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  GripVertical,
  Pencil,
  Play,
  Plus,
  X,
} from 'lucide-react';
import type { ConceptMastery, TodoItem } from '../../shared/types.js';
import {
  type ParsedPasteTodo,
  cycleConceptMastery,
  extractBulkTodoPaste,
  getClientTodoMastery,
  reorderTodoByGroupPosition,
  splitClientConceptInput,
} from '../utils/todo-helpers.js';

export interface ConceptsSectionProps {
  concepts: TodoItem[];
  isSubBoard: boolean;
  canSendMessage: boolean;
  flashcardMaskMode: boolean;
  masteredExpanded: boolean;
  filterQuery?: string;
  onToggleMasteredExpanded: () => void;
  onAddConcept: (item: { text: string; detail?: string; mastery: ConceptMastery }) => void;
  onAddConcepts: (items: ParsedPasteTodo[]) => void;
  onSetConceptMastery: (index: number, nextMastery: ConceptMastery) => void;
  onUpdateConcept: (index: number, nextText: string, nextDetail?: string) => void;
  onMoveConcept: (index: number, direction: -1 | 1) => void;
  onReorderConcept: (fromIndex: number, targetGroupPos: number) => void;
  onDeleteConcept: (index: number) => void;
  onQuizConcept: (concept: TodoItem) => void;
  onPromoteConcept?: (todoId: string) => void;
}

interface ActiveConceptDrag {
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

const MASTERY_TITLES: Record<ConceptMastery, string> = {
  new: '○ 未学（点击切换为 ◐ 模糊待强化）',
  fuzzy: '◐ 模糊/需复习（点击切换为 ● 已掌握）',
  mastered: '● 已掌握（点击重置为 ○ 未学）',
};

export function ConceptsSection({
  concepts,
  isSubBoard,
  canSendMessage,
  flashcardMaskMode,
  masteredExpanded,
  filterQuery = '',
  onToggleMasteredExpanded,
  onAddConcept,
  onAddConcepts,
  onSetConceptMastery,
  onUpdateConcept,
  onMoveConcept,
  onReorderConcept,
  onDeleteConcept,
  onQuizConcept,
  onPromoteConcept,
}: ConceptsSectionProps) {
  const [newText, setNewText] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingPrompt, setEditingPrompt] = useState('');
  const [editingDetail, setEditingDetail] = useState('');
  const [peekedIds, setPeekedIds] = useState<Record<string, boolean>>({});
  const [dragState, setDragState] = useState<ActiveConceptDrag | null>(null);

  const rowRefs = useRef(new Map<number, { el: HTMLDivElement; done: boolean }>());
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const onReorderRef = useRef(onReorderConcept);
  onReorderRef.current = onReorderConcept;

  // Reset temporary peeked cards whenever global flashcardMaskMode toggles on
  useEffect(() => {
    if (flashcardMaskMode) {
      setPeekedIds({});
    }
  }, [flashcardMaskMode]);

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

  const displayConcepts =
    !isFiltered && dragState && dragState.targetGroupPos !== dragState.fromGroupPos
      ? (reorderTodoByGroupPosition(concepts, dragState.fromIdx, dragState.targetGroupPos) ??
        concepts)
      : concepts;

  const itemOriginalIndex = new Map<TodoItem, number>();
  concepts.forEach((item, idx) => itemOriginalIndex.set(item, idx));

  const matchesSearch = (item: TodoItem): boolean => {
    if (!isFiltered) return true;
    return (
      item.text.toLowerCase().includes(normalizedFilter) ||
      (item.detail?.toLowerCase().includes(normalizedFilter) ?? false)
    );
  };

  // Active group: both `new` (○) and `fuzzy` (◐), both having item.done === false
  const activeEntries = displayConcepts
    .map((item) => ({ item, idx: itemOriginalIndex.get(item) ?? -1 }))
    .filter(({ item, idx }) => idx >= 0 && !item.done && matchesSearch(item));

  const masteredEntries = displayConcepts
    .map((item) => ({ item, idx: itemOriginalIndex.get(item) ?? -1 }))
    .filter(({ item, idx }) => idx >= 0 && item.done && matchesSearch(item));

  const masteredCount = concepts.filter((c) => getClientTodoMastery(c) === 'mastered').length;
  const fuzzyCount = concepts.filter((c) => getClientTodoMastery(c) === 'fuzzy').length;
  const newCount = concepts.length - masteredCount - fuzzyCount;

  const commitAdd = () => {
    const clean = newText.trim();
    if (!clean) return;
    const split = splitClientConceptInput(clean);
    onAddConcept({
      text: split.text,
      detail: split.detail,
      mastery: 'new',
    });
    setNewText('');
  };

  const handleQuickAddPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    const items = extractBulkTodoPaste(pasted, { learningMode: true });
    if (!items) return;
    e.preventDefault();
    onAddConcepts(items);
  };

  const startEdit = (idx: number, item: TodoItem) => {
    setEditingIdx(idx);
    setEditingPrompt(item.text);
    setEditingDetail(item.detail ?? '');
  };

  const commitEdit = () => {
    if (editingIdx === null) return;
    const cleanPrompt = editingPrompt.trim();
    if (cleanPrompt) {
      const split = !editingDetail.trim()
        ? splitClientConceptInput(cleanPrompt)
        : { text: cleanPrompt, detail: editingDetail.trim() };
      onUpdateConcept(editingIdx, split.text, split.detail);
    }
    setEditingIdx(null);
  };

  const togglePeek = (id: string) => {
    setPeekedIds((prev) => ({ ...prev, [id]: !prev[id] }));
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
      (e.target as HTMLElement).closest(
        '.bb-todo-text, .bb-concept-detail, .bb-flashcard-mask, button, input, textarea',
      )
    ) {
      return;
    }

    e.preventDefault();
    dragCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const groupDone = item.done;
    let latestDrag: ActiveConceptDrag | null = null;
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
      window.removeEventListener('pointercancel', cleanup);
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
        if (floatingMidY > mid) targetGroupPos++;
        else break;
      }

      latestDrag = { ...latestDrag, deltaY, targetGroupPos };
      setDragState(latestDrag);
    };

    const onUp = () => {
      const finalDrag = latestDrag;
      cleanup();
      if (finalDrag && finalDrag.targetGroupPos !== finalDrag.fromGroupPos) {
        onReorderRef.current(finalDrag.fromIdx, finalDrag.targetGroupPos);
      }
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
    window.addEventListener('pointercancel', cleanup);
    window.addEventListener('keydown', onKeyDown);
  };

  const renderMasteryIcon = (mastery: ConceptMastery) => {
    if (mastery === 'mastered') return <Check size={10} strokeWidth={3} />;
    if (mastery === 'fuzzy') return <span className="bb-mastery-half" aria-hidden="true" />;
    return null;
  };

  const renderRow = (
    item: TodoItem,
    idx: number,
    positionInGroup: number,
    groupLength: number,
  ) => {
    const mastery = getClientTodoMastery(item);
    const isEditing = editingIdx === idx;
    const isBeingDragged = dragState?.fromIdx === idx;
    const canDrag = !isFiltered && groupLength >= 2 && !isEditing;
    const isPeeked = Boolean(peekedIds[item.id]);
    const detailHidden = flashcardMaskMode && !isPeeked && !isFiltered;

    const rowClasses = [
      'bb-todo-row',
      mastery === 'fuzzy' ? 'bb-concept-row-fuzzy' : '',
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
        onPointerDown={(e) =>
          handleRowPointerDown(e, item, idx, positionInGroup, groupLength, false)
        }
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
          className={`bb-mastery-btn bb-mastery-${mastery}`}
          title={MASTERY_TITLES[mastery]}
          aria-label={MASTERY_TITLES[mastery]}
          onClick={() => onSetConceptMastery(idx, cycleConceptMastery(mastery))}
        >
          {renderMasteryIcon(mastery)}
        </button>

        {isEditing ? (
          <div className="bb-concept-edit-box">
            <input
              type="text"
              className="bb-inline-edit"
              placeholder="概念或自测问题..."
              value={editingPrompt}
              autoFocus
              onChange={(e) => setEditingPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitEdit();
                if (e.key === 'Escape') setEditingIdx(null);
              }}
            />
            <input
              type="text"
              className="bb-inline-edit"
              style={{ fontSize: 12 }}
              placeholder="折叠答案 / 核心要点（可选，开启遮盖时隐藏）..."
              value={editingDetail}
              onChange={(e) => setEditingDetail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitEdit();
                if (e.key === 'Escape') setEditingIdx(null);
              }}
            />
            <div className="bb-inline-row" style={{ justifyContent: 'flex-end', gap: 4 }}>
              <button
                type="button"
                className="bb-btn bb-btn-ghost"
                style={{ padding: '2px 6px', fontSize: 11 }}
                onClick={() => setEditingIdx(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="bb-btn bb-btn-primary"
                style={{ padding: '2px 8px', fontSize: 11 }}
                onClick={commitEdit}
              >
                保存
              </button>
            </div>
          </div>
        ) : (
          <div className={`bb-todo-main ${canDrag ? 'draggable' : ''}`}>
            <span className={`bb-todo-text ${mastery === 'mastered' ? 'done' : ''}`}>
              {item.text}
            </span>
            {item.detail && (
              <div style={{ marginTop: 3 }}>
                {detailHidden ? (
                  <button
                    type="button"
                    className="bb-flashcard-mask"
                    title="先在脑海回忆答案，点击揭晓核对"
                    onClick={() => togglePeek(item.id)}
                  >
                    <Eye size={11} />
                    <span>点击回忆 / 查看答案</span>
                  </button>
                ) : (
                  <div className="bb-concept-detail">
                    <span>{item.detail}</span>
                    {flashcardMaskMode && (
                      <button
                        type="button"
                        className="bb-icon-btn bb-icon-btn-sm"
                        style={{ width: 18, height: 18, marginLeft: 4 }}
                        title="重新遮盖答案"
                        aria-label="重新遮盖答案"
                        onClick={() => togglePeek(item.id)}
                      >
                        <EyeOff size={10} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!isEditing && (
          <div className="bb-row-actions">
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              title={canSendMessage ? '让 AI 围绕该知识点出题考我' : '复制该知识点自测指令'}
              aria-label="让 AI 考我"
              onClick={() => onQuizConcept(item)}
            >
              <Play size={12} />
            </button>
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              title="编辑概念与折叠答案"
              aria-label="编辑概念"
              onClick={() => startEdit(idx, item)}
            >
              <Pencil size={11} />
            </button>
            {isSubBoard && onPromoteConcept && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="沉淀到学科主黑板"
                aria-label="提升到主黑板"
                onClick={() => onPromoteConcept(item.id)}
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
                onClick={() => onMoveConcept(idx, -1)}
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
                onClick={() => onMoveConcept(idx, 1)}
              >
                <ArrowDown size={12} />
              </button>
            )}
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              title="删除"
              aria-label="删除"
              onClick={() => onDeleteConcept(idx)}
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
        <span className="bb-section-label">🧩 掌握清单</span>
        <span className="bb-mastery-stats" title="● 已掌握 / ◐ 模糊待强化 / ○ 未学">
          <span className="bb-stat-mastered">● {masteredCount}</span>
          <span className="bb-stat-fuzzy">◐ {fuzzyCount}</span>
          <span className="bb-stat-new">○ {newCount}</span>
        </span>
      </div>

      <div className="bb-todo-list">
        {activeEntries.map(({ item, idx }, pos) =>
          renderRow(item, idx, pos, activeEntries.length),
        )}
        {isFiltered && activeEntries.length === 0 && masteredEntries.length === 0 && (
          <span className="bb-status-pill" style={{ paddingLeft: 18 }}>
            无匹配的知识点
          </span>
        )}
      </div>

      <div className="bb-quick-add">
        <input
          type="text"
          className="bb-quick-add-input"
          placeholder="+ 添加概念（支持“问题 :: 答案”附折叠解析与多行粘贴）..."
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
            aria-label="添加概念"
            onClick={commitAdd}
          >
            <Plus size={14} />
          </button>
        )}
      </div>

      {masteredEntries.length > 0 && (
        <div style={{ marginTop: 4 }}>
          <button
            type="button"
            className="bb-section-label"
            onClick={onToggleMasteredExpanded}
            style={{ padding: '2px 0' }}
          >
            {masteredExpanded || isFiltered ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronRight size={13} />
            )}
            <span>已掌握 ({masteredEntries.length})</span>
          </button>
          {(masteredExpanded || isFiltered) && (
            <div className="bb-todo-list" style={{ marginTop: 4 }}>
              {masteredEntries.map(({ item, idx }, pos) =>
                renderRow(item, idx, pos, masteredEntries.length),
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
          <span className={`bb-mastery-btn bb-mastery-${getClientTodoMastery(dragState.item)}`}>
            {renderMasteryIcon(getClientTodoMastery(dragState.item))}
          </span>
          <div className="bb-todo-main">
            <span className="bb-todo-text">{dragState.item.text}</span>
          </div>
        </div>
      )}
    </section>
  );
}
