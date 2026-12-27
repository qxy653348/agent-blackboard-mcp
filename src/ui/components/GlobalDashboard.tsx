import { useState } from 'react';
import { Folder, FolderPlus, LayoutGrid, Pin, Plus, X } from 'lucide-react';
import type {
  AntigravityConversationSummary,
  BlackboardStatePayload,
  BoardDocument,
  DiscoveredDocFile,
  NoteItem,
  SelectedProposalOp,
  TodoItem,
  UiPreferences,
} from '../../shared/types.js';
import type { SaveBoardFnResult } from '../hooks/useDebouncedSave.js';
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
  onAddProject: (rootPath: string, name?: string) => Promise<void>;
  onSelectBoard: (slug: string | null) => Promise<void>;
  onCreateSubBoard: (title: string) => Promise<void>;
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
  onBatchAddNotice?: (count: number, kind?: 'todo' | 'note') => void;
  onSaveBoard: (payload: {
    projectId: string;
    scope: 'project' | 'sub';
    subBoardSlug?: string;
    title: string;
    goal: string;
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
  onOpenSourceFile: () => void;
  onToggleWriteMode: () => void;
  onUndoDirectWrite: () => void;
  onDispatchTodo: (board: BoardDocument, todo: TodoItem) => void;
  onPromoteTodo: (todoId: string) => void;
}

export function GlobalDashboard(props: GlobalDashboardProps) {
  const { state, dualColumn } = props;
  const [addingProj, setAddingProj] = useState(false);
  const [projPath, setProjPath] = useState('');
  const [addingSub, setAddingSub] = useState(false);
  const [subTitle, setSubTitle] = useState('');
  const [showArchived, setShowArchived] = useState(false);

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
                    void props.onAddProject(projPath.trim()).then(() => {
                      setProjPath('');
                      setAddingProj(false);
                    });
                  }
                  if (e.key === 'Escape') setAddingProj(false);
                }}
              />
              <div className="bb-inline-row" style={{ justifyContent: 'flex-end' }}>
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
                    void props.onAddProject(projPath.trim()).then(() => {
                      setProjPath('');
                      setAddingProj(false);
                    });
                  }}
                >
                  添加
                </button>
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
                    onClick={() => void props.onSwitchProject(proj.projectId)}
                  >
                    <span className="bb-inline-row bb-truncate" style={{ gap: 6, flex: 1 }}>
                      <Folder size={13} style={{ flexShrink: 0 }} />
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
                      <button
                        type="button"
                        className={`bb-tree-sub ${!state.activeSubBoard ? 'active' : ''}`}
                        onClick={() => void props.onSelectBoard(null)}
                      >
                        <span className="bb-truncate">主黑板 (Master)</span>
                        <span className="bb-count-pill">
                          {state.masterBoard.todos.filter((t) => !t.done).length}
                        </span>
                      </button>

                      {visibleSubs.map((sb) => {
                        const isActiveSub = state.activeSubBoard?.subBoardSlug === sb.slug;
                        return (
                          <button
                            key={sb.slug}
                            type="button"
                            className={`bb-tree-sub ${isActiveSub ? 'active' : ''}`}
                            onClick={() => void props.onSelectBoard(sb.slug)}
                          >
                            <span className="bb-inline-row bb-truncate" style={{ gap: 4, flex: 1 }}>
                              {sb.pinned && <Pin size={10} style={{ flexShrink: 0 }} />}
                              <span className="bb-truncate">
                                {sb.status === 'archived' ? `[归档] ` : ''}
                                {sb.title}
                              </span>
                            </span>
                            <span className="bb-inline-row" style={{ gap: 3, flexShrink: 0 }}>
                              {sb.pendingProposalCount > 0 && <span className="bb-dot-warn" />}
                              <span className="bb-count-pill">
                                {sb.todoDone}/{sb.todoTotal}
                              </span>
                            </span>
                          </button>
                        );
                      })}

                      {addingSub ? (
                        <div className="bb-inline-row" style={{ padding: '4px 6px 4px 20px' }}>
                          <input
                            type="text"
                            className="bb-input"
                            style={{ padding: '3px 6px' }}
                            placeholder="新子黑板..."
                            value={subTitle}
                            autoFocus
                            onChange={(e) => setSubTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && subTitle.trim()) {
                                void props.onCreateSubBoard(subTitle.trim()).then(() => {
                                  setSubTitle('');
                                  setAddingSub(false);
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
                            onClick={() => setAddingSub(true)}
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
            onSelectBoard={props.onSelectBoard}
            onCreateSubBoard={props.onCreateSubBoard}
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
            autoExpandTrigger={props.autoExpandProposalId}
            onResolve={props.onResolveProposal}
          />

          {state.activeSubBoard && dualColumn ? (
            <div className="bb-dual-columns">
              <div className="bb-dual-pane">
                <div className="bb-pane-subheader">
                  <span className="bb-truncate">主黑板：{state.masterBoard.title}</span>
                  <span className="bb-status-pill">Master</span>
                </div>
                <BoardEditor
                  board={state.masterBoard}
                  uiPrefs={state.uiPrefs}
                  canSendMessage={props.canSendMessage}
                  filterQuery={props.searchQuery}
                  onSaveBoard={props.onSaveBoard}
                  onUpdateUiPrefs={props.onUpdateUiPrefs}
                  onDispatchTodo={props.onDispatchTodo}
                  onBatchAddNotice={props.onBatchAddNotice}
                />
              </div>

              <div className="bb-dual-pane">
                <div className="bb-pane-subheader">
                  <span className="bb-truncate">子黑板：{state.activeSubBoard.title}</span>
                  <span className="bb-status-pill">{state.activeSubBoard.subBoardSlug}</span>
                </div>
                <BoardEditor
                  board={state.activeSubBoard}
                  uiPrefs={state.uiPrefs}
                  canSendMessage={props.canSendMessage}
                  filterQuery={props.searchQuery}
                  onSaveBoard={props.onSaveBoard}
                  onUpdateUiPrefs={props.onUpdateUiPrefs}
                  onDispatchTodo={props.onDispatchTodo}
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
                  expanded={state.uiPrefs.masterGoalExpanded}
                  onToggle={() =>
                    void props.onUpdateUiPrefs({
                      masterGoalExpanded: !state.uiPrefs.masterGoalExpanded,
                    })
                  }
                  onJumpToMaster={() => void props.onSelectBoard(null)}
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
                onPromoteTodo={state.activeSubBoard ? props.onPromoteTodo : undefined}
                onBatchAddNotice={props.onBatchAddNotice}
              />
            </>
          )}

          <FooterBar
            canUpdateModelContext={props.canUpdateModelContext}
            contextAttached={props.contextAttached}
            writeMode={activeWriteMode}
            undoSnapshot={activeUndo}
            onToggleAttachContext={props.onToggleAttachContext}
            onOpenSourceFile={props.onOpenSourceFile}
            onToggleWriteMode={props.onToggleWriteMode}
            onUndoDirectWrite={props.onUndoDirectWrite}
          />
        </div>
      </div>
    </div>
  );
}
