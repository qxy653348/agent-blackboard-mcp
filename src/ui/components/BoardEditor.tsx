import { AlertTriangle, RefreshCw } from 'lucide-react';
import type {
  BoardDocument,
  BoardMode,
  ConceptMastery,
  NoteItem,
  QuestionItem,
  TodoItem,
  UiPreferences,
} from '../../shared/types.js';
import { type SaveBoardFnResult, useDebouncedSave } from '../hooks/useDebouncedSave.js';
import {
  type ParsedPasteQuestion,
  type ParsedPasteTodo,
  reorderNoteByIndex,
  reorderQuestionByGroupPosition,
  reorderTodoByGroupPosition,
} from '../utils/todo-helpers.js';
import { ConceptsSection } from './ConceptsSection.js';
import { GoalSection } from './GoalSection.js';
import { NotesSection } from './NotesSection.js';
import { QuestionsSection } from './QuestionsSection.js';
import { TodoSection } from './TodoSection.js';

export interface BoardEditorProps {
  board: BoardDocument;
  uiPrefs: UiPreferences;
  canSendMessage: boolean;
  filterQuery?: string;
  onSaveBoard: (payload: {
    projectId: string;
    scope: 'project' | 'sub';
    mode?: BoardMode;
    subBoardSlug?: string;
    title: string;
    goal: string;
    questions?: QuestionItem[];
    todos: TodoItem[];
    notes: NoteItem[];
    expectedRevision?: string;
    forceOverwrite?: boolean;
  }) => Promise<SaveBoardFnResult | null>;
  onUpdateUiPrefs: (patch: Partial<UiPreferences>) => Promise<void>;
  onDispatchTodo: (board: BoardDocument, todo: TodoItem) => void;
  onVerifyUnderstanding?: (board: BoardDocument) => void;
  onDispatchQuestion?: (board: BoardDocument, question: QuestionItem) => void;
  onQuizConcept?: (board: BoardDocument, concept: TodoItem) => void;
  onPromoteTodo?: (todoId: string) => void;
  onBatchAddNotice?: (
    count: number,
    kind?: 'todo' | 'note' | 'question' | 'concept',
  ) => void;
}

