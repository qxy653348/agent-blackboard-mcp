import { useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  Folder,
  FolderPlus,
  GraduationCap,
  LayoutGrid,
  Pin,
  Play,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AntigravityConversationSummary,
  BlackboardStatePayload,
  BoardDocument,
  BoardMode,
  DiscoveredDocFile,
  NoteItem,
  QuestionItem,
  SelectedProposalOp,
  TodoItem,
  UiPreferences,
} from '../../shared/types.js';
import type { SaveBoardFnResult } from '../hooks/useDebouncedSave.js';
import { getClientTodoMastery } from '../utils/todo-helpers.js';
import { BoardEditor } from './BoardEditor.js';
import { FooterBar } from './FooterBar.js';
import { HeaderBar, type ImportDocumentRequest } from './HeaderBar.js';
import { MasterGoalBanner } from './MasterGoalBanner.js';
import { ProposalBanner } from './ProposalBanner.js';

export interface GlobalDashboardProps {
  state: BlackboardStatePayload;
  dualColumn: boolean;
  topBar?: React.ReactNode;
  desktopFrame?: boolean;
  canUpdateModelContext: boolean;
  canSendMessage: boolean;
  contextAttached: boolean;
  onSwitchProject: (projectId: string) => Promise<void>;
  onAddProject: (rootPath: string, name?: string, masterMode?: BoardMode) => Promise<void>;
  onSelectBoard: (slug: string | null) => Promise<void>;
  onCreateSubBoard: (title: string, mode?: BoardMode) => Promise<void>;
  onSetBoardMode?: (
    scope: 'project' | 'sub',
    mode: BoardMode,
    slug?: string,
  ) => Promise<void>;
  onToggleFlashcardMask?: () => void;
  onRefresh: () => Promise<void>;
  onSwitchStorageMode: (mode: 'hybrid' | 'global-only') => Promise<void>;
  onToggleGitExclude: (excluded: boolean) => Promise<void>;
  onSubBoardAction: (
    action: 'rename' | 'pin' | 'unpin' | 'archive' | 'restore' | 'delete' | 'link_conversation',
    payload?: { title?: string; conversationId?: string },
  ) => Promise<void>;
  onLoadConversations?: () => Promise<AntigravityConversationSummary[]>;
  onScanProjectDocs?: () => Promise<DiscoveredDocFile[]>;
  onImportDocument?: (req: ImportDocumentRequest) => Promise<boolean>;
  onExportWeeklyReport?: () => Promise<void>;
  onCopyEmbedUrl?: () => void;
  searchOpen?: boolean;
  searchQuery?: string;
  onToggleSearch?: () => void;
  onSearchQueryChange?: (q: string) => void;
  autoExpandProposalId?: string | null;
  hotkeyState?: {
    hotkey: string;
    enabled: boolean;
    registered: boolean;
    onChange: (hotkey: string) => void;
    onRecordingChange?: (recording: boolean) => void;
  };
  onResetOverlayPosition?: () => void;
  onQuitOverlay?: () => void;
  onBatchAddNotice?: (
    count: number,
    kind?: 'todo' | 'note' | 'question' | 'concept',
  ) => void;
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
  onResolveProposal: (
    proposalId: string,
    decision: 'accept' | 'dismiss',
    selectedOps?: SelectedProposalOp[],
  ) => Promise<void>;
  onToggleAttachContext: () => void;
  onRandomQuiz?: () => void;
  onOpenSourceFile: () => void;
  onToggleWriteMode: () => void;
  onUndoDirectWrite: () => void;
  onDispatchTodo: (board: BoardDocument, todo: TodoItem) => void;
  onVerifyUnderstanding?: (board: BoardDocument) => void;
  onDispatchQuestion?: (board: BoardDocument, question: QuestionItem) => void;
  onQuizConcept?: (board: BoardDocument, concept: TodoItem) => void;
  onPromoteTodo: (todoId: string) => void;
}

