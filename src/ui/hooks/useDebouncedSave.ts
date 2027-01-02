import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BoardDocument,
  BoardMode,
  NoteItem,
  QuestionItem,
  TodoItem,
} from '../../shared/types.js';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'conflict' | 'error';

export interface BoardDraftState {
  mode: BoardMode;
  title: string;
  goal: string;
  questions: QuestionItem[];
  todos: TodoItem[];
  notes: NoteItem[];
}

export interface SaveConflictInfo {
  expectedRevision: string;
  diskRevision: string;
  diskBoard: BoardDocument;
  localDraft: BoardDraftState;
}

export interface SaveBoardFnResult {
  ok: boolean;
  code?: 'CONFLICT';
  expectedRevision?: string;
  diskRevision?: string;
  diskBoard?: BoardDocument;
  board?: BoardDocument;
}

export interface UseDebouncedSaveOptions {
  board: BoardDocument;
  saveFn: (payload: {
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
  debounceMs?: number;
}

/**
 * Eager server-persisted board editor state (zero localStorage / teardown dependency).
 * Text edits flush after 250ms debounce; discrete operations (toggle/add/delete/reorder)
 * flush immediately with optimistic revision tracking and conflict recovery.
 */
export function useDebouncedSave(options: UseDebouncedSaveOptions) {
  const { board, saveFn, debounceMs = 250 } = options;

  const boardKey = `${board.projectId}:${board.scope}:${board.subBoardSlug ?? ''}`;
  const [draft, setDraft] = useState<BoardDraftState>({
    mode: board.mode,
    title: board.title,
    goal: board.goal,
    questions: board.questions ?? [],
    todos: board.todos,
    notes: board.notes,
  });
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState<SaveConflictInfo | null>(null);

  const revisionRef = useRef(board.revision);
  const lastBoardKeyRef = useRef(boardKey);
  const lastModeRef = useRef(board.mode);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const queuedDraftRef = useRef<(BoardDraftState & { forceOverwrite?: boolean }) | null>(null);

  // Sync draft when switching boards, switching mode, or when server delivers a newer revision
  useEffect(() => {
    const switchedBoard = lastBoardKeyRef.current !== boardKey;
    const modeChangedExternally = board.mode !== lastModeRef.current;
    const revisionChangedExternally = board.revision !== revisionRef.current;

    if (
      switchedBoard ||
      ((revisionChangedExternally || modeChangedExternally) &&
        !inFlightRef.current &&
        !timerRef.current)
    ) {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastBoardKeyRef.current = boardKey;
      lastModeRef.current = board.mode;
      revisionRef.current = board.revision;
      setDraft({
        mode: board.mode,
        title: board.title,
        goal: board.goal,
        questions: board.questions ?? [],
        todos: board.todos,
        notes: board.notes,
      });
      setConflict(null);
      setErrorMessage(null);
      setStatus('idle');
    }
  }, [board, boardKey]);

  const flushSave = useCallback(
    async (
      nextDraft: BoardDraftState,
      forceOverwrite = false,
    ) => {
      if (inFlightRef.current) {
        queuedDraftRef.current = { ...nextDraft, forceOverwrite };
        return;
      }

      inFlightRef.current = true;
      setStatus('saving');
      setErrorMessage(null);

      try {
        const res = await saveFn({
          projectId: board.projectId,
          scope: board.scope,
          mode: nextDraft.mode,
          subBoardSlug: board.subBoardSlug,
          title: nextDraft.title,
          goal: nextDraft.goal,
          questions: nextDraft.questions,
          todos: nextDraft.todos,
          notes: nextDraft.notes,
          expectedRevision: revisionRef.current,
          forceOverwrite,
        });

        if (!res) {
          // Standalone preview mode without server backend
          setStatus('saved');
          return;
        }

        if (!res.ok && res.code === 'CONFLICT' && res.diskBoard) {
          setStatus('conflict');
          setConflict({
            expectedRevision: res.expectedRevision ?? revisionRef.current,
            diskRevision: res.diskRevision ?? res.diskBoard.revision,
            diskBoard: res.diskBoard,
            localDraft: nextDraft,
          });
          queuedDraftRef.current = null;
          return;
        }

        if (res.ok && res.board) {
          revisionRef.current = res.board.revision;
          lastModeRef.current = res.board.mode;
          setConflict(null);
          setStatus('saved');
        }
      } catch (err) {
        setStatus('error');
        setErrorMessage(err instanceof Error ? err.message : String(err));
      } finally {
        inFlightRef.current = false;
        const queued = queuedDraftRef.current;
        if (queued) {
          queuedDraftRef.current = null;
          void flushSave(
            {
              mode: queued.mode,
              title: queued.title,
              goal: queued.goal,
              questions: queued.questions,
              todos: queued.todos,
              notes: queued.notes,
            },
            queued.forceOverwrite,
          );
        }
      }
    },
    [board.projectId, board.scope, board.subBoardSlug, saveFn],
  );

  const updateDraft = useCallback(
    (
      updater: (prev: BoardDraftState) => BoardDraftState,
      mode: 'debounced' | 'immediate' = 'debounced',
    ) => {
      setDraft((prev) => {
        const next = updater(prev);
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        if (mode === 'immediate') {
          void flushSave(next);
        } else {
          timerRef.current = setTimeout(() => {
            timerRef.current = null;
            void flushSave(next);
          }, debounceMs);
        }
        return next;
      });
    },
    [debounceMs, flushSave],
  );

  const reloadDiskVersion = useCallback(() => {
    if (!conflict) return;
    revisionRef.current = conflict.diskBoard.revision;
    lastModeRef.current = conflict.diskBoard.mode;
    setDraft({
      mode: conflict.diskBoard.mode,
      title: conflict.diskBoard.title,
      goal: conflict.diskBoard.goal,
      questions: conflict.diskBoard.questions ?? [],
      todos: conflict.diskBoard.todos,
      notes: conflict.diskBoard.notes,
    });
    setConflict(null);
    setStatus('idle');
  }, [conflict]);

  const overwriteWithLocal = useCallback(() => {
    if (!conflict) return;
    const local = conflict.localDraft;
    setConflict(null);
    void flushSave(local, true);
  }, [conflict, flushSave]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return {
    draft,
    status,
    errorMessage,
    conflict,
    updateDraft,
    reloadDiskVersion,
    overwriteWithLocal,
  };
}
