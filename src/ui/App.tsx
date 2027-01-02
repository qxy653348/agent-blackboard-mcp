import { useCallback, useEffect, useState } from 'react';
import type {
  AntigravityConversationSummary,
  BoardDocument,
  BoardMode,
  DiscoveredDocFile,
  ImportDocumentStats,
  NoteItem,
  ProposalRecord,
  QuestionItem,
  SelectedProposalOp,
  TodoItem,
  UiPreferences,
} from '../shared/types.js';
import { BoardEditor } from './components/BoardEditor.js';
import { DesktopDragBar } from './components/DesktopDragBar.js';
import { FooterBar } from './components/FooterBar.js';
import { GlobalDashboard } from './components/GlobalDashboard.js';
import { HeaderBar, type ImportDocumentRequest } from './components/HeaderBar.js';
import { MasterGoalBanner } from './components/MasterGoalBanner.js';
import { PetOrb } from './components/PetOrb.js';
import { ProposalBanner } from './components/ProposalBanner.js';
import type { SaveBoardFnResult } from './hooks/useDebouncedSave.js';
import { useMcpApp } from './hooks/useMcpApp.js';
import {
  buildClientConceptQuizPrompt,
  buildClientFeynmanCheckPrompt,
  buildClientQuestionDispatchPrompt,
  buildClientTodoDispatchPrompt,
  copyTextToClipboard,
} from './utils/client-helpers.js';
import { postEmbedHostEvent } from './utils/desktop-host.js';
import { pickQuizCandidate } from './utils/todo-helpers.js';

