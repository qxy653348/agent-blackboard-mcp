import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GLOBAL_PROJECT_ID, MAX_PROPOSAL_HISTORY, MAX_SNAPSHOTS_PER_BOARD } from '../src/shared/constants.js';
import { ContextResolver } from '../src/server/domain/context-resolver.js';
import { ProposalEngine } from '../src/server/domain/proposal-engine.js';
import { pathExists, pathToFileUri } from '../src/server/storage/atomic-fs.js';
import { HybridStore } from '../src/server/storage/hybrid-store.js';

describe('ContextResolver 4-level fallback chain', () => {
  let tmpRoot: string;
  let dataDir: string;
  let projA: string;
  let projB: string;
  let store: HybridStore;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-ctx-'));
    dataDir = path.join(tmpRoot, 'data');
    projA = path.join(tmpRoot, 'proj-a');
    projB = path.join(tmpRoot, 'proj-b');
    await fs.mkdir(projA, { recursive: true });
    await fs.mkdir(projB, { recursive: true });
    store = new HybridStore(dataDir);
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('follows explicit -> roots -> last-active -> default-project -> __global__ strictly', async () => {
    // 1. Empty state with no roots & no default project -> __global__ (never errors on {})
    const bareResolver = new ContextResolver(store);
    const rGlobal = await bareResolver.resolve({});
    expect(rGlobal.source).toBe('global');
    expect(rGlobal.project.projectId).toBe(GLOBAL_PROJECT_ID);

    // 2. CLI --default-project fallback when no real project active yet
    const defaultResolver = new ContextResolver(store, {
      defaultProjectPath: projA,
      listRootUris: async () => {
        throw new Error('Method not found (-32601)');
      },
    });
    const rDefault = await defaultResolver.resolve({});
    expect(rDefault.source).toBe('default-project');
    expect(rDefault.project.rootPath).toBe(path.resolve(projA));

    // 3. last-active remembered on subsequent empty calls
    const rLastActive = await bareResolver.resolve({});
    expect(rLastActive.source).toBe('last-active');
    expect(rLastActive.project.rootPath).toBe(path.resolve(projA));

    // 4. MCP roots/list takes priority over last-active
    const rootsResolver = new ContextResolver(store, {
      listRootUris: async () => [
        'https://not-a-file-uri.example',
        pathToFileUri(path.join(tmpRoot, 'non-existent-dir')),
        pathToFileUri(projB),
      ],
    });
    const rRoots = await rootsResolver.resolve({});
    expect(rRoots.source).toBe('roots');
    expect(rRoots.project.rootPath).toBe(path.resolve(projB));

    // 5. Explicit projectPath overrides roots/list
    const rExplicit = await rootsResolver.resolve({ projectPath: projA });
    expect(rExplicit.source).toBe('explicit');
    expect(rExplicit.project.rootPath).toBe(path.resolve(projA));

    // 6. If last-active directory is deleted on disk, gracefully falls back to __global__
    await fs.rm(projA, { recursive: true, force: true });
    const rFallback = await bareResolver.resolve({});
    expect(rFallback.source).toBe('global');
    expect(rFallback.project.projectId).toBe(GLOBAL_PROJECT_ID);
  });

  it('resolves sub-boards by query, conversationId binding, and activeSubBoardSlug', async () => {
    const proj = await store.ensureProject(projA);
    await store.createSubBoard(proj.projectId, {
      title: 'Dark Mode Fix',
      slug: 'dark-mode-fix',
      conversationId: 'conv-dark-1',
    });
    await store.createSubBoard(proj.projectId, {
      title: 'API Cleanup',
      slug: 'api-cleanup',
    });

    const resolver = new ContextResolver(store);

    // Defaults to most recently selected activeSubBoardSlug (api-cleanup)
    const rActive = await resolver.resolve({ projectId: proj.projectId });
    expect(rActive.subBoardSlug).toBe('api-cleanup');

    // Resolves via linked conversationId
    const rConv = await resolver.resolve({
      projectId: proj.projectId,
      conversationId: 'conv-dark-1',
    });
    expect(rConv.subBoardSlug).toBe('dark-mode-fix');

    // Resolves via fuzzy title query
    const rQuery = await resolver.resolve({
      projectId: proj.projectId,
      subBoard: 'dark mode',
    });
    expect(rQuery.subBoardSlug).toBe('dark-mode-fix');
    expect(rQuery.requestedSubBoardNotFound).toBe(false);

    // Reports missing explicit subBoard without throwing
    const rMissing = await resolver.resolve({
      projectId: proj.projectId,
      subBoard: 'does-not-exist',
    });
    expect(rMissing.subBoardSlug).toBeNull();
    expect(rMissing.requestedSubBoardNotFound).toBe(true);
  });
});