export function GlobalDashboard(props: GlobalDashboardProps) {
  const { state, dualColumn } = props;
  const [addingProj, setAddingProj] = useState(false);
  const [projPath, setProjPath] = useState('');
  const [projMode, setProjMode] = useState<BoardMode>('task');
  const [addingSub, setAddingSub] = useState(false);
  const [subTitle, setSubTitle] = useState('');
  const [subMode, setSubMode] = useState<BoardMode>(state.masterBoard.mode ?? 'task');
  const [showArchived, setShowArchived] = useState(false);
  const [reviewViewOpen, setReviewViewOpen] = useState(false);

  const activeBoard = state.activeSubBoard ?? state.masterBoard;
  const activeWriteMode = state.activeSubBoard
    ? (state.writeModes.activeSub ?? 'proposal')
    : state.writeModes.master;
  const activeUndo = state.activeSubBoard
    ? state.undoAvailable.activeSub
    : state.undoAvailable.master;

  const visibleSubs = state.subBoards.filter(
    (sb) => showArchived || sb.status === 'active',
  );
  const archivedCount = state.subBoards.filter((sb) => sb.status === 'archived').length;

  const hasLearningBoards =
    state.masterBoard.mode === 'learning' ||
    state.subBoards.some((sb) => sb.mode === 'learning');
  const masterFuzzy = state.masterBoard.todos.filter(
    (t) => getClientTodoMastery(t) === 'fuzzy',
  );
  const masterOpenQuestions = (state.masterBoard.questions ?? []).filter((q) => !q.resolved);
  const totalProjectFuzzy =
    masterFuzzy.length +
    state.subBoards
      .filter((s) => s.status === 'active')
      .reduce((sum, s) => sum + s.fuzzyCount, 0);
  const totalProjectQuestions =
    masterOpenQuestions.length +
    state.subBoards
      .filter((s) => s.status === 'active')
      .reduce((sum, s) => sum + s.openQuestionCount, 0);
  const totalAttentionCount = totalProjectFuzzy + totalProjectQuestions;
  const hasQuizCandidates =
    activeBoard.todos.length > 0 ||
    ((activeBoard.questions ?? []).some((q) => !q.resolved));

  const selectBoardAndCloseReview = async (slug: string | null) => {
    setReviewViewOpen(false);
    await props.onSelectBoard(slug);
  };

  return (
    <div className={`bb-shell ${props.desktopFrame ? 'bb-desktop-frame' : ''}`}>
      {props.topBar}
      <div className="bb-shell-wide">
        {/* Left Project & Sub-board Tree */}
        <aside className="bb-sidebar" aria-label="项目与子黑板导航">
          <div className="bb-sidebar-header">
            <span className="bb-inline-row" style={{ gap: 6 }}>
              <LayoutGrid size={14} />
              <span>Blackboards</span>
            </span>
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              title="添加本地项目"
              aria-label="添加项目"
              onClick={() => setAddingProj((v) => !v)}
            >
              <FolderPlus size={14} />
            </button>
          </div>

          {addingProj && (
            <div className="bb-inline-panel" style={{ padding: 8 }}>
              <input
                type="text"
                className="bb-input"
                placeholder="本地项目路径..."
                value={projPath}
                autoFocus
                onChange={(e) => setProjPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && projPath.trim()) {
                    void props.onAddProject(projPath.trim(), undefined, projMode).then(() => {
                      setProjPath('');
                      setAddingProj(false);
                    });
                  }
                  if (e.key === 'Escape') setAddingProj(false);
                }}
              />
              <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
                <select
                  className="bb-select"
                  value={projMode}
                  onChange={(e) => setProjMode(e.target.value as BoardMode)}
                >
                  <option value="task">任务模式</option>
                  <option value="learning">学习模式</option>
                </select>
                <div className="bb-inline-row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="bb-btn bb-btn-ghost"
                    onClick={() => setAddingProj(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="bb-btn bb-btn-primary"
                    disabled={!projPath.trim()}
                    onClick={() => {
                      void props.onAddProject(projPath.trim(), undefined, projMode).then(() => {
                        setProjPath('');
                        setAddingProj(false);
                      });
                    }}
                  >
                    添加
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="bb-sidebar-list">
            {state.projects.map((proj) => {
              const isSelected = proj.projectId === state.activeProject.projectId;
              return (
                <div key={proj.projectId}>
                  <button
                    type="button"
                    className={`bb-tree-project ${isSelected ? 'active' : ''}`}
                    title={proj.rootPath ?? proj.name}
                    onClick={() => {
                      setReviewViewOpen(false);
                      void props.onSwitchProject(proj.projectId);
                    }}
                  >
                    <span className="bb-inline-row bb-truncate" style={{ gap: 6, flex: 1 }}>
                      {proj.masterMode === 'learning' ? (
                        <GraduationCap size={13} style={{ flexShrink: 0 }} />
                      ) : (
                        <Folder size={13} style={{ flexShrink: 0 }} />
                      )}
                      <span className="bb-truncate">{proj.name}</span>
                    </span>
                    <span className="bb-inline-row" style={{ gap: 4, flexShrink: 0 }}>
                      {proj.pendingProposalCount > 0 && (
                        <span
                          className="bb-dot-warn"
                          title={`${proj.pendingProposalCount} 条待审批 AI 提案`}
                        />
                      )}
                      {proj.openTodoCount > 0 && (
                        <span className="bb-count-pill">{proj.openTodoCount}</span>
                      )}
                    </span>
                  </button>

                  {isSelected && (
                    <div style={{ marginTop: 2, marginBottom: 6 }}>
                      {hasLearningBoards && (
                        <button
                          type="button"
                          className={`bb-tree-sub ${reviewViewOpen ? 'active' : ''}`}
                          onClick={() => setReviewViewOpen((v) => !v)}
                        >
                          <span className="bb-inline-row bb-truncate" style={{ gap: 4, flex: 1 }}>
                            <Sparkles size={11} style={{ flexShrink: 0, color: 'var(--bb-warn-text)' }} />
                            <span className="bb-truncate">待强化 / 卡点汇总</span>
                          </span>
                          <span
                            className="bb-count-pill"
                            style={
                              totalAttentionCount > 0
                                ? { color: 'var(--bb-warn-text)', borderColor: 'var(--bb-warn-border)' }
                                : undefined
                            }
                          >
                            {totalAttentionCount}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        className={`bb-tree-sub ${!reviewViewOpen && !state.activeSubBoard ? 'active' : ''}`}
                        onClick={() => void selectBoardAndCloseReview(null)}
                      >
                        <span className="bb-inline-row bb-truncate" style={{ gap: 4 }}>
                          {state.masterBoard.mode === 'learning' && (
                            <GraduationCap size={11} style={{ flexShrink: 0 }} />
                          )}
                          <span className="bb-truncate">
                            {state.masterBoard.mode === 'learning'
                              ? '主黑板 (学习主线)'
                              : '主黑板 (Master)'}
                          </span>
                        </span>
                        <span className="bb-count-pill">
                          {state.masterBoard.todos.filter((t) => !t.done).length +
                            (state.masterBoard.mode === 'learning'
                              ? masterOpenQuestions.length
                              : 0)}
                        </span>
                      </button>

                      {visibleSubs.map((sb) => {
                        const isActiveSub =
                          !reviewViewOpen && state.activeSubBoard?.subBoardSlug === sb.slug;
                        return (
                          <button
                            key={sb.slug}
                            type="button"
                            className={`bb-tree-sub ${isActiveSub ? 'active' : ''}`}
                            onClick={() => void selectBoardAndCloseReview(sb.slug)}
                          >
                            <span className="bb-inline-row bb-truncate" style={{ gap: 4, flex: 1 }}>
                              {sb.pinned && <Pin size={10} style={{ flexShrink: 0 }} />}
                              {sb.mode === 'learning' && (
                                <GraduationCap size={11} style={{ flexShrink: 0 }} />
                              )}
                              <span className="bb-truncate">
                                {sb.status === 'archived' ? `[归档] ` : ''}
                                {sb.title}
                              </span>
                            </span>
                            <span className="bb-inline-row" style={{ gap: 3, flexShrink: 0 }}>
                              {sb.pendingProposalCount > 0 && <span className="bb-dot-warn" />}
                              {sb.mode === 'learning' && sb.fuzzyCount > 0 && (
                                <span
                                  className="bb-count-pill"
                                  style={{
                                    color: 'var(--bb-warn-text)',
                                    borderColor: 'var(--bb-warn-border)',
                                  }}
                                  title={`${sb.fuzzyCount} 项模糊概念`}
                                >
                                  ◐{sb.fuzzyCount}
                                </span>
                              )}
                              <span className="bb-count-pill">
                                {sb.todoDone}/{sb.todoTotal}
                              </span>
                            </span>
                          </button>
                        );
                      })}

                      {addingSub ? (
                        <div className="bb-inline-row" style={{ padding: '4px 6px 4px 20px' }}>
                          <button
                            type="button"
                            className="bb-icon-btn bb-icon-btn-sm"
                            title={
                              subMode === 'learning'
                                ? '新建学习模式子黑板（点击切为任务模式）'
                                : '新建任务模式子黑板（点击切为学习模式）'
                            }
                            onClick={() =>
                              setSubMode((m) => (m === 'learning' ? 'task' : 'learning'))
                            }
                          >
                            {subMode === 'learning' ? (
                              <GraduationCap size={12} />
                            ) : (
                              <CheckSquare size={12} />
                            )}
                          </button>
                          <input
                            type="text"
                            className="bb-input"
                            style={{ padding: '3px 6px' }}
                            placeholder={subMode === 'learning' ? '新学习专题...' : '新子黑板...'}
                            value={subTitle}
                            autoFocus
                            onChange={(e) => setSubTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && subTitle.trim()) {
                                void props
                                  .onCreateSubBoard(subTitle.trim(), subMode)
                                  .then(() => {
                                    setSubTitle('');
                                    setAddingSub(false);
                                    setReviewViewOpen(false);
                                  });
                              }
                              if (e.key === 'Escape') setAddingSub(false);
                            }}
                          />
                          <button
                            type="button"
                            className="bb-icon-btn bb-icon-btn-sm"
                            onClick={() => setAddingSub(false)}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ) : (
                        <div
                          className="bb-inline-row"
                          style={{ padding: '3px 8px 0 22px', justifyContent: 'space-between' }}
                        >
                          <button
                            type="button"
                            className="bb-btn bb-btn-ghost"
                            style={{ padding: '2px 5px', fontSize: 11 }}
                            onClick={() => {
                              setSubMode(activeBoard.mode);
                              setAddingSub(true);
                            }}
                          >
                            <Plus size={11} />
                            新建子黑板
                          </button>
                          {archivedCount > 0 && (
                            <button
                              type="button"
                              className="bb-btn bb-btn-ghost"
                              style={{ padding: '2px 5px', fontSize: 11 }}
                              onClick={() => setShowArchived((v) => !v)}
                            >
                              {showArchived ? '隐藏归档' : `归档 (${archivedCount})`}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right Adaptive Canvas */}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <HeaderBar
            state={state}
            hideProjectSelect
            onSwitchProject={props.onSwitchProject}
            onAddProject={props.onAddProject}
            onSelectBoard={selectBoardAndCloseReview}
            onCreateSubBoard={props.onCreateSubBoard}
            onSetBoardMode={props.onSetBoardMode}
            onToggleFlashcardMask={props.onToggleFlashcardMask}
            onRefresh={props.onRefresh}
            onSwitchStorageMode={props.onSwitchStorageMode}
            onToggleGitExclude={props.onToggleGitExclude}
            onSubBoardAction={props.onSubBoardAction}
            onLoadConversations={props.onLoadConversations}
            onScanProjectDocs={props.onScanProjectDocs}
            onImportDocument={props.onImportDocument}
            onExportWeeklyReport={props.onExportWeeklyReport}
            onCopyEmbedUrl={props.onCopyEmbedUrl}
            searchOpen={props.searchOpen}
            searchQuery={props.searchQuery}
            onToggleSearch={props.onToggleSearch}
            onSearchQueryChange={props.onSearchQueryChange}
            hotkeyState={props.hotkeyState}
            onResetOverlayPosition={props.onResetOverlayPosition}
            onQuitOverlay={props.onQuitOverlay}
          />

          <ProposalBanner
            proposals={state.pendingProposals}
            boardMode={activeBoard.mode}
            autoExpandTrigger={props.autoExpandProposalId}
            onResolve={props.onResolveProposal}
          />

          {reviewViewOpen ? (
            <div className="bb-review-canvas">
              <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
                <span className="bb-section-label">
                  🎯 跨黑板待强化概念与未解疑问 ({totalAttentionCount})
                </span>
                <button
                  type="button"
                  className="bb-btn bb-btn-ghost"
                  onClick={() => setReviewViewOpen(false)}
                >
                  返回黑板编辑
                </button>
              </div>

              {totalAttentionCount === 0 ? (
                <div className="bb-extra-notice">
                  当前项目下暂无「◐ 模糊」概念或未解疑问，所有已记录知识点均处于清晰状态。
                </div>
              ) : (
                <>
                  {(masterFuzzy.length > 0 || masterOpenQuestions.length > 0) && (
                    <div className="bb-review-card">
                      <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
                        <strong>主黑板：{state.masterBoard.title}</strong>
                        <button
                          type="button"
                          className="bb-btn"
                          onClick={() => void selectBoardAndCloseReview(null)}
                        >
                          打开主黑板
                          <ArrowRight size={11} />
                        </button>
                      </div>
                      {masterOpenQuestions.map((q) => (
                        <div key={q.id} className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 12.5 }}>❓ {q.text}</span>
                          {props.onDispatchQuestion && (
                            <button
                              type="button"
                              className="bb-btn"
                              onClick={() => props.onDispatchQuestion?.(state.masterBoard, q)}
                            >
                              <Play size={11} />
                              让 AI 解答
                            </button>
                          )}
                        </div>
                      ))}
                      {masterFuzzy.map((c) => (
                        <div key={c.id} className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 12.5 }}>◐ {c.text}</span>
                          {props.onQuizConcept && (
                            <button
                              type="button"
                              className="bb-btn"
                              onClick={() => props.onQuizConcept?.(state.masterBoard, c)}
                            >
                              <Play size={11} />
                              出题考我
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {state.subBoards
                    .filter(
                      (sb) =>
                        sb.status === 'active' &&
                        (sb.fuzzyCount > 0 || sb.openQuestionCount > 0),
                    )
                    .map((sb) => {
                      const loadedActive =
                        state.activeSubBoard?.subBoardSlug === sb.slug
                          ? state.activeSubBoard
                          : null;
                      return (
                        <div key={sb.slug} className="bb-review-card">
                          <div
                            className="bb-inline-row"
                            style={{ justifyContent: 'space-between' }}
                          >
                            <div className="bb-inline-row" style={{ gap: 6 }}>
                              <strong>{sb.title}</strong>
                              {sb.fuzzyCount > 0 && (
                                <span className="bb-badge bb-badge-warning">
                                  ◐ 模糊 {sb.fuzzyCount}
                                </span>
                              )}
                              {sb.openQuestionCount > 0 && (
                                <span className="bb-badge bb-badge-info">
                                  ❓ 疑问 {sb.openQuestionCount}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="bb-btn bb-btn-primary"
                              onClick={() => void selectBoardAndCloseReview(sb.slug)}
                            >
                              进入复习
                              <ArrowRight size={11} />
                            </button>
                          </div>

                          {loadedActive && (
                            <>
                              {(loadedActive.questions ?? [])
                                .filter((q) => !q.resolved)
                                .map((q) => (
                                  <div
                                    key={q.id}
                                    className="bb-inline-row"
                                    style={{ justifyContent: 'space-between' }}
                                  >
                                    <span style={{ fontSize: 12.5 }}>❓ {q.text}</span>
                                    {props.onDispatchQuestion && (
                                      <button
                                        type="button"
                                        className="bb-btn"
                                        onClick={() =>
                                          props.onDispatchQuestion?.(loadedActive, q)
                                        }
                                      >
                                        <Play size={11} />
                                        解答
                                      </button>
                                    )}
                                  </div>
                                ))}
                              {loadedActive.todos
                                .filter((c) => getClientTodoMastery(c) === 'fuzzy')
                                .map((c) => (
                                  <div
                                    key={c.id}
                                    className="bb-inline-row"
                                    style={{ justifyContent: 'space-between' }}
                                  >
                                    <span style={{ fontSize: 12.5 }}>◐ {c.text}</span>
                                    {props.onQuizConcept && (
                                      <button
                                        type="button"
                                        className="bb-btn"
                                        onClick={() => props.onQuizConcept?.(loadedActive, c)}
                                      >
                                        <Play size={11} />
                                        考我
                                      </button>
                                    )}
                                  </div>
                                ))}
                            </>
                          )}
                        </div>
                      );
                    })}
                </>
              )}
            </div>
          ) : state.activeSubBoard && dualColumn ? (
            <div className="bb-dual-columns">
              <div className="bb-dual-pane">
                <div className="bb-pane-subheader">
                  <span className="bb-truncate">主黑板：{state.masterBoard.title}</span>
                  <span className="bb-status-pill">
                    {state.masterBoard.mode === 'learning' ? '🎓 学习主线' : 'Master'}
                  </span>
                </div>
                <BoardEditor
                  board={state.masterBoard}
                  uiPrefs={state.uiPrefs}
                  canSendMessage={props.canSendMessage}
                  filterQuery={props.searchQuery}
                  onSaveBoard={props.onSaveBoard}
                  onUpdateUiPrefs={props.onUpdateUiPrefs}
                  onDispatchTodo={props.onDispatchTodo}
                  onVerifyUnderstanding={props.onVerifyUnderstanding}
                  onDispatchQuestion={props.onDispatchQuestion}
                  onQuizConcept={props.onQuizConcept}
                  onBatchAddNotice={props.onBatchAddNotice}
                />
              </div>

              <div className="bb-dual-pane">
                <div className="bb-pane-subheader">
                  <span className="bb-truncate">子黑板：{state.activeSubBoard.title}</span>
                  <span className="bb-status-pill">
                    {state.activeSubBoard.mode === 'learning' ? '🎓 ' : ''}
                    {state.activeSubBoard.subBoardSlug}
                  </span>
                </div>
                <BoardEditor
                  board={state.activeSubBoard}
                  uiPrefs={state.uiPrefs}
                  canSendMessage={props.canSendMessage}
                  filterQuery={props.searchQuery}
                  onSaveBoard={props.onSaveBoard}
                  onUpdateUiPrefs={props.onUpdateUiPrefs}
                  onDispatchTodo={props.onDispatchTodo}
                  onVerifyUnderstanding={props.onVerifyUnderstanding}
                  onDispatchQuestion={props.onDispatchQuestion}
                  onQuizConcept={props.onQuizConcept}
                  onPromoteTodo={props.onPromoteTodo}
                  onBatchAddNotice={props.onBatchAddNotice}
                />
              </div>
            </div>
          ) : (
            <>
              {state.activeSubBoard && (
                <MasterGoalBanner
                  masterGoal={state.masterBoard.goal}
                  isLearning={
                    state.masterBoard.mode === 'learning' ||
                    state.activeSubBoard.mode === 'learning'
                  }
                  fuzzyCount={totalProjectFuzzy}
                  expanded={state.uiPrefs.masterGoalExpanded}
                  onToggle={() =>
                    void props.onUpdateUiPrefs({
                      masterGoalExpanded: !state.uiPrefs.masterGoalExpanded,
                    })
                  }
                  onJumpToMaster={() => void selectBoardAndCloseReview(null)}
                />
              )}
              <BoardEditor
                board={activeBoard}
                uiPrefs={state.uiPrefs}
                canSendMessage={props.canSendMessage}
                filterQuery={props.searchQuery}
                onSaveBoard={props.onSaveBoard}
                onUpdateUiPrefs={props.onUpdateUiPrefs}
                onDispatchTodo={props.onDispatchTodo}
                onVerifyUnderstanding={props.onVerifyUnderstanding}
                onDispatchQuestion={props.onDispatchQuestion}
                onQuizConcept={props.onQuizConcept}
                onPromoteTodo={state.activeSubBoard ? props.onPromoteTodo : undefined}
                onBatchAddNotice={props.onBatchAddNotice}
              />
            </>
          )}

          <FooterBar
            boardMode={activeBoard.mode}
            canUpdateModelContext={props.canUpdateModelContext}
            contextAttached={props.contextAttached}
            writeMode={activeWriteMode}
            undoSnapshot={activeUndo}
            hasQuizCandidates={hasQuizCandidates}
            onToggleAttachContext={props.onToggleAttachContext}
            onRandomQuiz={props.onRandomQuiz}
            onOpenSourceFile={props.onOpenSourceFile}
            onToggleWriteMode={props.onToggleWriteMode}
            onUndoDirectWrite={props.onUndoDirectWrite}
          />
        </div>
      </div>
    </div>
  );
}