export function App() {
  const {
    desktopMode,
    embedMode,
    embedUrl,
    nativeOverlayHost,
    standalonePreview,
    loading,
    error,
    state,
    setState,
    desktopWindow,
    setDesktopTopmost,
    setDesktopOpacity,
    setDesktopCollapsed,
    setDesktopTheme,
    setDesktopHotkey,
    setDesktopHotkeyRecording,
    startDesktopDrag,
    startDesktopResize,
    resetDesktopPosition,
    quitDesktopOverlay,
    capabilities,
    contextAttached,
    callAppTool,
    refreshState,
    toggleAttachContext,
    dispatchMessage,
    openSourceFile,
  } = useMcpApp();

  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 400,
  );
  const [toast, setToast] = useState<string | null>(null);
  const [autoExpandProposalId, setAutoExpandProposalId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [lastQuizId, setLastQuizId] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleToggleAttachContext = useCallback(async () => {
    if (!state) return;
    const activeBoard = state.activeSubBoard ?? state.masterBoard;
    const isLearning = activeBoard.mode === 'learning';
    const openCount =
      activeBoard.todos.filter((t) => !t.done).length +
      (isLearning ? (activeBoard.questions ?? []).filter((q) => !q.resolved).length : 0);
    const label = `Blackboard${isLearning ? ' (Learning)' : ''}: ${state.activeProject.name}${
      state.activeSubBoard ? ` / ${state.activeSubBoard.title}` : ''
    }`;
    const desc = isLearning
      ? `${openCount} learning item(s) attached from Agent Blackboard`
      : `${openCount} open TODO(s) attached from Agent Blackboard`;

    try {
      const res = await toggleAttachContext(state.formattedContextCapsule, label, desc);
      if (res.mode === 'attached') {
        showToast(isLearning ? '已附带当前学情画像到下一条消息' : '已附带当前黑板到下一条消息');
      } else if (res.mode === 'detached') {
        showToast('已取消附带黑板上下文');
      } else if (res.mode === 'copied') {
        showToast(isLearning ? '已复制学情画像到剪贴板' : '已复制黑板上下文到剪贴板');
      } else {
        showToast('复制失败，请手动选中复制');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '附带上下文失败');
    }
  }, [showToast, state, toggleAttachContext]);

  // Global shortcuts: Cmd/Ctrl + Shift + A (attach/copy), Cmd/Ctrl + F (quick search), Esc (close embed)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        void handleToggleAttachContext();
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape' && embedMode && !searchOpen) {
        const activeTag = (document.activeElement?.tagName ?? '').toLowerCase();
        if (activeTag !== 'input' && activeTag !== 'textarea' && activeTag !== 'select') {
          postEmbedHostEvent({ type: 'blackboard:close' });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [embedMode, handleToggleAttachContext, searchOpen]);

  const handleSaveBoard = useCallback(
    async (payload: {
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
    }): Promise<SaveBoardFnResult | null> => {
      if (standalonePreview) {
        setState((prev) => {
          if (!prev) return prev;
          const baseBoard =
            payload.scope === 'project'
              ? prev.masterBoard
              : (prev.activeSubBoard ?? prev.masterBoard);
          const nextBoard: BoardDocument = {
            ...baseBoard,
            mode: payload.mode ?? baseBoard.mode,
            title: payload.title,
            goal: payload.goal,
            questions: payload.questions ?? baseBoard.questions ?? [],
            todos: payload.todos,
            notes: payload.notes,
          };
          return payload.scope === 'project'
            ? { ...prev, masterBoard: nextBoard }
            : { ...prev, activeSubBoard: nextBoard };
        });
        return null;
      }

      return callAppTool<SaveBoardFnResult>('app_save_board', payload);
    },
    [callAppTool, setState, standalonePreview],
  );

  const handleSwitchProject = useCallback(
    async (projectId: string) => {
      try {
        await callAppTool('app_manage_project', { action: 'switch', projectId });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '切换项目失败');
      }
    },
    [callAppTool, showToast],
  );

  const handleAddProject = useCallback(
    async (rootPath: string, name?: string, masterMode?: BoardMode) => {
      try {
        await callAppTool('app_manage_project', {
          action: 'add',
          rootPath,
          name,
          masterMode,
        });
        showToast(
          masterMode === 'learning'
            ? '已添加并切换到该学习项目'
            : '已添加并切换到该项目',
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '添加项目失败');
      }
    },
    [callAppTool, showToast],
  );

  const handleSelectBoard = useCallback(
    async (slug: string | null) => {
      if (!state) return;
      try {
        await callAppTool('app_manage_sub_board', {
          action: 'select',
          projectId: state.activeProject.projectId,
          slug,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '切换黑板失败');
      }
    },
    [callAppTool, showToast, state],
  );

  const handleCreateSubBoard = useCallback(
    async (title: string, mode?: BoardMode) => {
      if (!state) return;
      try {
        await callAppTool('app_manage_sub_board', {
          action: 'create',
          projectId: state.activeProject.projectId,
          title,
          mode,
        });
        showToast(
          mode === 'learning'
            ? `已新建学习子黑板「${title}」`
            : `已新建子黑板「${title}」`,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '新建子黑板失败');
      }
    },
    [callAppTool, showToast, state],
  );

  const handleSetBoardMode = useCallback(
    async (scope: 'project' | 'sub', mode: BoardMode, slug?: string) => {
      if (!state) return;
      if (standalonePreview) {
        setState((prev) => {
          if (!prev) return prev;
          if (scope === 'project') {
            return { ...prev, masterBoard: { ...prev.masterBoard, mode } };
          }
          return prev.activeSubBoard
            ? { ...prev, activeSubBoard: { ...prev.activeSubBoard, mode } }
            : prev;
        });
        showToast(mode === 'learning' ? '已切换为学习模式' : '已切换为任务模式');
        return;
      }

      try {
        if (scope === 'project') {
          await callAppTool('app_manage_project', {
            action: 'set_master_mode',
            projectId: state.activeProject.projectId,
            masterMode: mode,
          });
        } else {
          await callAppTool('app_manage_sub_board', {
            action: 'set_mode',
            projectId: state.activeProject.projectId,
            slug,
            mode,
          });
        }
        showToast(
          mode === 'learning'
            ? '已切换为学习模式（原有条目无损保留）'
            : '已切换为任务模式（原有条目无损保留）',
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '切换板型失败');
      }
    },
    [callAppTool, setState, showToast, standalonePreview, state],
  );

  const handleRefresh = useCallback(async () => {
    if (!state) return;
    try {
      await refreshState({
        projectId: state.activeProject.projectId,
        subBoardSlug: state.activeSubBoard?.subBoardSlug,
      });
      showToast('已从磁盘同步最新内容');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '刷新失败');
    }
  }, [refreshState, showToast, state]);

  const handleSwitchStorageMode = useCallback(
    async (storageMode: 'hybrid' | 'global-only') => {
      if (!state) return;
      try {
        await callAppTool('app_manage_project', {
          action: 'set_storage_mode',
          projectId: state.activeProject.projectId,
          storageMode,
        });
        showToast(
          storageMode === 'hybrid' ? '已切换为项目内 .blackboard/ 混合存储' : '已切换为仅全局目录存储',
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '切换存储模式失败');
      }
    },
    [callAppTool, showToast, state],
  );

  const handleToggleGitExclude = useCallback(
    async (gitExcluded: boolean) => {
      if (!state) return;
      try {
        await callAppTool('app_manage_project', {
          action: 'set_git_excluded',
          projectId: state.activeProject.projectId,
          gitExcluded,
        });
        showToast(gitExcluded ? '已写入 .git/info/exclude（仅本机忽略）' : '已取消 .git/info/exclude 忽略');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '更新 Git 排除失败');
      }
    },
    [callAppTool, showToast, state],
  );

  const handleSubBoardAction = useCallback(
    async (
      action: 'rename' | 'pin' | 'unpin' | 'archive' | 'restore' | 'delete' | 'link_conversation',
      payload?: { title?: string; conversationId?: string },
    ) => {
      if (!state?.activeSubBoard?.subBoardSlug) return;
      try {
        await callAppTool('app_manage_sub_board', {
          action,
          projectId: state.activeProject.projectId,
          slug: state.activeSubBoard.subBoardSlug,
          ...payload,
        });
        if (action === 'archive') showToast('已归档子黑板');
        else if (action === 'restore') showToast('已恢复子黑板');
        else if (action === 'delete') showToast('已删除子黑板');
        else if (action === 'rename') showToast('已重命名子黑板');
        else if (action === 'link_conversation') showToast('已关联对话');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '操作失败');
      }
    },
    [callAppTool, showToast, state],
  );

  const handleLoadConversations = useCallback(async (): Promise<
    AntigravityConversationSummary[]
  > => {
    const res = await callAppTool<{
      available: boolean;
      conversations: AntigravityConversationSummary[];
    }>('app_list_antigravity_conversations', { pageSize: 20 });
    return res?.conversations ?? [];
  }, [callAppTool]);

  const handleScanProjectDocs = useCallback(async (): Promise<DiscoveredDocFile[]> => {
    if (!state) return [];
    const res = await callAppTool<{ ok: boolean; files: DiscoveredDocFile[] }>(
      'app_scan_project_docs',
      { projectId: state.activeProject.projectId },
    );
    return res?.files ?? [];
  }, [callAppTool, state]);

  const handleImportDocument = useCallback(
    async (req: ImportDocumentRequest): Promise<boolean> => {
      if (!state) return false;
      const isSub = Boolean(state.activeSubBoard);
      try {
        const res = await callAppTool<{
          ok: boolean;
          proposal: ProposalRecord | null;
          stats: ImportDocumentStats;
          summary: string;
        }>('app_import_document', {
          projectId: state.activeProject.projectId,
          scope: isSub ? 'sub' : 'project',
          subBoardSlug: state.activeSubBoard?.subBoardSlug,
          ...req,
        });

        if (res?.proposal) {
          setAutoExpandProposalId(res.proposal.id);
          const skippedMsg =
            res.stats.duplicatesSkipped > 0
              ? `（已自动去重 ${res.stats.duplicatesSkipped} 条）`
              : '';
          showToast(`已生成导入提案，请勾选确认${skippedMsg}`);
          return true;
        }
        const dup = res?.stats?.duplicatesSkipped ?? 0;
        showToast(
          dup > 0
            ? `文档中内容均已存在黑板（跳过 ${dup} 条重复）`
            : '未在文档中识别出可导入的新条目',
        );
        return false;
      } catch (err) {
        showToast(err instanceof Error ? err.message : '文档导入失败');
        return false;
      }
    },
    [callAppTool, showToast, state],
  );

  const handleUpdateUiPrefs = useCallback(
    async (patch: Partial<UiPreferences>) => {
      if (!state) return;
      setState((prev) =>
        prev ? { ...prev, uiPrefs: { ...prev.uiPrefs, ...patch } } : prev,
      );
      if (standalonePreview) return;
      try {
        await callAppTool('app_manage_project', {
          action: 'update_ui_prefs',
          projectId: state.activeProject.projectId,
          uiPrefs: patch,
        });
      } catch {
        // Non-critical UI preference sync failure
      }
    },
    [callAppTool, setState, standalonePreview, state],
  );

  const handleResolveProposal = useCallback(
    async (
      proposalId: string,
      decision: 'accept' | 'dismiss',
      selectedOps?: SelectedProposalOp[],
    ) => {
      if (!state) return;
      try {
        await callAppTool('app_resolve_proposal', {
          projectId: state.activeProject.projectId,
          proposalId,
          decision,
          selectedOps,
        });
        showToast(decision === 'accept' ? '已采纳 AI 提案并写入黑板' : '已忽略提案');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '处理提案失败');
      }
    },
    [callAppTool, showToast, state],
  );

  const handleOpenSourceFile = useCallback(async () => {
    if (!state) return;
    const activeBoard = state.activeSubBoard ?? state.masterBoard;
    const res = await openSourceFile(activeBoard.filePath);
    if (res.mode === 'copied') {
      showToast(`已复制文件路径：${activeBoard.filePath}`);
    } else if (res.mode === 'failed') {
      showToast(`文件路径：${activeBoard.filePath}`);
    }
  }, [openSourceFile, showToast, state]);

  const handleToggleWriteMode = useCallback(async () => {
    if (!state) return;
    const isSub = Boolean(state.activeSubBoard);
    const current = isSub
      ? (state.writeModes.activeSub ?? 'proposal')
      : state.writeModes.master;
    const next = current === 'proposal' ? 'direct' : 'proposal';
    try {
      await callAppTool('app_set_write_mode', {
        projectId: state.activeProject.projectId,
        scope: isSub ? 'sub' : 'project',
        subBoardSlug: state.activeSubBoard?.subBoardSlug,
        writeMode: next,
      });
      showToast(
        next === 'direct' ? '已开启允许 AI 直写（保留一键撤销）' : '已切回提案审批模式',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '切换写入模式失败');
    }
  }, [callAppTool, showToast, state]);

  const handleUndoDirectWrite = useCallback(async () => {
    if (!state) return;
    const isSub = Boolean(state.activeSubBoard);
    try {
      await callAppTool('app_undo_last_direct_write', {
        projectId: state.activeProject.projectId,
        scope: isSub ? 'sub' : 'project',
        subBoardSlug: state.activeSubBoard?.subBoardSlug,
      });
      showToast('已一键还原上一次 AI 直写变更');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '撤销失败');
    }
  }, [callAppTool, showToast, state]);

  const handleDispatchTodo = useCallback(
    async (board: BoardDocument, todo: TodoItem) => {
      if (!state) return;
      const prompt = buildClientTodoDispatchPrompt(state.masterBoard.goal, board, todo);
      try {
        const res = await dispatchMessage(prompt, {
          projectName: state.activeProject.name,
          boardTitle: board.title,
          todoId: todo.id,
          todoText: todo.text,
        });
        if (res.mode === 'sent') showToast('已发送该待办给 AI 执行');
        else if (res.mode === 'copied') showToast('已复制该条待办执行指令');
        else showToast('发送失败');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '派发待办失败');
      }
    },
    [dispatchMessage, showToast, state],
  );

  const handleVerifyUnderstanding = useCallback(
    async (board: BoardDocument) => {
      if (!state || !board.goal.trim()) return;
      const prompt = buildClientFeynmanCheckPrompt(state.masterBoard.goal, board);
      try {
        const res = await dispatchMessage(prompt, {
          projectName: state.activeProject.name,
          boardTitle: board.title,
          todoId: 'feynman_check',
          todoText: board.goal.trim(),
        });
        if (res.mode === 'sent') showToast('已发送费曼理解给 AI 检验');
        else if (res.mode === 'copied') showToast('已复制费曼检验指令');
        else showToast('发送失败');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '发送检验失败');
      }
    },
    [dispatchMessage, showToast, state],
  );

  const handleDispatchQuestion = useCallback(
    async (board: BoardDocument, question: QuestionItem) => {
      if (!state) return;
      const prompt = buildClientQuestionDispatchPrompt(
        state.masterBoard.goal,
        board,
        question,
      );
      try {
        const res = await dispatchMessage(prompt, {
          projectName: state.activeProject.name,
          boardTitle: board.title,
          todoId: question.id,
          todoText: question.text,
        });
        if (res.mode === 'sent') showToast('已发送该疑问给 AI 解答');
        else if (res.mode === 'copied') showToast('已复制该疑问请教指令');
        else showToast('发送失败');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '发送疑问失败');
      }
    },
    [dispatchMessage, showToast, state],
  );

  const handleQuizConcept = useCallback(
    async (board: BoardDocument, concept: TodoItem) => {
      if (!state) return;
      setLastQuizId(concept.id);
      const prompt = buildClientConceptQuizPrompt(state.masterBoard.goal, board, concept);
      try {
        const res = await dispatchMessage(prompt, {
          projectName: state.activeProject.name,
          boardTitle: board.title,
          todoId: concept.id,
          todoText: concept.text,
        });
        if (res.mode === 'sent') showToast(`已请 AI 出题考你：${concept.text}`);
        else if (res.mode === 'copied') showToast('已复制该知识点自测指令');
        else showToast('发送失败');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '发送抽查失败');
      }
    },
    [dispatchMessage, showToast, state],
  );

  const handleRandomQuiz = useCallback(() => {
    if (!state) return;
    const targetBoard = state.activeSubBoard ?? state.masterBoard;
    const candidate = pickQuizCandidate(targetBoard, lastQuizId);
    if (!candidate) {
      showToast('当前黑板还没有可抽查的概念或疑问');
      return;
    }
    setLastQuizId(candidate.item.id);
    if (candidate.kind === 'concept') {
      void handleQuizConcept(targetBoard, candidate.item);
    } else {
      void handleDispatchQuestion(targetBoard, candidate.item);
    }
  }, [handleDispatchQuestion, handleQuizConcept, lastQuizId, showToast, state]);

  const handleToggleFlashcardMask = useCallback(() => {
    if (!state) return;
    const next = !state.uiPrefs.flashcardMaskMode;
    void handleUpdateUiPrefs({ flashcardMaskMode: next });
    showToast(
      next
        ? '已开启遮盖自测：所有折叠答案已隐藏，点击单条回忆核对'
        : '已关闭遮盖自测：显示全部折叠答案',
    );
  }, [handleUpdateUiPrefs, showToast, state]);

  const handlePromoteTodo = useCallback(
    async (todoId: string) => {
      if (!state?.activeSubBoard?.subBoardSlug) return;
      try {
        await callAppTool('app_manage_sub_board', {
          action: 'promote_todo',
          projectId: state.activeProject.projectId,
          slug: state.activeSubBoard.subBoardSlug,
          todoId,
        });
        showToast(
          state.activeSubBoard.mode === 'learning'
            ? '已沉淀该概念至主黑板'
            : '已提升该待办至项目主黑板',
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '提升失败');
      }
    },
    [callAppTool, showToast, state],
  );

  const handleBatchAddNotice = useCallback(
    (
      count: number,
      kind: 'todo' | 'note' | 'question' | 'concept' = 'todo',
    ) => {
      if (kind === 'question') showToast(`已批量添加 ${count} 条疑问卡点`);
      else if (kind === 'concept') showToast(`已批量添加 ${count} 条知识点`);
      else if (kind === 'note') showToast(`已批量添加 ${count} 条备忘`);
      else showToast(`已批量添加 ${count} 条待办`);
    },
    [showToast],
  );

  const handleToggleSearch = useCallback(() => {
    setSearchOpen((prev) => {
      if (prev) setSearchQuery('');
      return !prev;
    });
  }, []);

  const handleExportWeeklyReport = useCallback(async () => {
    if (!state) return;
    try {
      const res = await callAppTool<{
        ok: boolean;
        markdown: string;
        stats: { completedCount: number; openCount: number; subBoardCount: number };
      }>('app_export_report', {
        projectId: state.activeProject.projectId,
        includeArchived: true,
      });
      if (!res?.markdown) {
        showToast('生成周报失败');
        return;
      }
      const copied = await copyTextToClipboard(res.markdown);
      if (copied) {
        showToast(
          `已复制周报 Markdown（已完成 ${res.stats.completedCount} · 待办 ${res.stats.openCount}）`,
        );
      } else {
        showToast('复制失败，请检查剪贴板权限');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出周报失败');
    }
  }, [callAppTool, showToast, state]);

  const handleCopyEmbedUrl = useCallback(() => {
    if (!embedUrl) return;
    void copyTextToClipboard(embedUrl).then((ok) => {
      showToast(ok ? '已复制桌宠嵌入链接 (?embed=1)' : '复制嵌入链接失败');
    });
  }, [embedUrl, showToast]);

  if (loading && !state) {
    return (
      <div className="bb-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <span className="bb-status-pill">正在加载 Agent Blackboard...</span>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="bb-shell" style={{ alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <span style={{ color: 'var(--bb-danger-text)' }}>{error ?? '未能加载黑板数据'}</span>
      </div>
    );
  }

  const isWide = viewportWidth >= 640;
  const dualColumn = viewportWidth >= 860;
  const activeBoard = state.activeSubBoard ?? state.masterBoard;
  const activeWriteMode = state.activeSubBoard
    ? (state.writeModes.activeSub ?? 'proposal')
    : state.writeModes.master;
  const activeUndo = state.activeSubBoard
    ? state.undoAvailable.activeSub
    : state.undoAvailable.master;

  const openTodoCount =
    activeBoard.todos.filter((t) => !t.done).length +
    (activeBoard.mode === 'learning'
      ? (activeBoard.questions ?? []).filter((q) => !q.resolved).length
      : 0);
  const hasQuizCandidates =
    activeBoard.todos.length > 0 ||
    ((activeBoard.questions ?? []).some((q) => !q.resolved));
  const projectFuzzyCount =
    state.projects.find((p) => p.projectId === state.activeProject.projectId)?.fuzzyCount ??
    0;
  const showDesktopChrome = !embedMode && (desktopMode || nativeOverlayHost);

  const handleCycleOpacity = () => {
    const steps = [1.0, 0.92, 0.82, 0.72];
    const currentIdx = steps.findIndex((v) => Math.abs(v - desktopWindow.opacity) < 0.04);
    const next = steps[(currentIdx + 1) % steps.length]!;
    setDesktopOpacity(next);
    showToast(`窗口透明度：${Math.round(next * 100)}%`);
  };

  // Collapsed Desktop Pet Orb mode
  if (showDesktopChrome && desktopWindow.collapsed) {
    return (
      <PetOrb
        openTodoCount={openTodoCount}
        pendingProposalCount={state.pendingProposals.length}
        projectName={state.activeProject.name}
        hotkeyHint={
          desktopWindow.hotkeyEnabled && desktopWindow.hotkeyRegistered
            ? desktopWindow.hotkey
            : undefined
        }
        onStartDrag={startDesktopDrag}
        onExpand={() => setDesktopCollapsed(false)}
      />
    );
  }

  const hotkeyState = nativeOverlayHost
    ? {
        hotkey: desktopWindow.hotkey,
        enabled: desktopWindow.hotkeyEnabled,
        registered: desktopWindow.hotkeyRegistered,
        onChange: (nextHotkey: string) => {
          setDesktopHotkey(nextHotkey);
          showToast(
            nextHotkey
              ? `全局快捷键已切换为 ${nextHotkey}`
              : '已关闭全局快捷键',
          );
        },
        onRecordingChange: setDesktopHotkeyRecording,
      }
    : undefined;

  const desktopDragBar = showDesktopChrome ? (
    <DesktopDragBar
      projectName={state.activeProject.name}
      pendingCount={state.pendingProposals.length}
      windowState={desktopWindow}
      onStartDrag={startDesktopDrag}
      onToggleTopmost={() => {
        const next = !desktopWindow.alwaysOnTop;
        setDesktopTopmost(next);
        showToast(next ? '已开启跨软件全局置顶' : '已切回仅在 Antigravity 中显示');
      }}
      onCycleOpacity={handleCycleOpacity}
      onToggleTheme={() =>
        setDesktopTheme(desktopWindow.theme === 'dark' ? 'light' : 'dark')
      }
      onCollapseToPet={() => setDesktopCollapsed(true)}
    />
  ) : null;

  const resizeGrip = nativeOverlayHost ? (
    <div
      className="bb-resize-grip"
      title="拖拽调整黑板大小"
      onMouseDown={(e) => {
        if (e.button === 0) {
          e.preventDefault();
          startDesktopResize('se');
        }
      }}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
        <path
          d="M9 1L1 9M9 5L5 9"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    </div>
  ) : null;

  return (
    <>
      {isWide ? (
        <GlobalDashboard
          state={state}
          dualColumn={dualColumn}
          topBar={desktopDragBar}
          desktopFrame={showDesktopChrome}
          canUpdateModelContext={capabilities.canUpdateModelContext}
          canSendMessage={capabilities.canSendMessage}
          contextAttached={contextAttached}
          onSwitchProject={handleSwitchProject}
          onAddProject={handleAddProject}
          onSelectBoard={handleSelectBoard}
          onCreateSubBoard={handleCreateSubBoard}
          onSetBoardMode={handleSetBoardMode}
          onToggleFlashcardMask={handleToggleFlashcardMask}
          onRefresh={handleRefresh}
          onSwitchStorageMode={handleSwitchStorageMode}
          onToggleGitExclude={handleToggleGitExclude}
          onSubBoardAction={handleSubBoardAction}
          onLoadConversations={handleLoadConversations}
          onScanProjectDocs={handleScanProjectDocs}
          onImportDocument={handleImportDocument}
          onExportWeeklyReport={handleExportWeeklyReport}
          onCopyEmbedUrl={embedUrl && !embedMode ? handleCopyEmbedUrl : undefined}
          searchOpen={searchOpen}
          searchQuery={searchQuery}
          onToggleSearch={handleToggleSearch}
          onSearchQueryChange={setSearchQuery}
          autoExpandProposalId={autoExpandProposalId}
          hotkeyState={hotkeyState}
          onResetOverlayPosition={nativeOverlayHost ? resetDesktopPosition : undefined}
          onQuitOverlay={nativeOverlayHost ? quitDesktopOverlay : undefined}
          onBatchAddNotice={handleBatchAddNotice}
          onSaveBoard={handleSaveBoard}
          onUpdateUiPrefs={handleUpdateUiPrefs}
          onResolveProposal={handleResolveProposal}
          onToggleAttachContext={() => void handleToggleAttachContext()}
          onRandomQuiz={handleRandomQuiz}
          onOpenSourceFile={() => void handleOpenSourceFile()}
          onToggleWriteMode={() => void handleToggleWriteMode()}
          onUndoDirectWrite={() => void handleUndoDirectWrite()}
          onDispatchTodo={(board, todo) => void handleDispatchTodo(board, todo)}
          onVerifyUnderstanding={(board) => void handleVerifyUnderstanding(board)}
          onDispatchQuestion={(board, q) => void handleDispatchQuestion(board, q)}
          onQuizConcept={(board, c) => void handleQuizConcept(board, c)}
          onPromoteTodo={(todoId) => void handlePromoteTodo(todoId)}
        />
      ) : (
        <div className={`bb-shell ${showDesktopChrome ? 'bb-desktop-frame' : ''}`}>
          {desktopDragBar}

          <HeaderBar
            state={state}
            onSwitchProject={handleSwitchProject}
            onAddProject={handleAddProject}
            onSelectBoard={handleSelectBoard}
            onCreateSubBoard={handleCreateSubBoard}
            onSetBoardMode={handleSetBoardMode}
            onToggleFlashcardMask={handleToggleFlashcardMask}
            onRefresh={handleRefresh}
            onSwitchStorageMode={handleSwitchStorageMode}
            onToggleGitExclude={handleToggleGitExclude}
            onSubBoardAction={handleSubBoardAction}
            onLoadConversations={handleLoadConversations}
            onScanProjectDocs={handleScanProjectDocs}
            onImportDocument={handleImportDocument}
            onExportWeeklyReport={handleExportWeeklyReport}
            onCopyEmbedUrl={embedUrl && !embedMode ? handleCopyEmbedUrl : undefined}
            searchOpen={searchOpen}
            searchQuery={searchQuery}
            onToggleSearch={handleToggleSearch}
            onSearchQueryChange={setSearchQuery}
            hotkeyState={hotkeyState}
            onResetOverlayPosition={nativeOverlayHost ? resetDesktopPosition : undefined}
            onQuitOverlay={nativeOverlayHost ? quitDesktopOverlay : undefined}
          />

          {state.activeSubBoard && (
            <MasterGoalBanner
              masterGoal={state.masterBoard.goal}
              isLearning={
                state.masterBoard.mode === 'learning' ||
                state.activeSubBoard.mode === 'learning'
              }
              fuzzyCount={projectFuzzyCount}
              expanded={state.uiPrefs.masterGoalExpanded}
              onToggle={() =>
                void handleUpdateUiPrefs({
                  masterGoalExpanded: !state.uiPrefs.masterGoalExpanded,
                })
              }
              onJumpToMaster={() => void handleSelectBoard(null)}
            />
          )}

          <ProposalBanner
            proposals={state.pendingProposals}
            boardMode={activeBoard.mode}
            autoExpandTrigger={autoExpandProposalId}
            onResolve={handleResolveProposal}
          />

          <BoardEditor
            board={activeBoard}
            uiPrefs={state.uiPrefs}
            canSendMessage={capabilities.canSendMessage}
            filterQuery={searchQuery}
            onSaveBoard={handleSaveBoard}
            onUpdateUiPrefs={handleUpdateUiPrefs}
            onDispatchTodo={(board, todo) => void handleDispatchTodo(board, todo)}
            onVerifyUnderstanding={(board) => void handleVerifyUnderstanding(board)}
            onDispatchQuestion={(board, q) => void handleDispatchQuestion(board, q)}
            onQuizConcept={(board, c) => void handleQuizConcept(board, c)}
            onPromoteTodo={state.activeSubBoard ? (todoId) => void handlePromoteTodo(todoId) : undefined}
            onBatchAddNotice={handleBatchAddNotice}
          />

          <FooterBar
            boardMode={activeBoard.mode}
            canUpdateModelContext={capabilities.canUpdateModelContext}
            contextAttached={contextAttached}
            writeMode={activeWriteMode}
            undoSnapshot={activeUndo}
            hasQuizCandidates={hasQuizCandidates}
            onToggleAttachContext={() => void handleToggleAttachContext()}
            onRandomQuiz={handleRandomQuiz}
            onOpenSourceFile={() => void handleOpenSourceFile()}
            onToggleWriteMode={() => void handleToggleWriteMode()}
            onUndoDirectWrite={() => void handleUndoDirectWrite()}
          />
        </div>
      )}

      {resizeGrip}

      {toast && (
        <div className="bb-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}