export function BoardEditor({
  board,
  uiPrefs,
  canSendMessage,
  filterQuery = '',
  onSaveBoard,
  onUpdateUiPrefs,
  onDispatchTodo,
  onVerifyUnderstanding,
  onDispatchQuestion,
  onQuizConcept,
  onPromoteTodo,
  onBatchAddNotice,
}: BoardEditorProps) {
  const {
    draft,
    status,
    errorMessage,
    conflict,
    updateDraft,
    reloadDiskVersion,
    overwriteWithLocal,
  } = useDebouncedSave({
    board,
    saveFn: onSaveBoard,
    debounceMs: 250,
  });

  const handleGoalChange = (nextGoal: string) => {
    updateDraft((prev) => ({ ...prev, goal: nextGoal }), 'debounced');
  };

  const handleAddTodo = (text: string) => {
    const tempId = `t_local_${Date.now()}`;
    updateDraft(
      (prev) => ({
        ...prev,
        todos: [...prev.todos, { id: tempId, text, done: false }],
      }),
      'immediate',
    );
  };

  const handleAddTodos = (items: ParsedPasteTodo[]) => {
    if (items.length === 0) return;
    const base = Date.now();
    const additions: TodoItem[] = items.map((item, idx) => ({
      id: `t_local_${base}_${idx}`,
      text: item.text,
      done: item.done,
    }));
    updateDraft(
      (prev) => ({
        ...prev,
        todos: [...prev.todos, ...additions],
      }),
      'immediate',
    );
    onBatchAddNotice?.(additions.length);
  };

  const handleToggleTodo = (index: number) => {
    updateDraft(
      (prev) => ({
        ...prev,
        todos: prev.todos.map((item, i) =>
          i === index ? { ...item, done: !item.done } : item,
        ),
      }),
      'immediate',
    );
  };

  const handleUpdateTodoText = (index: number, nextText: string) => {
    updateDraft(
      (prev) => ({
        ...prev,
        todos: prev.todos.map((item, i) =>
          i === index ? { ...item, text: nextText } : item,
        ),
      }),
      'immediate',
    );
  };

  const handleMoveTodo = (index: number, direction: -1 | 1) => {
    updateDraft((prev) => {
      const target = prev.todos[index];
      if (!target) return prev;
      // Find nearest neighbor with the same completion status so moving visually matches UI groups
      let swapIdx = index + direction;
      while (swapIdx >= 0 && swapIdx < prev.todos.length) {
        if (prev.todos[swapIdx]?.done === target.done) break;
        swapIdx += direction;
      }
      if (swapIdx < 0 || swapIdx >= prev.todos.length) return prev;

      const nextTodos = [...prev.todos];
      const other = nextTodos[swapIdx]!;
      nextTodos[swapIdx] = target;
      nextTodos[index] = other;
      return { ...prev, todos: nextTodos };
    }, 'immediate');
  };

  const handleReorderTodo = (fromIndex: number, targetGroupPos: number) => {
    updateDraft((prev) => {
      const reordered = reorderTodoByGroupPosition(prev.todos, fromIndex, targetGroupPos);
      if (!reordered) return prev;
      return { ...prev, todos: reordered };
    }, 'immediate');
  };

  const handleDeleteTodo = (index: number) => {
    updateDraft(
      (prev) => ({
        ...prev,
        todos: prev.todos.filter((_, i) => i !== index),
      }),
      'immediate',
    );
  };

  const handleAddNote = (text: string) => {
    const tempId = `n_local_${Date.now()}`;
    updateDraft(
      (prev) => ({
        ...prev,
        notes: [...prev.notes, { id: tempId, text }],
      }),
      'immediate',
    );
  };

  const handleAddNotes = (texts: string[]) => {
    if (texts.length === 0) return;
    const base = Date.now();
    const additions: NoteItem[] = texts.map((text, idx) => ({
      id: `n_local_${base}_${idx}`,
      text,
    }));
    updateDraft(
      (prev) => ({
        ...prev,
        notes: [...prev.notes, ...additions],
      }),
      'immediate',
    );
    onBatchAddNotice?.(additions.length, 'note');
  };

  const handleUpdateNote = (index: number, nextText: string) => {
    updateDraft(
      (prev) => ({
        ...prev,
        notes: prev.notes.map((item, i) =>
          i === index ? { ...item, text: nextText } : item,
        ),
      }),
      'immediate',
    );
  };

  const handleReorderNote = (fromIndex: number, targetIndex: number) => {
    updateDraft((prev) => {
      const reordered = reorderNoteByIndex(prev.notes, fromIndex, targetIndex);
      if (!reordered) return prev;
      return { ...prev, notes: reordered };
    }, 'immediate');
  };

  const handleDeleteNote = (index: number) => {
    updateDraft(
      (prev) => ({
        ...prev,
        notes: prev.notes.filter((_, i) => i !== index),
      }),
      'immediate',
    );
  };

  // --- Learning Mode Handlers (Questions & 3-state Concepts) ---

  const handleAddQuestion = (text: string) => {
    const tempId = `q_local_${Date.now()}`;
    updateDraft(
      (prev) => ({
        ...prev,
        questions: [...prev.questions, { id: tempId, text, resolved: false }],
      }),
      'immediate',
    );
  };

  const handleAddQuestions = (items: ParsedPasteQuestion[]) => {
    if (items.length === 0) return;
    const base = Date.now();
    const additions: QuestionItem[] = items.map((item, idx) => ({
      id: `q_local_${base}_${idx}`,
      text: item.text,
      resolved: item.resolved,
    }));
    updateDraft(
      (prev) => ({
        ...prev,
        questions: [...prev.questions, ...additions],
      }),
      'immediate',
    );
    onBatchAddNotice?.(additions.length, 'question');
  };

  const handleToggleQuestion = (index: number) => {
    updateDraft(
      (prev) => ({
        ...prev,
        questions: prev.questions.map((item, i) =>
          i === index ? { ...item, resolved: !item.resolved } : item,
        ),
      }),
      'immediate',
    );
  };

  const handleUpdateQuestionText = (index: number, nextText: string) => {
    updateDraft(
      (prev) => ({
        ...prev,
        questions: prev.questions.map((item, i) =>
          i === index ? { ...item, text: nextText } : item,
        ),
      }),
      'immediate',
    );
  };

  const handleReorderQuestion = (fromIndex: number, targetGroupPos: number) => {
    updateDraft((prev) => {
      const reordered = reorderQuestionByGroupPosition(
        prev.questions,
        fromIndex,
        targetGroupPos,
      );
      if (!reordered) return prev;
      return { ...prev, questions: reordered };
    }, 'immediate');
  };

  const handleDeleteQuestion = (index: number) => {
    updateDraft(
      (prev) => ({
        ...prev,
        questions: prev.questions.filter((_, i) => i !== index),
      }),
      'immediate',
    );
  };

  const handleConvertQuestionToConcept = (
    questionIndex: number,
    concept: { text: string; detail?: string; mastery: ConceptMastery },
  ) => {
    const tempId = `t_local_${Date.now()}`;
    updateDraft(
      (prev) => ({
        ...prev,
        questions: prev.questions.map((q, i) =>
          i === questionIndex ? { ...q, resolved: true } : q,
        ),
        todos: [
          ...prev.todos,
          {
            id: tempId,
            text: concept.text,
            ...(concept.detail ? { detail: concept.detail } : {}),
            mastery: concept.mastery,
            done: concept.mastery === 'mastered',
          },
        ],
      }),
      'immediate',
    );
  };

  const handleAddConcept = (item: {
    text: string;
    detail?: string;
    mastery: ConceptMastery;
  }) => {
    const tempId = `t_local_${Date.now()}`;
    updateDraft(
      (prev) => ({
        ...prev,
        todos: [
          ...prev.todos,
          {
            id: tempId,
            text: item.text,
            ...(item.detail ? { detail: item.detail } : {}),
            mastery: item.mastery,
            done: item.mastery === 'mastered',
          },
        ],
      }),
      'immediate',
    );
  };

  const handleAddConcepts = (items: ParsedPasteTodo[]) => {
    if (items.length === 0) return;
    const base = Date.now();
    const additions: TodoItem[] = items.map((item, idx) => {
      const mastery: ConceptMastery =
        item.mastery ?? (item.done ? 'mastered' : 'new');
      return {
        id: `t_local_${base}_${idx}`,
        text: item.text,
        ...(item.detail ? { detail: item.detail } : {}),
        mastery,
        done: mastery === 'mastered',
      };
    });
    updateDraft(
      (prev) => ({
        ...prev,
        todos: [...prev.todos, ...additions],
      }),
      'immediate',
    );
    onBatchAddNotice?.(additions.length, 'concept');
  };

  const handleSetConceptMastery = (index: number, nextMastery: ConceptMastery) => {
    updateDraft(
      (prev) => ({
        ...prev,
        todos: prev.todos.map((item, i) =>
          i === index
            ? { ...item, mastery: nextMastery, done: nextMastery === 'mastered' }
            : item,
        ),
      }),
      'immediate',
    );
  };

  const handleUpdateConcept = (index: number, nextText: string, nextDetail?: string) => {
    updateDraft(
      (prev) => ({
        ...prev,
        todos: prev.todos.map((item, i) => {
          if (i !== index) return item;
          const updated: TodoItem = {
            ...item,
            text: nextText,
          };
          if (nextDetail && nextDetail.trim()) {
            updated.detail = nextDetail.trim();
          } else {
            delete updated.detail;
          }
          return updated;
        }),
      }),
      'immediate',
    );
  };

  const isLearning = draft.mode === 'learning';

  const liveBoardSnapshot: BoardDocument = {
    ...board,
    mode: draft.mode,
    title: draft.title,
    goal: draft.goal,
    questions: draft.questions,
    todos: draft.todos,
    notes: draft.notes,
  };

  return (
    <>
      {conflict && (
        <div className="bb-banner-conflict" role="alert">
          <div className="bb-inline-row" style={{ gap: 5 }}>
            <AlertTriangle size={14} />
            <span>外部编辑器已修改此 Markdown 文件</span>
          </div>
          <div className="bb-inline-row" style={{ gap: 5 }}>
            <button
              type="button"
              className="bb-btn"
              onClick={reloadDiskVersion}
            >
              <RefreshCw size={12} />
              加载磁盘版本
            </button>
            <button
              type="button"
              className="bb-btn bb-btn-danger"
              onClick={overwriteWithLocal}
            >
              覆盖写入
            </button>
          </div>
        </div>
      )}

      {status === 'error' && errorMessage && (
        <div className="bb-banner-conflict" role="alert">
          <span>保存失败：{errorMessage}</span>
        </div>
      )}

      <div className="bb-body">
        {isLearning ? (
          <>
            <GoalSection
              goal={draft.goal}
              saveStatus={status}
              onChange={handleGoalChange}
              label="💡 我的理解（费曼一句）"
              placeholder={
                board.scope === 'project'
                  ? '用你自己的话总结整门课/知识域的核心脉络与心智模型...'
                  : '用大白话写下核心理解（它解决什么问题 / 本质是什么），点右上角「检验」让 AI 挑漏洞...'
              }
              onVerifyUnderstanding={
                onVerifyUnderstanding
                  ? () => onVerifyUnderstanding(liveBoardSnapshot)
                  : undefined
              }
            />

            <QuestionsSection
              questions={draft.questions}
              expanded={uiPrefs.questionsExpanded ?? true}
              resolvedExpanded={uiPrefs.resolvedQuestionsExpanded ?? false}
              canSendMessage={canSendMessage}
              filterQuery={filterQuery}
              onToggleExpanded={() =>
                void onUpdateUiPrefs({
                  questionsExpanded: !(uiPrefs.questionsExpanded ?? true),
                })
              }
              onToggleResolvedExpanded={() =>
                void onUpdateUiPrefs({
                  resolvedQuestionsExpanded: !(uiPrefs.resolvedQuestionsExpanded ?? false),
                })
              }
              onAddQuestion={handleAddQuestion}
              onAddQuestions={handleAddQuestions}
              onToggleQuestion={handleToggleQuestion}
              onUpdateQuestionText={handleUpdateQuestionText}
              onReorderQuestion={handleReorderQuestion}
              onDeleteQuestion={handleDeleteQuestion}
              onDispatchQuestion={(q) => onDispatchQuestion?.(liveBoardSnapshot, q)}
              onConvertQuestionToConcept={handleConvertQuestionToConcept}
            />

            <ConceptsSection
              concepts={draft.todos}
              isSubBoard={board.scope === 'sub'}
              canSendMessage={canSendMessage}
              flashcardMaskMode={Boolean(uiPrefs.flashcardMaskMode)}
              masteredExpanded={uiPrefs.completedExpanded}
              filterQuery={filterQuery}
              onToggleMasteredExpanded={() =>
                void onUpdateUiPrefs({ completedExpanded: !uiPrefs.completedExpanded })
              }
              onAddConcept={handleAddConcept}
              onAddConcepts={handleAddConcepts}
              onSetConceptMastery={handleSetConceptMastery}
              onUpdateConcept={handleUpdateConcept}
              onMoveConcept={handleMoveTodo}
              onReorderConcept={handleReorderTodo}
              onDeleteConcept={handleDeleteTodo}
              onQuizConcept={(c) =>
                onQuizConcept
                  ? onQuizConcept(liveBoardSnapshot, c)
                  : onDispatchTodo(liveBoardSnapshot, c)
              }
              onPromoteConcept={onPromoteTodo}
            />

            <NotesSection
              notes={draft.notes}
              expanded={uiPrefs.notesExpanded}
              filterQuery={filterQuery}
              label="⚠️ 易错 / 对比与出处"
              placeholder="+ 记录易混淆对比、反例或资料页码/出处（支持多行粘贴）..."
              emptyFilterText="无匹配的易错点/参考"
              onToggleExpanded={() =>
                void onUpdateUiPrefs({ notesExpanded: !uiPrefs.notesExpanded })
              }
              onAddNote={handleAddNote}
              onAddNotes={handleAddNotes}
              onUpdateNote={handleUpdateNote}
              onReorderNote={handleReorderNote}
              onDeleteNote={handleDeleteNote}
            />
          </>
        ) : (
          <>
            <GoalSection
              goal={draft.goal}
              saveStatus={status}
              onChange={handleGoalChange}
              placeholder={
                board.scope === 'project'
                  ? '写下项目一句话或多行目标（无字数限制）...'
                  : '写下当前子黑板聚焦目标（无字数限制）...'
              }
            />

            <TodoSection
              todos={draft.todos}
              isSubBoard={board.scope === 'sub'}
              canSendMessage={canSendMessage}
              completedExpanded={uiPrefs.completedExpanded}
              filterQuery={filterQuery}
              onToggleCompletedExpanded={() =>
                void onUpdateUiPrefs({ completedExpanded: !uiPrefs.completedExpanded })
              }
              onAddTodo={handleAddTodo}
              onAddTodos={handleAddTodos}
              onToggleTodo={handleToggleTodo}
              onUpdateTodoText={handleUpdateTodoText}
              onMoveTodo={handleMoveTodo}
              onReorderTodo={handleReorderTodo}
              onDeleteTodo={handleDeleteTodo}
              onDispatchTodo={(todo) => onDispatchTodo(liveBoardSnapshot, todo)}
              onPromoteTodo={onPromoteTodo}
            />

            <NotesSection
              notes={draft.notes}
              expanded={uiPrefs.notesExpanded}
              filterQuery={filterQuery}
              onToggleExpanded={() =>
                void onUpdateUiPrefs({ notesExpanded: !uiPrefs.notesExpanded })
              }
              onAddNote={handleAddNote}
              onAddNotes={handleAddNotes}
              onUpdateNote={handleUpdateNote}
              onReorderNote={handleReorderNote}
              onDeleteNote={handleDeleteNote}
            />
          </>
        )}

        {board.extraSections.length > 0 && (
          <div className="bb-extra-notice">
            已无损保留 {board.extraSections.length} 个自定义 Markdown 章节（
            {board.extraSections.map((s) => s.heading.replace(/^##\s*/, '')).join('、')}
            ），保存时自动保留原样。
          </div>
        )}
      </div>
    </>
  );
}
