import type {
  AppliedOperationResult,
  BoardDocument,
  BoardMode,
  BoardScope,
  ConceptMastery,
  NoteItem,
  ProposalOperation,
  ProposalRecord,
  QuestionItem,
  SelectedProposalOp,
  SnapshotRecord,
  TodoItem,
} from '../../shared/types.js';
import { generateId } from '../storage/atomic-fs.js';
import type { HybridStore } from '../storage/hybrid-store.js';
import {
  assignStableNoteIds,
  assignStableQuestionIds,
  assignStableTodoIds,
} from '../storage/markdown-codec.js';

export interface SubmitUpdateInput {
  projectId: string;
  scope: BoardScope;
  subBoardSlug?: string;
  summary: string;
  operations: ProposalOperation[];
  /** When true (e.g. document auto-import), ALWAYS queues for human approval even in direct mode. */
  forceQueue?: boolean;
}

export type SubmitUpdateResult =
  | {
      mode: 'queued_for_approval';
      proposal: ProposalRecord;
    }
  | {
      mode: 'applied_directly';
      snapshot: SnapshotRecord | null;
      board: BoardDocument | null;
      createdSubBoards: BoardDocument[];
      results: AppliedOperationResult[];
    };

export interface ResolveProposalInput {
  projectId: string;
  proposalId: string;
  decision: 'accept' | 'dismiss';
  selectedOps?: SelectedProposalOp[];
}

export interface ResolveProposalResult {
  proposal: ProposalRecord;
  board: BoardDocument | null;
  createdSubBoards: BoardDocument[];
  appliedResults: AppliedOperationResult[];
}

export interface UndoDirectWriteInput {
  projectId: string;
  scope: BoardScope;
  subBoardSlug?: string;
  snapshotId?: string;
}

export interface UndoDirectWriteResult {
  snapshot: SnapshotRecord;
  board: BoardDocument;
}

function findMatchingIndex<T extends { id: string; text: string }>(
  items: T[],
  id?: string,
  matchText?: string,
): number {
  if (id) {
    const byId = items.findIndex((item) => item.id === id);
    if (byId !== -1) return byId;
  }

  if (matchText) {
    const needle = matchText.trim().toLowerCase();
    if (needle.length > 0) {
      const exactIdx = items.findIndex((item) => item.text.trim().toLowerCase() === needle);
      if (exactIdx !== -1) return exactIdx;

      const partialIdx = items.findIndex((item) =>
        item.text.trim().toLowerCase().includes(needle),
      );
      if (partialIdx !== -1) return partialIdx;
    }
  }

  return -1;
}

export interface BoardTransformResult {
  mode: BoardMode;
  goal: string;
  questions: QuestionItem[];
  todos: TodoItem[];
  notes: NoteItem[];
  changedBoard: boolean;
  results: AppliedOperationResult[];
  subBoardsToCreate: Array<{
    index: number;
    op: Extract<ProposalOperation, { op: 'create_sub_board' }>;
  }>;
}

/**
 * Pure deterministic transformer that applies ProposalOperations onto a BoardDocument
 * without truncating text or discarding unknown Markdown sections.
 */
