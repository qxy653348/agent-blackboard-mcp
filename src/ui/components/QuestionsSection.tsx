import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  GripVertical,
  HelpCircle,
  Pencil,
  Play,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type { ConceptMastery, QuestionItem } from '../../shared/types.js';
import {
  type ParsedPasteQuestion,
  extractBulkQuestionPaste,
  reorderQuestionByGroupPosition,
} from '../utils/todo-helpers.js';

export interface QuestionsSectionProps {
  questions: QuestionItem[];
  expanded: boolean;
  resolvedExpanded: boolean;
  canSendMessage: boolean;
  filterQuery?: string;
  onToggleExpanded: () => void;
  onToggleResolvedExpanded: () => void;
  onAddQuestion: (text: string) => void;
  onAddQuestions: (items: ParsedPasteQuestion[]) => void;
  onToggleQuestion: (index: number) => void;
  onUpdateQuestionText: (index: number, nextText: string) => void;
  onReorderQuestion: (fromIndex: number, targetGroupPos: number) => void;
  onDeleteQuestion: (index: number) => void;
  onDispatchQuestion: (question: QuestionItem) => void;
  onConvertQuestionToConcept: (
    index: number,
    concept: { text: string; detail?: string; mastery: ConceptMastery },
  ) => void;
}

interface ActiveQuestionDrag {
  fromIdx: number;
  groupResolved: boolean;
  item: QuestionItem;
  fromGroupPos: number;
  targetGroupPos: number;
  left: number;
  top: number;
  width: number;
  height: number;
  deltaY: number;
}

