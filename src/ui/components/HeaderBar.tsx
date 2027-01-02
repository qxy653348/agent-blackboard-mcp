import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckSquare,
  ClipboardList,
  Code2,
  Eye,
  EyeOff,
  FileDown,
  FileText,
  FolderPlus,
  GitBranch,
  GraduationCap,
  Keyboard,
  Link2,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { GLOBAL_PROJECT_ID } from '../../shared/constants.js';
import type {
  AntigravityConversationSummary,
  BlackboardStatePayload,
  BoardMode,
  DiscoveredDocFile,
  DocCategory,
} from '../../shared/types.js';
import { recordHotkeyFromKeyEvent } from '../utils/hotkey-helpers.js';

export interface ImportDocumentRequest {
  filePath?: string;
  rawContent?: string;
  sourceLabel?: string;
  includeGoal: boolean;
  includeQuestions?: boolean;
  includeTodos: boolean;
  includeNotes: boolean;
  includeCompletedTodos: boolean;
}

const DOC_CATEGORY_LABELS: Record<DocCategory, string> = {
  todo: '待办',
  plan: '计划',
  prd: '需求',
  spec: '规范',
  readme: '说明',
  doc: '文档',
};

const HOTKEY_PRESETS = [
  { value: 'Ctrl+Alt+Shift+B', label: 'Ctrl+Alt+Shift+B（推荐·无冲突）' },
  { value: 'Ctrl+Alt+K', label: 'Ctrl+Alt+K' },
  { value: 'Alt+Shift+B', label: 'Alt+Shift+B' },
  { value: 'Ctrl+Alt+O', label: 'Ctrl+Alt+O' },
  { value: '', label: '关闭全局快捷键' },
] as const;

export interface HeaderBarProps {
  state: BlackboardStatePayload;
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
  hotkeyState?: {
    hotkey: string;
    enabled: boolean;
    registered: boolean;
    onChange: (hotkey: string) => void;
    onRecordingChange?: (recording: boolean) => void;
  };
  onResetOverlayPosition?: () => void;
  onQuitOverlay?: () => void;
  hideProjectSelect?: boolean;
}