describe('ProposalEngine (approval queue, selective edit-accept, direct write + undo)', () => {
  let tmpRoot: string;
  let dataDir: string;
  let projectDir: string;
  let store: HybridStore;
  let engine: ProposalEngine;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-prop-'));
    dataDir = path.join(tmpRoot, 'data');
    projectDir = path.join(tmpRoot, 'repo');
    await fs.mkdir(projectDir, { recursive: true });
    store = new HybridStore(dataDir);
    engine = new ProposalEngine(store);
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('queues AI updates in proposal mode without modifying project .md, then applies accept/edit/dismiss cleanly', async () => {
    const proj = await store.ensureProject(projectDir);
    const initial = await store.saveBoard({
      projectId: proj.projectId,
      scope: 'project',
      title: 'Repo',
      goal: 'Original goal',
      todos: [
        { text: 'Build parser', done: false },
        { text: 'Old obsolete task', done: false },
      ],
      notes: [{ text: 'Keep zero deps' }],
      extraSections: [{ heading: '## References', rawContent: '- docs/PRD.md' }],
    });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    const beforeRaw = await fs.readFile(initial.board.filePath, 'utf8');

    // Submit proposal in default proposal mode
    const submitted = await engine.submitUpdate({
      projectId: proj.projectId,
      scope: 'project',
      summary: 'Update roadmap after architecture review',
      operations: [
        { op: 'set_goal', goal: 'Ship Phase 1 storage engine' },
        { op: 'toggle_todo', todoId: initial.board.todos[0]!.id, done: true },
        { op: 'remove_todo', matchText: 'obsolete' },
        { op: 'add_todo', text: 'Draft MCP server integration tests' },
        { op: 'update_note', matchText: 'zero deps', text: 'Zero runtime node_modules' },
        { op: 'add_note', text: 'Preserve unknown Markdown sections' },
        { op: 'create_sub_board', title: 'Phase 2 Server', todos: ['Wire McpServer tools'] },
      ],
    });

    expect(submitted.mode).toBe('queued_for_approval');
    if (submitted.mode !== 'queued_for_approval') return;

    // Crucial: disk .md MUST be 100% untouched before human approval
    expect(await fs.readFile(initial.board.filePath, 'utf8')).toBe(beforeRaw);

    // Selective accept + inline override of op #3 (edit before accept)
    const resolved = await engine.resolveProposal({
      projectId: proj.projectId,
      proposalId: submitted.proposal.id,
      decision: 'accept',
      selectedOps: [
        { index: 0 },
        { index: 1 },
        { index: 2 },
        { index: 3, override: { op: 'add_todo', text: 'Write full Phase 1 + 2 tests (edited)' } },
        { index: 4 },
        { index: 6 },
      ],
    });

    expect(resolved.proposal.status).toBe('accepted');
    expect(resolved.board?.goal).toBe('Ship Phase 1 storage engine');
    expect(resolved.board?.todos.map((t) => [t.done, t.text])).toEqual([
      [true, 'Build parser'],
      [false, 'Write full Phase 1 + 2 tests (edited)'],
    ]);
    // Op #5 (add_note) was intentionally unselected
    expect(resolved.board?.notes.map((n) => n.text)).toEqual(['Zero runtime node_modules']);
    // Custom extra section preserved
    expect(resolved.board?.extraSections).toEqual([
      { heading: '## References', rawContent: '- docs/PRD.md' },
    ]);
    // Sub-board created from op #6
    expect(resolved.createdSubBoards).toHaveLength(1);
    expect(resolved.createdSubBoards[0]?.subBoardSlug).toBe('phase-2-server');

    // Re-resolving already accepted proposal must throw
    await expect(
      engine.resolveProposal({
        projectId: proj.projectId,
        proposalId: submitted.proposal.id,
        decision: 'dismiss',
      }),
    ).rejects.toThrow(/already resolved/);

    // Dismiss flow leaves .md untouched
    const sub2 = await engine.submitUpdate({
      projectId: proj.projectId,
      scope: 'project',
      summary: 'Unwanted rewrite',
      operations: [{ op: 'set_goal', goal: 'Bad goal' }],
    });
    expect(sub2.mode).toBe('queued_for_approval');
    if (sub2.mode !== 'queued_for_approval') return;

    const dismissed = await engine.resolveProposal({
      projectId: proj.projectId,
      proposalId: sub2.proposal.id,
      decision: 'dismiss',
    });
    expect(dismissed.proposal.status).toBe('dismissed');
    expect((await store.readBoard(proj.projectId, 'project')).goal).toBe(
      'Ship Phase 1 storage engine',
    );
  });

  it('executes direct writes with snapshots and restores exact previous state on 1-click Undo', async () => {
    const proj = await store.ensureProject(projectDir);
    await store.setWriteMode(proj.projectId, 'project', 'direct');

    // Direct write #1 onto a brand-new board whose file does not exist yet
    const masterPath = store.getMasterBoardPath(proj);
    expect(await pathExists(masterPath)).toBe(false);

    const w1 = await engine.submitUpdate({
      projectId: proj.projectId,
      scope: 'project',
      summary: 'Bootstrap master board',
      operations: [
        { op: 'set_goal', goal: 'Goal v1' },
        { op: 'add_todo', text: 'Task 1' },
      ],
    });
    expect(w1.mode).toBe('applied_directly');
    if (w1.mode !== 'applied_directly') return;
    expect(w1.snapshot?.existedBefore).toBe(false);
    expect(await pathExists(masterPath)).toBe(true);

    // Hand-add custom formatting/section before direct write #2
    const handFormatted =
      '# repo\n\n## Goal\nGoal v1\n\n## TODO\n- [ ] Task 1\n\n## Notes\n\n## Custom\nExact raw text!\n';
    await fs.writeFile(masterPath, handFormatted, 'utf8');

    // Direct write #2
    const w2 = await engine.submitUpdate({
      projectId: proj.projectId,
      scope: 'project',
      summary: 'Update goal to v2',
      operations: [
        { op: 'set_goal', goal: 'Goal v2' },
        { op: 'update_todo', matchText: 'Task 1', text: 'Task 1 updated' },
        { op: 'add_note', text: 'Note added by AI' },
      ],
    });
    expect(w2.mode).toBe('applied_directly');
    expect((await store.readBoard(proj.projectId, 'project')).goal).toBe('Goal v2');

    // Undo #1 -> restores exact byte-for-byte handFormatted content before write #2
    const undo1 = await engine.undoLastDirectWrite({
      projectId: proj.projectId,
      scope: 'project',
    });
    expect(await fs.readFile(masterPath, 'utf8')).toBe(handFormatted);
    expect(undo1.board.goal).toBe('Goal v1');

    // Undo #2 -> restores pre-write #1 state (file did not exist -> removed cleanly!)
    await engine.undoLastDirectWrite({
      projectId: proj.projectId,
      scope: 'project',
    });
    expect(await pathExists(masterPath)).toBe(false);

    // Undo #3 -> no snapshots left
    await expect(
      engine.undoLastDirectWrite({
        projectId: proj.projectId,
        scope: 'project',
      }),
    ).rejects.toThrow(/No direct-write snapshot/);
  });

  it('prunes proposal history beyond 50 while preserving pending proposals, and caps snapshots at 10 per board', async () => {
    const proj = await store.ensureProject(projectDir);

    // Create 55 proposals: first 3 stay pending, remaining 52 get dismissed
    const pendingIds: string[] = [];
    for (let i = 0; i < MAX_PROPOSAL_HISTORY + 5; i++) {
      const res = await engine.submitUpdate({
        projectId: proj.projectId,
        scope: 'project',
        summary: `Proposal #${i}`,
        operations: [{ op: 'add_note', text: `Note ${i}` }],
      });
      if (res.mode !== 'queued_for_approval') throw new Error('Expected proposal mode');
      if (i < 3) {
        pendingIds.push(res.proposal.id);
      } else {
        await engine.resolveProposal({
          projectId: proj.projectId,
          proposalId: res.proposal.id,
          decision: 'dismiss',
        });
      }
    }

    const allProposals = await store.globalStore.listProposals(proj.projectId);
    expect(allProposals.length).toBe(MAX_PROPOSAL_HISTORY);
    const remainingPending = allProposals.filter((p) => p.status === 'pending').map((p) => p.id);
    for (const id of pendingIds) {
      expect(remainingPending).toContain(id);
    }

    // Test snapshot cap (MAX_SNAPSHOTS_PER_BOARD = 10)
    await store.setWriteMode(proj.projectId, 'project', 'direct');
    for (let i = 0; i < MAX_SNAPSHOTS_PER_BOARD + 4; i++) {
      await engine.submitUpdate({
        projectId: proj.projectId,
        scope: 'project',
        summary: `Direct write #${i}`,
        operations: [{ op: 'set_goal', goal: `Goal ${i}` }],
      });
    }

    const snapshots = await store.globalStore.listSnapshots(proj.projectId, {
      scope: 'project',
      includeReverted: true,
    });
    expect(snapshots.length).toBe(MAX_SNAPSHOTS_PER_BOARD);
  });

  it('covers accept-all, remove_note, missing targets, sub-board direct-write + explicit snapshotId undo, and create_sub_board-only flows', async () => {
    const proj = await store.ensureProject(projectDir);
    const { board: sub } = await store.createSubBoard(proj.projectId, {
      title: 'Feature Sub',
      slug: 'feature-sub',
      todos: ['Keep me'],
      notes: ['Drop me', 'Stay note'],
    });

    // Proposal with accept-all (no selectedOps), remove_note, and non-matching targets
    const queued = await engine.submitUpdate({
      projectId: proj.projectId,
      scope: 'sub',
      subBoardSlug: 'feature-sub',
      summary: 'Clean up notes and test missing matches',
      operations: [
        { op: 'remove_note', noteId: sub.notes[0]!.id },
        { op: 'toggle_todo', matchText: 'non-existent-todo', done: true },
        { op: 'update_todo', matchText: 'non-existent-todo', text: 'nope' },
        { op: 'remove_todo', matchText: 'non-existent-todo' },
        { op: 'update_note', matchText: 'non-existent-note', text: 'nope' },
        { op: 'remove_note', matchText: 'non-existent-note' },
      ],
    });
    expect(queued.mode).toBe('queued_for_approval');
    if (queued.mode !== 'queued_for_approval') return;

    // Validation errors on invalid resolve inputs
    await expect(
      engine.resolveProposal({
        projectId: proj.projectId,
        proposalId: 'prop_missing',
        decision: 'accept',
      }),
    ).rejects.toThrow(/not found/);
    await expect(
      engine.resolveProposal({
        projectId: proj.projectId,
        proposalId: queued.proposal.id,
        decision: 'accept',
        selectedOps: [],
      }),
    ).rejects.toThrow(/At least one operation/);
    await expect(
      engine.resolveProposal({
        projectId: proj.projectId,
        proposalId: queued.proposal.id,
        decision: 'accept',
        selectedOps: [{ index: 99 }],
      }),
    ).rejects.toThrow(/out of range/);

    // Accept all (omitting selectedOps)
    const accepted = await engine.resolveProposal({
      projectId: proj.projectId,
      proposalId: queued.proposal.id,
      decision: 'accept',
    });
    expect(accepted.board?.notes.map((n) => n.text)).toEqual(['Stay note']);
    expect(accepted.appliedResults.filter((r) => !r.applied)).toHaveLength(5);

    // Proposal containing ONLY create_sub_board (proposal mode -> accept)
    const onlyCreateProp = await engine.submitUpdate({
      projectId: proj.projectId,
      scope: 'project',
      summary: 'Create standalone sub-board',
      operations: [{ op: 'create_sub_board', title: 'Standalone Board', goal: 'Focus' }],
    });
    if (onlyCreateProp.mode !== 'queued_for_approval') throw new Error('expected queued');
    const createdAccepted = await engine.resolveProposal({
      projectId: proj.projectId,
      proposalId: onlyCreateProp.proposal.id,
      decision: 'accept',
    });
    expect(createdAccepted.createdSubBoards).toHaveLength(1);

    // Direct write containing ONLY create_sub_board + direct write on sub-board with explicit snapshotId undo
    await store.setWriteMode(proj.projectId, 'project', 'direct');
    const directOnlyCreate = await engine.submitUpdate({
      projectId: proj.projectId,
      scope: 'project',
      summary: 'Direct create sub-board',
      operations: [{ op: 'create_sub_board', title: 'Direct Created', slug: 'direct-created' }],
    });
    expect(directOnlyCreate.mode).toBe('applied_directly');
    if (directOnlyCreate.mode === 'applied_directly') {
      expect(directOnlyCreate.createdSubBoards[0]?.subBoardSlug).toBe('direct-created');
    }

    await store.setWriteMode(proj.projectId, 'sub', 'direct', 'feature-sub');
    const directSub = await engine.submitUpdate({
      projectId: proj.projectId,
      scope: 'sub',
      subBoardSlug: 'feature-sub',
      summary: 'Direct sub edit',
      operations: [{ op: 'set_goal', goal: 'Direct sub goal' }],
    });
    expect(directSub.mode).toBe('applied_directly');
    if (directSub.mode !== 'applied_directly' || !directSub.snapshot) return;

    const undone = await engine.undoLastDirectWrite({
      projectId: proj.projectId,
      scope: 'sub',
      subBoardSlug: 'feature-sub',
      snapshotId: directSub.snapshot.id,
    });
    expect(undone.board.goal).toBe('');

    // Re-undoing same snapshotId must throw
    await expect(
      engine.undoLastDirectWrite({
        projectId: proj.projectId,
        scope: 'sub',
        subBoardSlug: 'feature-sub',
        snapshotId: directSub.snapshot.id,
      }),
    ).rejects.toThrow(/already been reverted/);
    await expect(
      engine.undoLastDirectWrite({
        projectId: proj.projectId,
        scope: 'sub',
        subBoardSlug: 'feature-sub',
        snapshotId: 'snap_missing',
      }),
    ).rejects.toThrow(/not found/);
  });
});