export function applyOperationsInMemory(
  board: BoardDocument,
  indexedOps: Array<{ index: number; op: ProposalOperation }>,
): BoardTransformResult {
  let mode: BoardMode = board.mode ?? 'task';
  let goal = board.goal;
  let questions: Array<{ id: string; text: string; resolved: boolean }> = (
    board.questions ?? []
  ).map((q) => ({ ...q }));
  let todos: Array<{
    id: string;
    text: string;
    done: boolean;
    mastery?: ConceptMastery;
    detail?: string;
  }> = board.todos.map((t) => ({
    ...t,
  }));
  let notes: Array<{ id: string; text: string }> = board.notes.map((n) => ({ ...n }));
  let changedBoard = false;

  const results: AppliedOperationResult[] = [];
  const subBoardsToCreate: Array<{
    index: number;
    op: Extract<ProposalOperation, { op: 'create_sub_board' }>;
  }> = [];

  for (const { index, op } of indexedOps) {
    switch (op.op) {
      case 'set_goal': {
        goal = op.goal.replace(/\r\n/g, '\n').trim();
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'set_board_mode': {
        mode = op.mode;
        todos = assignStableTodoIds(todos, {
          learningMode: mode === 'learning',
          splitInlineDetail: mode === 'learning',
        });
        changedBoard = true;
        results.push({ index, op: op.op, applied: true, detail: mode });
        break;
      }

      case 'add_todo': {
        const cleanText = op.text.replace(/\r\n/g, '\n').trim();
        if (!cleanText) {
          results.push({ index, op: op.op, applied: false, detail: 'Empty TODO text' });
          break;
        }
        const mastery =
          op.mastery ??
          (mode === 'learning' ? (op.done ? 'mastered' : 'new') : undefined);
        const done = mastery ? mastery === 'mastered' : Boolean(op.done);
        todos = assignStableTodoIds(
          [
            ...todos,
            {
              text: cleanText,
              done,
              mastery,
              detail: op.detail,
            },
          ],
          {
            learningMode: mode === 'learning',
            splitInlineDetail: mode === 'learning' || Boolean(op.mastery || op.detail),
          },
        );
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'toggle_todo': {
        const idx = findMatchingIndex(todos, op.todoId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching TODO found for id="${op.todoId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        const prev = todos[idx]!;
        const mastery: ConceptMastery | undefined =
          op.mastery ??
          (mode === 'learning' || prev.mastery !== undefined
            ? op.done
              ? 'mastered'
              : 'new'
            : undefined);
        const done = mastery !== undefined ? mastery === 'mastered' : op.done;
        todos[idx] = {
          ...prev,
          done,
          ...(mastery !== undefined ? { mastery } : {}),
        };
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'update_todo': {
        const idx = findMatchingIndex(todos, op.todoId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching TODO found for id="${op.todoId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        const nextText = op.text.replace(/\r\n/g, '\n').trim();
        if (!nextText) {
          results.push({ index, op: op.op, applied: false, detail: 'Empty updated TODO text' });
          break;
        }
        const prev = todos[idx]!;
        const nextMastery = op.mastery ?? prev.mastery;
        const nextDone = nextMastery !== undefined ? nextMastery === 'mastered' : prev.done;
        const nextDetail =
          op.detail !== undefined ? op.detail.replace(/\r\n/g, '\n').trim() || undefined : prev.detail;
        todos[idx] = {
          ...prev,
          text: nextText,
          done: nextDone,
          mastery: nextMastery,
          detail: nextDetail,
        };
        todos = assignStableTodoIds(todos, {
          learningMode: mode === 'learning',
          splitInlineDetail: mode === 'learning',
        });
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'set_concept_mastery': {
        const idx = findMatchingIndex(todos, op.todoId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching concept found for id="${op.todoId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        const prev = todos[idx]!;
        const nextDetail =
          op.detail !== undefined ? op.detail.replace(/\r\n/g, '\n').trim() || undefined : prev.detail;
        todos[idx] = {
          ...prev,
          mastery: op.mastery,
          done: op.mastery === 'mastered',
          detail: nextDetail,
        };
        todos = assignStableTodoIds(todos, {
          learningMode: mode === 'learning',
          splitInlineDetail: mode === 'learning',
        });
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'remove_todo': {
        const idx = findMatchingIndex(todos, op.todoId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching TODO found for id="${op.todoId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        todos.splice(idx, 1);
        todos = assignStableTodoIds(todos, {
          learningMode: mode === 'learning',
          splitInlineDetail: mode === 'learning',
        });
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'add_question': {
        const cleanText = op.text.replace(/\r\n/g, '\n').trim();
        if (!cleanText) {
          results.push({ index, op: op.op, applied: false, detail: 'Empty question text' });
          break;
        }
        questions = assignStableQuestionIds([
          ...questions,
          { text: cleanText, resolved: Boolean(op.resolved) },
        ]);
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'resolve_question': {
        const idx = findMatchingIndex(questions, op.questionId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching question found for id="${op.questionId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        const matched = questions[idx]!;
        const resolved = op.resolved ?? true;
        questions[idx] = { ...matched, resolved };
        if (op.convertToConcept) {
          const conceptPrompt = (op.convertToConcept.text ?? matched.text)
            .replace(/\r\n/g, '\n')
            .trim();
          if (conceptPrompt) {
            const mastery: ConceptMastery = op.convertToConcept.mastery ?? 'fuzzy';
            todos = assignStableTodoIds(
              [
                ...todos,
                {
                  text: conceptPrompt,
                  detail: op.convertToConcept.detail,
                  mastery,
                  done: mastery === 'mastered',
                },
              ],
              {
                learningMode: mode === 'learning',
                splitInlineDetail: true,
              },
            );
          }
        }
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'update_question': {
        const idx = findMatchingIndex(questions, op.questionId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching question found for id="${op.questionId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        const nextText = op.text.replace(/\r\n/g, '\n').trim();
        if (!nextText) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: 'Empty updated question text',
          });
          break;
        }
        questions[idx] = { ...questions[idx]!, text: nextText };
        questions = assignStableQuestionIds(questions);
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'remove_question': {
        const idx = findMatchingIndex(questions, op.questionId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching question found for id="${op.questionId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        questions.splice(idx, 1);
        questions = assignStableQuestionIds(questions);
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'add_note': {
        const cleanText = op.text.replace(/\r\n/g, '\n').trim();
        if (!cleanText) {
          results.push({ index, op: op.op, applied: false, detail: 'Empty note text' });
          break;
        }
        notes = assignStableNoteIds([...notes, { text: cleanText }]);
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'update_note': {
        const idx = findMatchingIndex(notes, op.noteId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching note found for id="${op.noteId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        const nextText = op.text.replace(/\r\n/g, '\n').trim();
        if (!nextText) {
          results.push({ index, op: op.op, applied: false, detail: 'Empty updated note text' });
          break;
        }
        notes[idx] = { ...notes[idx]!, text: nextText };
        notes = assignStableNoteIds(notes);
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'remove_note': {
        const idx = findMatchingIndex(notes, op.noteId, op.matchText);
        if (idx === -1) {
          results.push({
            index,
            op: op.op,
            applied: false,
            detail: `No matching note found for id="${op.noteId ?? ''}" matchText="${op.matchText ?? ''}"`,
          });
          break;
        }
        notes.splice(idx, 1);
        notes = assignStableNoteIds(notes);
        changedBoard = true;
        results.push({ index, op: op.op, applied: true });
        break;
      }

      case 'create_sub_board': {
        subBoardsToCreate.push({ index, op });
        break;
      }
    }
  }

  return {
    mode,
    goal,
    questions: assignStableQuestionIds(questions),
    todos: assignStableTodoIds(todos, {
      learningMode: mode === 'learning',
      splitInlineDetail: mode === 'learning',
    }),
    notes: assignStableNoteIds(notes),
    changedBoard,
    results,
    subBoardsToCreate,
  };
}

/**
 * Manages AI proposal queuing, selective/edited human acceptance,
 * direct-write execution with automatic snapshots, and 1-click Undo restoration.
 */
export class ProposalEngine {
  private readonly store: HybridStore;

  constructor(store: HybridStore) {
    this.store = store;
  }

  async submitUpdate(input: SubmitUpdateInput): Promise<SubmitUpdateResult> {
    await this.store.requireProject(input.projectId);

    const hasOnlyCreateSubBoard = input.operations.every((op) => op.op === 'create_sub_board');
    if (input.scope === 'sub' && !input.subBoardSlug && !hasOnlyCreateSubBoard) {
      throw new Error('Target subBoardSlug is required when scope is "sub"');
    }

    const writeMode = input.forceQueue
      ? 'proposal'
      : await this.store.getWriteMode(input.projectId, input.scope, input.subBoardSlug);

    if (writeMode === 'proposal') {
      const proposal: ProposalRecord = {
        id: generateId('prop'),
        projectId: input.projectId,
        scope: input.scope,
        subBoardSlug: input.scope === 'sub' ? input.subBoardSlug : undefined,
        summary: input.summary.trim(),
        operations: input.operations,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      await this.store.globalStore.addProposal(input.projectId, proposal);
      return {
        mode: 'queued_for_approval',
        proposal,
      };
    }

    // Direct-write mode: capture exact pre-write snapshot, then apply atomically
    const indexedOps = input.operations.map((op, index) => ({ index, op }));
    const hasBoardMutations = input.operations.some((op) => op.op !== 'create_sub_board');

    let snapshot: SnapshotRecord | null = null;
    let updatedBoard: BoardDocument | null = null;
    const allResults: AppliedOperationResult[] = [];
    const createdSubBoards: BoardDocument[] = [];

    if (hasBoardMutations) {
      const rawBefore = await this.store.readRawBoardFile(
        input.projectId,
        input.scope,
        input.subBoardSlug,
      );
      const currentBoard = await this.store.readBoard(
        input.projectId,
        input.scope,
        input.subBoardSlug,
      );
      const transform = applyOperationsInMemory(currentBoard, indexedOps);
      allResults.push(...transform.results);

      if (transform.changedBoard) {
        snapshot = await this.store.globalStore.saveSnapshot(input.projectId, {
          id: generateId('snap'),
          projectId: input.projectId,
          scope: input.scope,
          subBoardSlug: input.scope === 'sub' ? input.subBoardSlug : undefined,
          filePath: rawBefore.filePath,
          existedBefore: rawBefore.existed,
          previousContent: rawBefore.content,
          previousRevision: rawBefore.revision,
          summary: input.summary.trim(),
          createdAt: new Date().toISOString(),
        });

        const saveRes = await this.store.saveBoard({
          projectId: input.projectId,
          scope: input.scope,
          mode: transform.mode,
          subBoardSlug: input.subBoardSlug,
          title: currentBoard.title,
          goal: transform.goal,
          questions: transform.questions,
          todos: transform.todos,
          notes: transform.notes,
          extraSections: currentBoard.extraSections,
          forceOverwrite: true,
        });
        if (!saveRes.ok) {
          throw new Error('Unexpected conflict during direct write');
        }
        updatedBoard = saveRes.board;
      } else {
        updatedBoard = currentBoard;
      }

      for (const item of transform.subBoardsToCreate) {
        const created = await this.store.createSubBoard(input.projectId, {
          title: item.op.title,
          slug: item.op.slug,
          mode: item.op.mode,
          goal: item.op.goal,
          questions: item.op.questions,
          todos: item.op.todos,
          notes: item.op.notes,
        });
        createdSubBoards.push(created.board);
        allResults.push({
          index: item.index,
          op: 'create_sub_board',
          applied: true,
          detail: created.board.subBoardSlug,
        });
      }
    } else {
      for (const { index, op } of indexedOps) {
        if (op.op === 'create_sub_board') {
          const created = await this.store.createSubBoard(input.projectId, {
            title: op.title,
            slug: op.slug,
            mode: op.mode,
            goal: op.goal,
            questions: op.questions,
            todos: op.todos,
            notes: op.notes,
          });
          createdSubBoards.push(created.board);
          allResults.push({
            index,
            op: 'create_sub_board',
            applied: true,
            detail: created.board.subBoardSlug,
          });
        }
      }
    }

    allResults.sort((a, b) => a.index - b.index);

    return {
      mode: 'applied_directly',
      snapshot,
      board: updatedBoard,
      createdSubBoards,
      results: allResults,
    };
  }

  async resolveProposal(input: ResolveProposalInput): Promise<ResolveProposalResult> {
    const proposal = await this.store.globalStore.getProposal(input.projectId, input.proposalId);
    if (!proposal) {
      throw new Error(`Proposal not found: "${input.proposalId}"`);
    }
    if (proposal.status !== 'pending') {
      throw new Error(
        `Proposal "${input.proposalId}" is already resolved with status "${proposal.status}"`,
      );
    }

    if (input.decision === 'dismiss') {
      const updated = await this.store.globalStore.updateProposal(
        input.projectId,
        input.proposalId,
        (rec) => ({
          ...rec,
          status: 'dismissed',
          resolvedAt: new Date().toISOString(),
        }),
      );
      return {
        proposal: updated!,
        board: null,
        createdSubBoards: [],
        appliedResults: [],
      };
    }

    // Build selected operations list (supports accept-all, subset selection, and inline edits)
    let indexedOps: Array<{ index: number; op: ProposalOperation }>;
    if (input.selectedOps && input.selectedOps.length > 0) {
      const seen = new Set<number>();
      indexedOps = [];
      for (const sel of input.selectedOps) {
        if (sel.index < 0 || sel.index >= proposal.operations.length) {
          throw new Error(
            `Selected operation index ${sel.index} out of range (0..${proposal.operations.length - 1})`,
          );
        }
        if (seen.has(sel.index)) continue;
        seen.add(sel.index);
        indexedOps.push({
          index: sel.index,
          op: sel.override ?? proposal.operations[sel.index]!,
        });
      }
    } else if (input.selectedOps && input.selectedOps.length === 0) {
      throw new Error('At least one operation must be selected when accepting a proposal');
    } else {
      indexedOps = proposal.operations.map((op, index) => ({ index, op }));
    }

    const hasBoardMutations = indexedOps.some((entry) => entry.op.op !== 'create_sub_board');
    let updatedBoard: BoardDocument | null = null;
    const createdSubBoards: BoardDocument[] = [];
    const appliedResults: AppliedOperationResult[] = [];

    if (hasBoardMutations) {
      const currentBoard = await this.store.readBoard(
        input.projectId,
        proposal.scope,
        proposal.subBoardSlug,
      );
      const transform = applyOperationsInMemory(currentBoard, indexedOps);
      appliedResults.push(...transform.results);

      if (transform.changedBoard) {
        const saveRes = await this.store.saveBoard({
          projectId: input.projectId,
          scope: proposal.scope,
          mode: transform.mode,
          subBoardSlug: proposal.subBoardSlug,
          title: currentBoard.title,
          goal: transform.goal,
          questions: transform.questions,
          todos: transform.todos,
          notes: transform.notes,
          extraSections: currentBoard.extraSections,
          forceOverwrite: true,
        });
        if (!saveRes.ok) {
          throw new Error('Unexpected conflict while accepting proposal');
        }
        updatedBoard = saveRes.board;
      } else {
        updatedBoard = currentBoard;
      }

      for (const item of transform.subBoardsToCreate) {
        const created = await this.store.createSubBoard(input.projectId, {
          title: item.op.title,
          slug: item.op.slug,
          mode: item.op.mode,
          goal: item.op.goal,
          questions: item.op.questions,
          todos: item.op.todos,
          notes: item.op.notes,
        });
        createdSubBoards.push(created.board);
        appliedResults.push({
          index: item.index,
          op: 'create_sub_board',
          applied: true,
          detail: created.board.subBoardSlug,
        });
      }
    } else {
      for (const { index, op } of indexedOps) {
        if (op.op === 'create_sub_board') {
          const created = await this.store.createSubBoard(input.projectId, {
            title: op.title,
            slug: op.slug,
            mode: op.mode,
            goal: op.goal,
            questions: op.questions,
            todos: op.todos,
            notes: op.notes,
          });
          createdSubBoards.push(created.board);
          appliedResults.push({
            index,
            op: 'create_sub_board',
            applied: true,
            detail: created.board.subBoardSlug,
          });
        }
      }
    }

    appliedResults.sort((a, b) => a.index - b.index);
    const appliedIndexes = appliedResults.filter((r) => r.applied).map((r) => r.index);

    const updatedProposal = await this.store.globalStore.updateProposal(
      input.projectId,
      input.proposalId,
      (rec) => ({
        ...rec,
        status: 'accepted',
        resolvedAt: new Date().toISOString(),
        appliedOperationIndexes: appliedIndexes,
      }),
    );

    return {
      proposal: updatedProposal!,
      board: updatedBoard,
      createdSubBoards,
      appliedResults,
    };
  }

  async undoLastDirectWrite(input: UndoDirectWriteInput): Promise<UndoDirectWriteResult> {
    let targetSnapshot: SnapshotRecord | null = null;

    if (input.snapshotId) {
      targetSnapshot = await this.store.globalStore.getSnapshot(
        input.projectId,
        input.snapshotId,
      );
      if (!targetSnapshot) {
        throw new Error(`Snapshot not found: "${input.snapshotId}"`);
      }
      if (targetSnapshot.revertedAt) {
        throw new Error(`Snapshot "${input.snapshotId}" has already been reverted`);
      }
    } else {
      const candidates = await this.store.globalStore.listSnapshots(input.projectId, {
        scope: input.scope,
        subBoardSlug: input.scope === 'sub' ? input.subBoardSlug : undefined,
        includeReverted: false,
      });
      targetSnapshot = candidates[0] ?? null;
      if (!targetSnapshot) {
        throw new Error('No direct-write snapshot available to undo');
      }
    }

    const restoredBoard = await this.store.restoreRawBoardFile(
      input.projectId,
      targetSnapshot.scope,
      targetSnapshot.subBoardSlug,
      targetSnapshot.existedBefore,
      targetSnapshot.previousContent,
    );

    const revertedSnapshot = await this.store.globalStore.markSnapshotReverted(
      input.projectId,
      targetSnapshot.id,
    );

    return {
      snapshot: revertedSnapshot!,
      board: restoredBoard,
    };
  }
}