export function HeaderBar({
  state,
  onSwitchProject,
  onAddProject,
  onSelectBoard,
  onCreateSubBoard,
  onSetBoardMode,
  onToggleFlashcardMask,
  onRefresh,
  onSwitchStorageMode,
  onToggleGitExclude,
  onSubBoardAction,
  onLoadConversations,
  onScanProjectDocs,
  onImportDocument,
  onExportWeeklyReport,
  onCopyEmbedUrl,
  searchOpen = false,
  searchQuery = '',
  onToggleSearch,
  onSearchQueryChange,
  hotkeyState,
  onResetOverlayPosition,
  onQuitOverlay,
  hideProjectSelect = false,
}: HeaderBarProps) {
  const [panel, setPanel] = useState<'none' | 'create-sub' | 'import' | 'settings'>('none');
  const [newSubTitle, setNewSubTitle] = useState('');
  const [newSubMode, setNewSubMode] = useState<BoardMode>(state.masterBoard.mode ?? 'task');
  const [newProjPath, setNewProjPath] = useState('');
  const [newProjMode, setNewProjMode] = useState<BoardMode>('task');
  const [renameDraft, setRenameDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversations, setConversations] = useState<AntigravityConversationSummary[] | null>(null);

  // Import panel state
  const [importMode, setImportMode] = useState<'file' | 'paste'>('file');
  const [discoveredDocs, setDiscoveredDocs] = useState<DiscoveredDocFile[]>([]);
  const [scanningDocs, setScanningDocs] = useState(false);
  const [importFilePath, setImportFilePath] = useState('');
  const [importPasteText, setImportPasteText] = useState('');
  const [incGoal, setIncGoal] = useState(true);
  const [incQuestions, setIncQuestions] = useState(true);
  const [incTodos, setIncTodos] = useState(true);
  const [incNotes, setIncNotes] = useState(true);
  const [incDone, setIncDone] = useState(false);

  // Interactive global hotkey recorder state
  const [recordingHotkey, setRecordingHotkey] = useState(false);
  const [recordPreview, setRecordPreview] = useState('');
  const [recordError, setRecordError] = useState<string | null>(null);
  const recordBtnRef = useRef<HTMLButtonElement | null>(null);
  const recordingActiveRef = useRef(false);

  const stopRecordingHotkey = useCallback(
    (notifyNative = true) => {
      if (recordingActiveRef.current && notifyNative) {
        hotkeyState?.onRecordingChange?.(false);
      }
      recordingActiveRef.current = false;
      setRecordingHotkey(false);
      setRecordPreview('');
      setRecordError(null);
    },
    [hotkeyState],
  );

  const startRecordingHotkey = useCallback(() => {
    recordingActiveRef.current = true;
    setRecordingHotkey(true);
    setRecordPreview('请按下组合键…');
    setRecordError(null);
    hotkeyState?.onRecordingChange?.(true);
    requestAnimationFrame(() => {
      recordBtnRef.current?.focus();
    });
  }, [hotkeyState]);

  useEffect(() => {
    if (panel !== 'settings' && recordingActiveRef.current) {
      stopRecordingHotkey(true);
    }
  }, [panel, stopRecordingHotkey]);

  useEffect(() => {
    return () => {
      if (recordingActiveRef.current) {
        hotkeyState?.onRecordingChange?.(false);
        recordingActiveRef.current = false;
      }
    };
  }, [hotkeyState]);

  const activeBoard = state.activeSubBoard ?? state.masterBoard;
  const isActiveLearning = activeBoard.mode === 'learning';
  const maskEnabled = Boolean(state.uiPrefs.flashcardMaskMode);

  const activeSubSlug = state.activeSubBoard?.subBoardSlug ?? null;
  const activeSubSummary = activeSubSlug
    ? state.subBoards.find((sb) => sb.slug === activeSubSlug) ?? null
    : null;
  const activeSubs = state.subBoards.filter((s) => s.status === 'active');
  const archivedSubs = state.subBoards.filter((s) => s.status === 'archived');
  const isGlobal = state.activeProject.projectId === GLOBAL_PROJECT_ID;

  const handleCreateSub = async () => {
    const clean = newSubTitle.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      await onCreateSubBoard(clean, newSubMode);
      setNewSubTitle('');
      setPanel('none');
    } finally {
      setBusy(false);
    }
  };

  const handleAddProject = async () => {
    const clean = newProjPath.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      await onAddProject(clean, undefined, newProjMode);
      setNewProjPath('');
      setPanel('none');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadConversations = async () => {
    if (!onLoadConversations || busy) return;
    setBusy(true);
    try {
      const list = await onLoadConversations();
      setConversations(list);
    } finally {
      setBusy(false);
    }
  };

  const openImportPanel = async () => {
    if (panel === 'import') {
      setPanel('none');
      return;
    }
    setPanel('import');
    if (isGlobal || !state.activeProject.rootPath) {
      setImportMode('paste');
      setDiscoveredDocs([]);
      return;
    }
    setImportMode('file');
    if (onScanProjectDocs) {
      setScanningDocs(true);
      try {
        const files = await onScanProjectDocs();
        setDiscoveredDocs(files);
        if (files.length > 0 && !importFilePath) {
          setImportFilePath(files[0]!.relativePath);
        }
      } finally {
        setScanningDocs(false);
      }
    }
  };

  const handleRunImport = async () => {
    if (!onImportDocument || busy) return;
    if (importMode === 'file' && !importFilePath.trim()) return;
    if (importMode === 'paste' && !importPasteText.trim()) return;

    setBusy(true);
    try {
      const queued = await onImportDocument({
        filePath: importMode === 'file' ? importFilePath.trim() : undefined,
        rawContent: importMode === 'paste' ? importPasteText : undefined,
        includeGoal: incGoal,
        includeQuestions: isActiveLearning ? incQuestions : false,
        includeTodos: incTodos,
        includeNotes: incNotes,
        includeCompletedTodos: incDone,
      });
      if (queued) {
        setImportPasteText('');
        setPanel('none');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <header className="bb-header">
        {!hideProjectSelect && (
          <select
            className="bb-select bb-select-project"
            aria-label="选择项目"
            title={state.activeProject.rootPath ?? state.activeProject.name}
            value={state.activeProject.projectId}
            onChange={(e) => void onSwitchProject(e.target.value)}
          >
            {state.projects.map((p) => (
              <option key={p.projectId} value={p.projectId}>
                {p.pendingProposalCount > 0 ? `● ` : ''}
                {p.masterMode === 'learning' ? '🎓 ' : ''}
                {p.name}
                {p.openTodoCount > 0 ? ` (${p.openTodoCount})` : ''}
              </option>
            ))}
          </select>
        )}

        <select
          className="bb-select bb-select-board"
          aria-label="选择黑板"
          value={activeSubSlug ?? '__master__'}
          onChange={(e) => {
            const val = e.target.value;
            void onSelectBoard(val === '__master__' ? null : val);
          }}
        >
          <option value="__master__">
            {state.masterBoard.mode === 'learning' ? '🎓 主黑板 (学习主线)' : '主黑板 (Master)'}
          </option>
          {activeSubs.length > 0 && (
            <optgroup label="进行中子黑板">
              {activeSubs.map((sb) => (
                <option key={sb.slug} value={sb.slug}>
                  {sb.pinned ? '★ ' : ''}
                  {sb.mode === 'learning' ? '🎓 ' : ''}
                  {sb.title} (
                  {sb.mode === 'learning' && sb.fuzzyCount > 0
                    ? `${sb.todoDone}/${sb.todoTotal} · ◐${sb.fuzzyCount}`
                    : `${sb.todoDone}/${sb.todoTotal}`}
                  )
                </option>
              ))}
            </optgroup>
          )}
          {archivedSubs.length > 0 && (
            <optgroup label="已归档">
              {archivedSubs.map((sb) => (
                <option key={sb.slug} value={sb.slug}>
                  [归档] {sb.mode === 'learning' ? '🎓 ' : ''}
                  {sb.title}
                </option>
              ))}
            </optgroup>
          )}
        </select>

        {onSetBoardMode && (
          <button
            type="button"
            className={`bb-icon-btn ${isActiveLearning ? 'active' : ''}`}
            title={
              isActiveLearning
                ? '当前为「学习模式」（点击切换为任务模式，内容无损保留）'
                : '当前为「任务模式」（点击切换为学习模式：费曼理解 + 疑问卡点 + 三态掌握清单）'
            }
            aria-label="切换任务或学习模式"
            onClick={() =>
              void onSetBoardMode(
                activeSubSlug ? 'sub' : 'project',
                isActiveLearning ? 'task' : 'learning',
                activeSubSlug ?? undefined,
              )
            }
          >
            {isActiveLearning ? <GraduationCap size={15} /> : <CheckSquare size={14} />}
          </button>
        )}

        {isActiveLearning && onToggleFlashcardMask && (
          <button
            type="button"
            className={`bb-icon-btn ${maskEnabled ? 'active' : ''}`}
            title={
              maskEnabled
                ? '遮盖自测已开启：所有折叠答案默认隐藏，点击单条回忆揭晓'
                : '开启「遮盖自测」：隐藏掌握清单的折叠答案进行主动回忆'
            }
            aria-label="遮盖自测开关"
            onClick={onToggleFlashcardMask}
          >
            {maskEnabled ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        )}

        <button
          type="button"
          className={`bb-icon-btn ${panel === 'create-sub' ? 'active' : ''}`}
          title="新建子黑板（可选任务或学习模式）"
          aria-label="新建子黑板"
          onClick={() => {
            const next = panel === 'create-sub' ? 'none' : 'create-sub';
            if (next === 'create-sub') {
              setNewSubMode(activeBoard.mode);
            }
            setPanel(next);
          }}
        >
          <Plus size={15} />
        </button>

        {onImportDocument && (
          <button
            type="button"
            className={`bb-icon-btn ${panel === 'import' ? 'active' : ''}`}
            title="从项目文档或文本智能识别导入（进入提案确认）"
            aria-label="自动导入文档"
            onClick={() => void openImportPanel()}
          >
            <FileDown size={14} />
          </button>
        )}

        {onToggleSearch && (
          <button
            type="button"
            className={`bb-icon-btn ${searchOpen || searchQuery.trim() ? 'active' : ''}`}
            title="搜索当前待办、约束或快速跳转子黑板 (Ctrl/Cmd+F)"
            aria-label="搜索"
            onClick={onToggleSearch}
          >
            <Search size={14} />
          </button>
        )}

        <button
          type="button"
          className="bb-icon-btn"
          title="从磁盘重新加载"
          aria-label="刷新"
          onClick={() => void onRefresh()}
        >
          <RefreshCw size={14} />
        </button>

        <button
          type="button"
          className={`bb-icon-btn ${panel === 'settings' ? 'active' : ''}`}
          title="项目与黑板设置"
          aria-label="设置"
          onClick={() => {
            const next = panel === 'settings' ? 'none' : 'settings';
            setPanel(next);
            if (next === 'settings' && state.activeSubBoard) {
              setRenameDraft(state.activeSubBoard.title);
            }
          }}
        >
          <Settings size={14} />
        </button>
      </header>

      {searchOpen && onSearchQueryChange && (
        <div className="bb-search-bar">
          <div className="bb-inline-row">
            <Search size={13} style={{ flexShrink: 0, color: 'var(--bb-text-faint)' }} />
            <input
              type="text"
              className="bb-input"
              placeholder="筛选待办/约束，或搜子黑板名称（含已归档）..."
              value={searchQuery}
              autoFocus
              onChange={(e) => onSearchQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  onSearchQueryChange('');
                  onToggleSearch?.();
                }
              }}
            />
            {searchQuery && (
              <button
                type="button"
                className="bb-icon-btn bb-icon-btn-sm"
                title="清空搜索"
                aria-label="清空搜索"
                onClick={() => onSearchQueryChange('')}
              >
                <X size={12} />
              </button>
            )}
          </div>
          {searchQuery.trim().length > 0 && (() => {
            const q = searchQuery.trim().toLowerCase();
            const matchedSubs = state.subBoards.filter(
              (sb) =>
                sb.title.toLowerCase().includes(q) || sb.slug.toLowerCase().includes(q),
            );
            if (matchedSubs.length === 0) return null;
            return (
              <div className="bb-doc-chips">
                {matchedSubs.slice(0, 8).map((sb) => (
                  <button
                    key={sb.slug}
                    type="button"
                    className={`bb-doc-chip ${activeSubSlug === sb.slug ? 'active' : ''}`}
                    onClick={() => void onSelectBoard(sb.slug)}
                  >
                    <span className="bb-truncate">
                      {sb.status === 'archived' ? `[归档] ` : ''}
                      {sb.title}
                    </span>
                    <span className="bb-doc-tag">
                      {sb.todoDone}/{sb.todoTotal}
                    </span>
                  </button>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {panel === 'create-sub' && (
        <div className="bb-inline-panel">
          <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
            <div className="bb-mode-seg" role="group" aria-label="选择新子黑板模式">
              <button
                type="button"
                className={`bb-mode-seg-btn ${newSubMode === 'task' ? 'active' : ''}`}
                onClick={() => setNewSubMode('task')}
              >
                <CheckSquare size={12} />
                <span>任务模式</span>
              </button>
              <button
                type="button"
                className={`bb-mode-seg-btn ${newSubMode === 'learning' ? 'active' : ''}`}
                onClick={() => setNewSubMode('learning')}
              >
                <GraduationCap size={12} />
                <span>学习模式</span>
              </button>
            </div>
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              aria-label="关闭"
              onClick={() => setPanel('none')}
            >
              <X size={13} />
            </button>
          </div>
          <div className="bb-inline-row">
            <input
              type="text"
              className="bb-input"
              placeholder={
                newSubMode === 'learning'
                  ? '学习专题/章节名称（如：Pin 与 Unpin、Attention 机制）'
                  : '子黑板名称（如：重构鉴权、暗色样式）'
              }
              value={newSubTitle}
              autoFocus
              onChange={(e) => setNewSubTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreateSub();
                if (e.key === 'Escape') setPanel('none');
              }}
            />
            <button
              type="button"
              className="bb-btn bb-btn-primary"
              disabled={busy || !newSubTitle.trim()}
              onClick={() => void handleCreateSub()}
            >
              创建
            </button>
          </div>
        </div>
      )}

      {panel === 'import' && (
        <div className="bb-inline-panel">
          <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
            <span className="bb-section-label">智能导入文档 → 待确认提案</span>
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              aria-label="关闭导入"
              onClick={() => setPanel('none')}
            >
              <X size={13} />
            </button>
          </div>

          <div className="bb-inline-row">
            {!isGlobal && state.activeProject.rootPath && (
              <button
                type="button"
                className={`bb-btn ${importMode === 'file' ? 'bb-btn-primary' : ''}`}
                onClick={() => setImportMode('file')}
              >
                项目文档
              </button>
            )}
            <button
              type="button"
              className={`bb-btn ${importMode === 'paste' ? 'bb-btn-primary' : ''}`}
              onClick={() => setImportMode('paste')}
            >
              粘贴需求/待办文本
            </button>
          </div>

          {importMode === 'file' ? (
            <>
              {scanningDocs ? (
                <span className="bb-status-pill">正在扫描项目文档...</span>
              ) : discoveredDocs.length > 0 ? (
                <div className="bb-doc-chips">
                  {discoveredDocs.slice(0, 12).map((doc) => (
                    <button
                      key={doc.relativePath}
                      type="button"
                      className={`bb-doc-chip ${importFilePath === doc.relativePath ? 'active' : ''}`}
                      title={doc.relativePath}
                      onClick={() => setImportFilePath(doc.relativePath)}
                    >
                      <FileText size={11} style={{ flexShrink: 0 }} />
                      <span className="bb-truncate">{doc.relativePath}</span>
                      <span className="bb-doc-tag">{DOC_CATEGORY_LABELS[doc.category]}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <span className="bb-status-pill">未自动发现文档，可手动填写项目内路径</span>
              )}

              <input
                type="text"
                className="bb-input"
                placeholder="项目内相对路径（如 docs/PRD.md 或 TODO.md）"
                value={importFilePath}
                onChange={(e) => setImportFilePath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleRunImport();
                }}
              />
            </>
          ) : (
            <textarea
              className="bb-goal-input"
              rows={4}
              style={{ minHeight: 72, maxHeight: 160, overflowY: 'auto' }}
              placeholder={
                isActiveLearning
                  ? '粘贴课程大纲、读书笔记、概念卡片（支持“问题 :: 答案”格式）或待解疑问，解析后由你勾选确认...'
                  : '粘贴需求文档、会议纪要或待办清单（支持 Markdown 标题/复选框/表格/纯文本），解析后由你逐条勾选确认...'
              }
              value={importPasteText}
              onChange={(e) => setImportPasteText(e.target.value)}
            />
          )}

          <div className="bb-inline-row" style={{ fontSize: 11.5, gap: 10 }}>
            <label className="bb-check-label">
              <input
                type="checkbox"
                checked={incGoal}
                onChange={(e) => setIncGoal(e.target.checked)}
              />
              {isActiveLearning ? '核心理解' : '目标'}
            </label>
            {isActiveLearning && (
              <label className="bb-check-label">
                <input
                  type="checkbox"
                  checked={incQuestions}
                  onChange={(e) => setIncQuestions(e.target.checked)}
                />
                疑问
              </label>
            )}
            <label className="bb-check-label">
              <input
                type="checkbox"
                checked={incTodos}
                onChange={(e) => setIncTodos(e.target.checked)}
              />
              {isActiveLearning ? '知识点' : '待办'}
            </label>
            <label className="bb-check-label">
              <input
                type="checkbox"
                checked={incNotes}
                onChange={(e) => setIncNotes(e.target.checked)}
              />
              {isActiveLearning ? '易错/出处' : '约束/备忘'}
            </label>
            <label className="bb-check-label">
              <input
                type="checkbox"
                checked={incDone}
                onChange={(e) => setIncDone(e.target.checked)}
              />
              {isActiveLearning ? '含已掌握' : '含已完成'}
            </label>
          </div>

          <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
            <span className="bb-status-pill">
              导入到：{state.activeSubBoard ? `子黑板「${state.activeSubBoard.title}」` : '项目主黑板'}（先审后写）
            </span>
            <button
              type="button"
              className="bb-btn bb-btn-primary"
              disabled={
                busy ||
                (!incGoal &&
                  !(isActiveLearning && incQuestions) &&
                  !incTodos &&
                  !incNotes) ||
                (importMode === 'file' ? !importFilePath.trim() : !importPasteText.trim())
              }
              onClick={() => void handleRunImport()}
            >
              {busy ? '解析中...' : '解析并生成待确认提案'}
            </button>
          </div>
        </div>
      )}

      {panel === 'settings' && (
        <div className="bb-inline-panel">
          <div className="bb-inline-row" style={{ justifyContent: 'space-between' }}>
            <span className="bb-section-label">项目设置</span>
            <button
              type="button"
              className="bb-icon-btn bb-icon-btn-sm"
              aria-label="关闭设置"
              onClick={() => setPanel('none')}
            >
              <X size={13} />
            </button>
          </div>

          <div className="bb-inline-row">
            <input
              type="text"
              className="bb-input"
              placeholder="添加本地项目/学习库绝对路径..."
              value={newProjPath}
              onChange={(e) => setNewProjPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddProject();
              }}
            />
            <select
              className="bb-select"
              style={{ flex: '0 0 auto' }}
              aria-label="新项目默认模式"
              value={newProjMode}
              onChange={(e) => setNewProjMode(e.target.value as BoardMode)}
            >
              <option value="task">任务模式</option>
              <option value="learning">学习模式</option>
            </select>
            <button
              type="button"
              className="bb-btn"
              disabled={busy || !newProjPath.trim()}
              onClick={() => void handleAddProject()}
            >
              <FolderPlus size={13} />
              添加
            </button>
          </div>

          {onSetBoardMode && (
            <div className="bb-inline-row">
              <span className="bb-status-pill">
                {activeSubSummary ? '当前子黑板板型：' : '主黑板默认板型：'}
              </span>
              <button
                type="button"
                className={`bb-btn ${!isActiveLearning ? 'bb-btn-primary' : ''}`}
                onClick={() =>
                  void onSetBoardMode(
                    activeSubSummary ? 'sub' : 'project',
                    'task',
                    activeSubSummary?.slug,
                  )
                }
              >
                <CheckSquare size={12} />
                任务模式 (Goal/TODO)
              </button>
              <button
                type="button"
                className={`bb-btn ${isActiveLearning ? 'bb-btn-primary' : ''}`}
                onClick={() =>
                  void onSetBoardMode(
                    activeSubSummary ? 'sub' : 'project',
                    'learning',
                    activeSubSummary?.slug,
                  )
                }
              >
                <GraduationCap size={12} />
                学习模式 (费曼/掌握度)
              </button>
            </div>
          )}

          {!isGlobal && (
            <div className="bb-inline-row">
              <button
                type="button"
                className={`bb-btn ${state.activeProject.storageMode === 'hybrid' ? 'bb-btn-primary' : ''}`}
                onClick={() => void onSwitchStorageMode('hybrid')}
              >
                混合存储 (.blackboard/)
              </button>
              <button
                type="button"
                className={`bb-btn ${state.activeProject.storageMode === 'global-only' ? 'bb-btn-primary' : ''}`}
                onClick={() => void onSwitchStorageMode('global-only')}
              >
                仅全局目录 (零侵入)
              </button>
            </div>
          )}

          {!isGlobal && state.gitRepo && state.activeProject.storageMode === 'hybrid' && (
            <div className="bb-inline-row">
              <button
                type="button"
                className={`bb-btn ${state.activeProject.gitExcluded ? 'bb-btn-primary' : ''}`}
                onClick={() => void onToggleGitExclude(!state.activeProject.gitExcluded)}
              >
                <GitBranch size={13} />
                {state.activeProject.gitExcluded
                  ? '已在本机 .git/info/exclude 忽略'
                  : '在 .git/info/exclude 忽略 .blackboard/'}
              </button>
            </div>
          )}

          {activeSubSummary && (
            <>
              <div className="bb-section-label" style={{ marginTop: 4 }}>
                当前子黑板：{activeSubSummary.slug}
              </div>
              <div className="bb-inline-row">
                <input
                  type="text"
                  className="bb-input"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && renameDraft.trim()) {
                      void onSubBoardAction('rename', { title: renameDraft.trim() });
                    }
                  }}
                />
                <button
                  type="button"
                  className="bb-btn"
                  disabled={!renameDraft.trim()}
                  onClick={() => void onSubBoardAction('rename', { title: renameDraft.trim() })}
                >
                  重命名
                </button>
              </div>
              <div className="bb-inline-row">
                <button
                  type="button"
                  className={`bb-btn ${activeSubSummary.pinned ? 'bb-btn-primary' : ''}`}
                  onClick={() =>
                    void onSubBoardAction(activeSubSummary.pinned ? 'unpin' : 'pin')
                  }
                >
                  <Pin size={12} />
                  {activeSubSummary.pinned ? '取消置顶' : '置顶'}
                </button>
                <button
                  type="button"
                  className="bb-btn"
                  onClick={() =>
                    void onSubBoardAction(
                      activeSubSummary.status === 'archived' ? 'restore' : 'archive',
                    )
                  }
                >
                  <Archive size={12} />
                  {activeSubSummary.status === 'archived' ? '恢复' : '归档'}
                </button>
                <button
                  type="button"
                  className="bb-btn bb-btn-danger"
                  onClick={() => {
                    void onSubBoardAction('delete');
                    setPanel('none');
                  }}
                >
                  <Trash2 size={12} />
                  删除
                </button>
              </div>

              {state.antigravityConversationsAvailable && onLoadConversations && (
                <div className="bb-inline-row">
                  <button
                    type="button"
                    className="bb-btn"
                    onClick={() => void handleLoadConversations()}
                  >
                    <Link2 size={12} />
                    关联 Antigravity 对话
                  </button>
                  {conversations && conversations.length > 0 && (
                    <select
                      className="bb-select"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          void onSubBoardAction('link_conversation', {
                            conversationId: e.target.value,
                          });
                        }
                      }}
                    >
                      <option value="">选择要绑定的对话...</option>
                      {conversations.map((c) => (
                        <option key={c.conversationId} value={c.conversationId}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </>
          )}

          {(onExportWeeklyReport || onCopyEmbedUrl) && (
            <div className="bb-inline-row">
              {onExportWeeklyReport && (
                <button
                  type="button"
                  className="bb-btn"
                  title="汇总当前项目主黑板与子黑板，生成并复制精简周报 Markdown"
                  onClick={() => {
                    void onExportWeeklyReport();
                    setPanel('none');
                  }}
                >
                  <ClipboardList size={12} />
                  复制周报 Markdown
                </button>
              )}
              {onCopyEmbedUrl && (
                <button
                  type="button"
                  className="bb-btn"
                  title="可选：复制 ?embed=1 本地嵌入链接，供第三方桌宠 WebView / iframe 直接内嵌"
                  onClick={() => {
                    onCopyEmbedUrl();
                    setPanel('none');
                  }}
                >
                  <Code2 size={12} />
                  复制桌宠嵌入链接
                </button>
              )}
            </div>
          )}

          {hotkeyState && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                marginTop: 4,
                paddingTop: 6,
                borderTop: '1px solid var(--bb-border)',
              }}
            >
              <div className="bb-inline-row">
                <Keyboard size={13} style={{ flexShrink: 0, color: 'var(--bb-text-muted)' }} />
                <span className="bb-section-label">全局呼出</span>
                {recordingHotkey ? (
                  <button
                    ref={recordBtnRef}
                    type="button"
                    className="bb-btn bb-hotkey-recorder"
                    aria-label="正在录制全局快捷键，按下组合键完成，Esc 取消，Backspace 关闭"
                    onBlur={() => stopRecordingHotkey(true)}
                    onKeyDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const outcome = recordHotkeyFromKeyEvent(e);
                      if (outcome.status === 'cancel') {
                        stopRecordingHotkey(true);
                      } else if (outcome.status === 'clear') {
                        stopRecordingHotkey(false);
                        hotkeyState.onChange('');
                      } else if (outcome.status === 'pending') {
                        setRecordPreview(outcome.preview);
                        setRecordError(null);
                      } else if (outcome.status === 'invalid') {
                        setRecordPreview(outcome.preview);
                        setRecordError(outcome.reason);
                      } else if (outcome.status === 'recorded') {
                        stopRecordingHotkey(false);
                        hotkeyState.onChange(outcome.hotkey);
                      }
                    }}
                  >
                    {recordPreview || '请按下组合键…'}
                  </button>
                ) : (
                  <select
                    className="bb-select"
                    style={{ flex: '1 1 120px' }}
                    aria-label="选择全局呼出快捷键"
                    value={hotkeyState.enabled ? hotkeyState.hotkey : ''}
                    onChange={(e) => hotkeyState.onChange(e.target.value)}
                  >
                    {hotkeyState.enabled &&
                      !HOTKEY_PRESETS.some((p) => p.value === hotkeyState.hotkey) && (
                        <option value={hotkeyState.hotkey}>
                          {hotkeyState.hotkey}（自定义）
                        </option>
                      )}
                    {HOTKEY_PRESETS.map((preset) => (
                      <option key={preset.value || 'off'} value={preset.value}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  className={`bb-btn ${recordingHotkey ? 'bb-btn-ghost' : ''}`}
                  title={
                    recordingHotkey
                      ? '取消键盘录制 (Esc)'
                      : '点击后直接按下键盘组合键自由录制（按 Backspace 关闭快捷键）'
                  }
                  onMouseDown={(e) => {
                    if (recordingHotkey) {
                      // Prevent blur from firing twice before click handler runs
                      e.preventDefault();
                    }
                  }}
                  onClick={() => {
                    if (recordingHotkey) {
                      stopRecordingHotkey(true);
                    } else {
                      startRecordingHotkey();
                    }
                  }}
                >
                  {recordingHotkey ? '取消' : '录制'}
                </button>

                {!recordingHotkey && hotkeyState.enabled && (
                  <span
                    className={`bb-badge ${hotkeyState.registered ? 'bb-badge-success' : 'bb-badge-warning'}`}
                    style={{ marginTop: 0 }}
                  >
                    {hotkeyState.registered ? '已生效' : '已被占用'}
                  </span>
                )}
              </div>

              {recordingHotkey && (
                <div
                  style={{
                    fontSize: 11,
                    color: recordError ? 'var(--bb-warn-text)' : 'var(--bb-text-faint)',
                    paddingLeft: 20,
                  }}
                >
                  {recordError ?? '直接按下组合键（Esc 取消 · Backspace 关闭快捷键）'}
                </div>
              )}
            </div>
          )}

          {(onResetOverlayPosition || onQuitOverlay) && (
            <div
              className="bb-inline-row"
              style={{
                marginTop: hotkeyState ? 0 : 4,
                paddingTop: hotkeyState ? 0 : 6,
                borderTop: hotkeyState ? 'none' : '1px solid var(--bb-border)',
              }}
            >
              {onResetOverlayPosition && (
                <button
                  type="button"
                  className="bb-btn"
                  onClick={() => {
                    onResetOverlayPosition();
                    setPanel('none');
                  }}
                >
                  重置到左上角
                </button>
              )}
              {onQuitOverlay && (
                <button
                  type="button"
                  className="bb-btn bb-btn-danger"
                  onClick={onQuitOverlay}
                >
                  彻底退出悬浮窗
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
