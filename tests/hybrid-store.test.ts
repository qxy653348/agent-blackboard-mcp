import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GLOBAL_PROJECT_ID } from '../src/shared/constants.js';
import { EMPTY_FILE_REVISION, pathExists } from '../src/server/storage/atomic-fs.js';
import { HybridStore } from '../src/server/storage/hybrid-store.js';

describe('HybridStore', () => {
  let tmpRoot: string;
  let dataDir: string;
  let projectDir: string;
  let store: HybridStore;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-hybrid-'));
    dataDir = path.join(tmpRoot, 'global-data');
    projectDir = path.join(tmpRoot, 'my-repo');
    await fs.mkdir(projectDir, { recursive: true });
    store = new HybridStore(dataDir);
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('keeps built-in __global__ scratchpad protected and leaves untouched repos clean until first save', async () => {
    const globalProj = await store.ensureProject(null);
    expect(globalProj.projectId).toBe(GLOBAL_PROJECT_ID);
    expect(globalProj.storageMode).toBe('global-only');

    await expect(store.removeProject(GLOBAL_PROJECT_ID)).rejects.toThrow();
    await expect(store.switchStorageMode(GLOBAL_PROJECT_ID, 'hybrid')).rejects.toThrow();

    const proj = await store.ensureProject(projectDir);
    expect(proj.storageMode).toBe('hybrid');

    // Reading before any edit must NOT dirty the user's repo with .blackboard/
    const emptyMaster = await store.readBoard(proj.projectId, 'project');
    expect(emptyMaster.revision).toBe(EMPTY_FILE_REVISION);
    expect(await pathExists(path.join(projectDir, '.blackboard'))).toBe(false);

    // First save writes pure Markdown into .blackboard/project.md with zero JSON files inside repo
    const saved = await store.saveBoard({
      projectId: proj.projectId,
      scope: 'project',
      title: 'My Repo',
      goal: 'Ship hybrid store',
      todos: [{ text: 'Write tests', done: false }],
      notes: [{ text: 'No JSON inside .blackboard' }],
      expectedRevision: emptyMaster.revision,
    });
    expect(saved.ok).toBe(true);

    const bbEntries = await fs.readdir(path.join(projectDir, '.blackboard'));
    expect(bbEntries).toEqual(['project.md']);
  });

  it('detects external edit conflicts via revision and preserves extra custom Markdown sections', async () => {
    const proj = await store.ensureProject(projectDir);
    const v1 = await store.saveBoard({
      projectId: proj.projectId,
      scope: 'project',
      title: 'My Repo',
      goal: 'Initial goal',
      todos: [{ text: 'Step 1', done: false }],
      notes: [],
    });
    expect(v1.ok).toBe(true);
    if (!v1.ok) return;

    // External editor adds a TODO and a custom ## Links section directly on disk
    const externalMd = [
      '# My Repo',
      '',
      '## Goal',
      'Initial goal',
      '',
      '## TODO',
      '- [ ] Step 1',
      '- [ ] Hand-written external TODO',
      '',
      '## Notes',
      '',
      '## Links',
      '- https://example.com/spec',
      '',
    ].join('\n');
    await fs.writeFile(v1.board.filePath, externalMd, 'utf8');

    // Stale UI save with v1 revision must return structured CONFLICT with latest diskBoard
    const conflict = await store.saveBoard({
      projectId: proj.projectId,
      scope: 'project',
      title: 'My Repo',
      goal: 'Stale UI edit',
      todos: [{ text: 'Step 1', done: true }],
      notes: [],
      expectedRevision: v1.board.revision,
    });
    expect(conflict.ok).toBe(false);
    if (conflict.ok) return;

    expect(conflict.code).toBe('CONFLICT');
    expect(conflict.diskBoard.todos).toHaveLength(2);
    expect(conflict.diskBoard.extraSections).toEqual([
      { heading: '## Links', rawContent: '- https://example.com/spec' },
    ]);

    // Saving with refreshed revision (without passing extraSections) must preserve ## Links
    const merged = await store.saveBoard({
      projectId: proj.projectId,
      scope: 'project',
      title: 'My Repo',
      goal: 'Merged goal',
      todos: conflict.diskBoard.todos.map((t, i) => (i === 0 ? { ...t, done: true } : t)),
      notes: [{ text: 'Kept custom sections' }],
      expectedRevision: conflict.diskRevision,
    });
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;

    expect(merged.board.extraSections).toEqual([
      { heading: '## Links', rawContent: '- https://example.com/spec' },
    ]);
    const rawDisk = await fs.readFile(merged.board.filePath, 'utf8');
    expect(rawDisk).toContain('## Links\n- https://example.com/spec');
  });

  it('supports Chinese sub-board slugs, lifecycle ops, conversation links, external discovery, and TODO promotion', async () => {
    const proj = await store.ensureProject(projectDir);

    const { board: sub1 } = await store.createSubBoard(proj.projectId, {
      title: '重构 登录鉴权',
      goal: '切换为无状态令牌',
      todos: ['抽取 token 校验中间件', '补齐单测'],
      notes: ['不要修改旧版回调路径'],
      conversationId: 'conv-auth-1',
    });

    expect(sub1.subBoardSlug).toBe('重构-登录鉴权');
    expect(await pathExists(path.join(projectDir, '.blackboard', 'boards', '重构-登录鉴权.md'))).toBe(
      true,
    );

    // Duplicate auto-generated slug appends -2 automatically
    const { board: sub2 } = await store.createSubBoard(proj.projectId, {
      title: '重构 登录鉴权',
    });
    expect(sub2.subBoardSlug).toBe('重构-登录鉴权-2');

    // Query & conversation lookup
    expect(await store.findSubBoardByConversationId(proj.projectId, 'conv-auth-1')).toBe(
      '重构-登录鉴权',
    );
    expect(await store.findSubBoardByQuery(proj.projectId, '登录鉴权')).toBe('重构-登录鉴权');

    // External sub-board dropped directly on disk is discovered automatically
    await fs.writeFile(
      path.join(projectDir, '.blackboard', 'boards', 'external-debug.md'),
      '# External Debug\n\n## TODO\n- [ ] Check trace\n',
      'utf8',
    );

    const listed = await store.listSubBoards(proj.projectId);
    expect(listed.map((s) => s.slug)).toContain('external-debug');

    // Pin, reorder, rename, archive/restore
    await store.setSubBoardPinned(proj.projectId, 'external-debug', true);
    await store.reorderSubBoards(proj.projectId, ['重构-登录鉴权-2', '重构-登录鉴权']);
    const afterPin = await store.listSubBoards(proj.projectId);
    expect(afterPin[0]?.slug).toBe('external-debug');

    await store.renameSubBoard(proj.projectId, 'external-debug', '外部调试看板');
    expect((await store.readBoard(proj.projectId, 'sub', 'external-debug')).title).toBe(
      '外部调试看板',
    );

    await store.setSubBoardStatus(proj.projectId, '重构-登录鉴权-2', 'archived');
    expect((await store.listSubBoards(proj.projectId)).map((s) => s.slug)).not.toContain(
      '重构-登录鉴权-2',
    );
    expect(
      (await store.listSubBoards(proj.projectId, { includeArchived: true })).map((s) => s.slug),
    ).toContain('重构-登录鉴权-2');

    // Promote TODO from sub-board to master board
    const promoted = await store.promoteTodoToMaster(
      proj.projectId,
      '重构-登录鉴权',
      sub1.todos[0]!.id,
      { removeFromSub: true },
    );
    expect(promoted.masterBoard.todos.map((t) => t.text)).toContain('抽取 token 校验中间件');
    expect(promoted.subBoard.todos).toHaveLength(1);

    // Unlink conversation & delete sub-board
    await store.unlinkConversation(proj.projectId, '重构-登录鉴权', 'conv-auth-1');
    expect(await store.findSubBoardByConversationId(proj.projectId, 'conv-auth-1')).toBeNull();
    expect(await store.deleteSubBoard(proj.projectId, 'external-debug')).toBe(true);
    expect(await pathExists(path.join(projectDir, '.blackboard', 'boards', 'external-debug.md'))).toBe(
      false,
    );
  });

  it('migrates boards losslessly between hybrid and global-only storage modes', async () => {
    const proj = await store.ensureProject(projectDir);
    await store.saveBoard({
      projectId: proj.projectId,
      scope: 'project',
      title: 'Migrate Me',
      goal: 'Master goal',
      todos: [{ text: 'Master task', done: false }],
      notes: [],
    });
    await store.createSubBoard(proj.projectId, {
      title: 'Sub One',
      slug: 'sub-one',
      todos: ['Sub task'],
    });

    const switchedGlobal = await store.switchStorageMode(proj.projectId, 'global-only');
    expect(switchedGlobal.storageMode).toBe('global-only');

    const globalMaster = await store.readBoard(proj.projectId, 'project');
    expect(globalMaster.filePath.startsWith(dataDir)).toBe(true);
    expect(globalMaster.goal).toBe('Master goal');

    const globalSub = await store.readBoard(proj.projectId, 'sub', 'sub-one');
    expect(globalSub.filePath.startsWith(dataDir)).toBe(true);
    expect(globalSub.todos[0]?.text).toBe('Sub task');

    // Edit in global-only, then migrate back to hybrid
    await store.saveBoard({
      projectId: proj.projectId,
      scope: 'project',
      title: 'Migrate Me',
      goal: 'Updated in global-only',
      todos: [{ text: 'Master task', done: true }],
      notes: [],
      forceOverwrite: true,
    });

    const switchedHybrid = await store.switchStorageMode(proj.projectId, 'hybrid');
    expect(switchedHybrid.storageMode).toBe('hybrid');
    const backMaster = await store.readBoard(proj.projectId, 'project');
    expect(backMaster.filePath.startsWith(projectDir)).toBe(true);
    expect(backMaster.goal).toBe('Updated in global-only');
  });

  it('handles concurrent saves and sub-board writes without corruption or leftover .tmp files', async () => {
    const proj = await store.ensureProject(projectDir);

    const writes = Array.from({ length: 12 }, (_, idx) =>
      store.saveBoard({
        projectId: proj.projectId,
        scope: 'project',
        title: 'Concurrent Repo',
        goal: `Revision ${idx}`,
        todos: [{ text: `Task ${idx}`, done: idx % 2 === 0 }],
        notes: [{ text: `Note ${idx}` }],
        forceOverwrite: true,
      }),
    );

    const results = await Promise.all(writes);
    expect(results.every((r) => r.ok)).toBe(true);

    const finalBoard = await store.readBoard(proj.projectId, 'project');
    expect(finalBoard.title).toBe('Concurrent Repo');
    expect(finalBoard.todos).toHaveLength(1);

    const entries = await fs.readdir(path.join(projectDir, '.blackboard'));
    expect(entries.filter((e) => e.endsWith('.tmp'))).toEqual([]);

    const projects = await store.listProjects();
    expect(projects.some((p) => p.projectId === proj.projectId)).toBe(true);
  });

  it('covers project rename/remove, git-exclude, UI prefs, write modes, selectSubBoard, and external sub-board deletion', async () => {
    await fs.mkdir(path.join(projectDir, '.git', 'info'), { recursive: true });
    const proj = await store.ensureProject(projectDir);

    const renamed = await store.renameProject(proj.projectId, 'Renamed Repo');
    expect(renamed.name).toBe('Renamed Repo');

    const gitRes = await store.setGitExcluded(proj.projectId, true);
    expect(gitRes.gitRepo).toBe(true);
    expect(gitRes.excluded).toBe(true);

    const prefs = await store.updateUiPrefs(proj.projectId, {
      completedExpanded: true,
      masterGoalExpanded: true,
    });
    expect(prefs).toEqual({
      notesExpanded: true,
      completedExpanded: true,
      masterGoalExpanded: true,
    });

    const { board: sub } = await store.createSubBoard(proj.projectId, {
      title: 'Auth Task',
      slug: 'auth-task',
    });
    // Duplicate explicit slug must throw
    await expect(
      store.createSubBoard(proj.projectId, { title: 'Dup', slug: 'auth-task' }),
    ).rejects.toThrow(/already exists/);

    await store.linkConversation(proj.projectId, 'auth-task', 'conv-99');
    expect(await store.findSubBoardByConversationId(proj.projectId, 'conv-99')).toBe('auth-task');

    await store.setWriteMode(proj.projectId, 'sub', 'direct', 'auth-task');
    expect(await store.getWriteMode(proj.projectId, 'sub', 'auth-task')).toBe('direct');

    await store.selectSubBoard(proj.projectId, 'auth-task');
    await store.selectSubBoard(proj.projectId, null);
    await expect(store.selectSubBoard(proj.projectId, 'missing-slug')).rejects.toThrow(/not found/);
    await expect(
      store.promoteTodoToMaster(proj.projectId, 'auth-task', 't_nonexistent'),
    ).rejects.toThrow(/not found/);

    // External deletion of sub-board file cleans up meta on discoverSubBoards
    await fs.unlink(sub.filePath);
    const afterExternalDelete = await store.discoverSubBoards(proj.projectId);
    expect(afterExternalDelete.subBoards['auth-task']).toBeUndefined();

    // Remove project resets lastActiveProjectId to __global__
    expect(await store.removeProject(proj.projectId)).toBe(true);
    expect(await store.removeProject(proj.projectId)).toBe(false);
    const idx = await store.globalStore.getIndex();
    expect(idx.lastActiveProjectId).toBe(GLOBAL_PROJECT_ID);
  });
});