export function QuestionsSection({
  questions,
  expanded,
  resolvedExpanded,
  canSendMessage,
  filterQuery = '',
  onToggleExpanded,
  onToggleResolvedExpanded,
  onAddQuestion,
  onAddQuestions,
  onToggleQuestion,
  onUpdateQuestionText,
  onReorderQuestion,
  onDeleteQuestion,
  onDispatchQuestion,
  onConvertQuestionToConcept,
}: QuestionsSectionProps) {
  const [newText, setNewText] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [convertingIdx, setConvertingIdx] = useState<number | null>(null);
  const [convertTitle, setConvertTitle] = useState('');
  const [convertDetail, setConvertDetail] = useState('');
  const [convertMastery, setConvertMastery] = useState<ConceptMastery>('fuzzy');
  const [dragState, setDragState] = useState<ActiveQuestionDrag | null>(null);

  const rowRefs = useRef(new Map<number, { el: HTMLDivElement; resolved: boolean }>());
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const onReorderRef = useRef(onReorderQuestion);
  onReorderRef.current = onReorderQuestion;

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const setRowRef = useCallback(
    (idx: number, resolved: boolean) => (el: HTMLDivElement | null) => {
      if (el) {
        rowRefs.current.set(idx, { el, resolved });
      } else {
        rowRefs.current.delete(idx);
      }
    },
    [],
  );

  const normalizedFilter = filterQuery.trim().toLowerCase();
  const isFiltered = normalizedFilter.length > 0;

  const displayQuestions =
    !isFiltered && dragState && dragState.targetGroupPos !== dragState.fromGroupPos
      ? (reorderQuestionByGroupPosition(
          questions,
          dragState.fromIdx,
          dragState.targetGroupPos,
        ) ?? questions)
      : questions;

  const itemOriginalIndex = new Map<QuestionItem, number>();
  questions.forEach((item, idx) => itemOriginalIndex.set(item, idx));

  const openEntries = displayQuestions
    .map((item) => ({ item, idx: itemOriginalIndex.get(item) ?? -1 }))
    .filter(
      ({ item, idx }) =>
        idx >= 0 &&
        !item.resolved &&
        (!isFiltered || item.text.toLowerCase().includes(normalizedFilter)),
    );
  const resolvedEntries = displayQuestions
    .map((item) => ({ item, idx: itemOriginalIndex.get(item) ?? -1 }))
    .filter(
      ({ item, idx }) =>
        idx >= 0 &&
        item.resolved &&
        (!isFiltered || item.text.toLowerCase().includes(normalizedFilter)),
    );
  const totalOpenCount = questions.filter((q) => !q.resolved).length;

  const commitAdd = () => {
    const clean = newText.trim();
    if (!clean) return;
    onAddQuestion(clean);
    setNewText('');
  };

  const handleQuickAddPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    const items = extractBulkQuestionPaste(pasted);
    if (!items) return;
    e.preventDefault();
    onAddQuestions(items);
  };

  const startEdit = (idx: number, text: string) => {
    setConvertingIdx(null);
    setEditingIdx(idx);
    setEditingValue(text);
  };

  const commitEdit = () => {
    if (editingIdx === null) return;
    const clean = editingValue.trim();
    if (clean) {
      onUpdateQuestionText(editingIdx, clean);
    }
    setEditingIdx(null);
  };

  const openConvert = (idx: number, item: QuestionItem) => {
    setEditingIdx(null);
    if (convertingIdx === idx) {
      setConvertingIdx(null);
      return;
    }
    setConvertingIdx(idx);
    setConvertTitle(item.text);
    setConvertDetail('');
    setConvertMastery('fuzzy');
  };

  const commitConvert = (idx: number) => {
    const cleanTitle = convertTitle.trim();
    if (!cleanTitle) return;
    const cleanDetail = convertDetail.trim();
    onConvertQuestionToConcept(idx, {
      text: cleanTitle,
      ...(cleanDetail ? { detail: cleanDetail } : {}),
      mastery: convertMastery,
    });
    setConvertingIdx(null);
    setConvertTitle('');
    setConvertDetail('');
  };

  const handleRowPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    item: QuestionItem,
    fromIdx: number,
    fromGroupPos: number,
    groupLength: number,
    forceFromHandle: boolean,
  ) => {
    if (
      e.button !== 0 ||
      isFiltered ||
      groupLength < 2 ||
      editingIdx !== null ||
      convertingIdx !== null
    ) {
      return;
    }
    if (
      !forceFromHandle &&
      (e.target as HTMLElement).closest('.bb-todo-text, button, input, textarea, select')
    ) {
      return;
    }

    e.preventDefault();
    dragCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const groupResolved = item.resolved;
    let latestDrag: ActiveQuestionDrag | null = null;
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
        if (meta.resolved !== groupResolved || idx === fromIdx) continue;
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
        groupResolved,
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

  const renderRow = (
    item: QuestionItem,
    idx: number,
    positionInGroup: number,
    groupLength: number,
  ) => {
    const isEditing = editingIdx === idx;
    const isConverting = convertingIdx === idx;
    const isBeingDragged = dragState?.fromIdx === idx;
    const canDrag = !isFiltered && groupLength >= 2 && !isEditing && !isConverting;

    const rowClasses = [
      'bb-todo-row',
      canDrag ? 'bb-todo-row-draggable' : '',
      isBeingDragged ? 'bb-todo-row-placeholder' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div key={`${item.id}-${idx}`} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div
          ref={setRowRef(idx, item.resolved)}
          className={rowClasses}
          style={isBeingDragged ? { minHeight: dragState.height } : undefined}
          onPointerDown={(e) =>
            handleRowPointerDown(e, item, idx, positionInGroup, groupLength, false)
          }
        >
          <span
            className={`bb-drag-handle ${!canDrag ? 'disabled' : ''}`}
            role="presentation"
            title={canDrag ? '按住拖动排序' : undefined}
            onPointerDown={(e) => {
              e.stopPropagation();
              handleRowPointerDown(e, item, idx, positionInGroup, groupLength, true);
            }}
          >
            <GripVertical size={12} />
          </span>

          <button
            type="button"
            className={`bb-checkbox bb-question-box ${item.resolved ? 'checked' : ''}`}
            title={item.resolved ? '标记为待解疑问' : '标记为已解开'}
            aria-label={item.resolved ? '标记为待解疑问' : '标记为已解开'}
            onClick={() => onToggleQuestion(idx)}
          >
            {item.resolved ? <Check size={11} strokeWidth={3} /> : <HelpCircle size={11} />}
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
              }}
            />
          ) : (
            <div className={`bb-todo-main ${canDrag ? 'draggable' : ''}`}>
              <span className={`bb-todo-text ${item.resolved ? 'done' : ''}`}>
                {item.text}
              </span>
            </div>
          )}

          {!isEditing && (
            <div className="bb-row-actions">
              {!item.resolved && (
                <button
                  type="button"
                  className="bb-icon-btn bb-icon-btn-sm"
                  title={canSendMessage ? '发给 AI 讲透解答' : '复制该疑问请教指令'}
                  aria-label="发给 AI 解答"
                  onClick={() => onDispatchQuestion(item)}
                >
                  <Play size={12} />
                </button>
              )}
              <button
                type="button"
                className={`bb-icon-btn bb-icon-btn-sm ${isConverting ? 'active' : ''}`}
                title="解开并一键转化为下方掌握清单概念卡"
                aria-label="转为概念卡"
                onClick={() => openConvert(idx, item)}
              >
                <Sparkles size={11} />
              </button>
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="编辑疑问"
                aria-label="编辑疑问"
                onClick={() => startEdit(idx, item.text)}
              >
                <Pencil size={11} />
              </button>
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="删除疑问"
                aria-label="删除疑问"
                onClick={() => onDeleteQuestion(idx)}
              >
                <X size={12} />
              </button>
            </div>
          )}
        </div>

        {isConverting && (
          <div className="bb-convert-card">
            <input
              type="text"
              className="bb-input"
              placeholder="概念卡标题 / 提问..."
              value={convertTitle}
              onChange={(e) => setConvertTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitConvert(idx);
                if (e.key === 'Escape') setConvertingIdx(null);
              }}
            />
            <input
              type="text"
              className="bb-input"
              placeholder="一句话答案 / 核心要点（可选，遮盖自测时隐藏）..."
              value={convertDetail}
              autoFocus
              onChange={(e) => setConvertDetail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitConvert(idx);
                if (e.key === 'Escape') setConvertingIdx(null);
              }}
            />
            <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
              <select
                className="bb-select"
                aria-label="初始掌握度"
                value={convertMastery}
                onChange={(e) => setConvertMastery(e.target.value as ConceptMastery)}
              >
                <option value="fuzzy">◐ 刚弄懂（标记为模糊待巩固）</option>
                <option value="mastered">● 已彻底掌握</option>
                <option value="new">○ 待系统学习</option>
              </select>
              <div className="bb-inline-row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="bb-btn bb-btn-ghost"
                  onClick={() => setConvertingIdx(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="bb-btn bb-btn-primary"
                  disabled={!convertTitle.trim()}
                  onClick={() => commitConvert(idx)}
                >
                  沉淀为概念卡
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const showContent =
    expanded || (isFiltered && openEntries.length + resolvedEntries.length > 0);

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
            ❓ 疑问与卡点 (
            {isFiltered
              ? `匹配 ${openEntries.length + resolvedEntries.length}/${questions.length}`
              : totalOpenCount > 0
                ? `待解 ${totalOpenCount}`
                : questions.length}
            )
          </span>
        </button>
      </div>

      {showContent && (
        <>
          <div className="bb-todo-list">
            {openEntries.map(({ item, idx }, pos) =>
              renderRow(item, idx, pos, openEntries.length),
            )}
            {isFiltered && openEntries.length === 0 && resolvedEntries.length === 0 && (
              <span className="bb-status-pill" style={{ paddingLeft: 18 }}>
                无匹配的疑问卡点
              </span>
            )}
          </div>

          <div className="bb-quick-add">
            <input
              type="text"
              className="bb-quick-add-input"
              placeholder="+ 随手记下刚冒出的疑惑，不打断主线（支持多行粘贴）..."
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
                aria-label="添加疑问"
                onClick={commitAdd}
              >
                <Plus size={14} />
              </button>
            )}
          </div>

          {resolvedEntries.length > 0 && (
            <div style={{ marginTop: 2 }}>
              <button
                type="button"
                className="bb-section-label"
                onClick={onToggleResolvedExpanded}
                style={{ padding: '2px 0' }}
              >
                {resolvedExpanded || isFiltered ? (
                  <ChevronDown size={13} />
                ) : (
                  <ChevronRight size={13} />
                )}
                <span>已解开 ({resolvedEntries.length})</span>
              </button>
              {(resolvedExpanded || isFiltered) && (
                <div className="bb-todo-list" style={{ marginTop: 4 }}>
                  {resolvedEntries.map(({ item, idx }, pos) =>
                    renderRow(item, idx, pos, resolvedEntries.length),
                  )}
                </div>
              )}
            </div>
          )}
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
          <span className={`bb-checkbox bb-question-box ${dragState.item.resolved ? 'checked' : ''}`}>
            {dragState.item.resolved ? <Check size={11} strokeWidth={3} /> : <HelpCircle size={11} />}
          </span>
          <div className="bb-todo-main">
            <span className={`bb-todo-text ${dragState.item.resolved ? 'done' : ''}`}>
              {dragState.item.text}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
