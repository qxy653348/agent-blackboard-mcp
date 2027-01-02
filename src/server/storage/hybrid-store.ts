import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BLACKBOARD_DIR_NAME,
  GLOBAL_PROJECT_ID,
  MASTER_BOARD_FILENAME,
  SUB_BOARDS_DIR_NAME,
} from '../../shared/constants.js';
import { isValidSubBoardSlug, slugifySubBoardTitle } from '../../shared/schemas.js';
import type {
  BoardDocument,
  BoardMode,
  BoardScope,
  ConceptMastery,
  ExtraMarkdownSection,
  NoteItem,
  ProjectMeta,
  ProjectRegistryEntry,
  ProjectSummary,
  QuestionItem,
  SaveBoardResult,
  StorageMode,
  SubBoardMeta,
  SubBoardStatus,
  SubBoardSummary,
  TodoItem,
  UiPreferences,
  WriteMode,
} from '../../shared/types.js';
import {
  assertPathInsideDir,
  assertValidSlug,
  atomicWriteFile,
  computeProjectId,
  computeRevision,
  EMPTY_FILE_REVISION,
  KeyedAsyncLock,
  normalizeFsPath,
  pathExists,
  readTextFileIfExists,
  removeFileIfExists,
} from './atomic-fs.js';
import { isBlackboardGitExcluded, setBlackboardGitExcluded } from './git-exclude.js';
import { GlobalStore } from './global-store.js';
import {
  assignStableNoteIds,
  assignStableQuestionIds,
  assignStableTodoIds,
  getEffectiveTodoMastery,
  parseBoardMarkdown,
  serializeBoardMarkdown,
} from './markdown-codec.js';

export interface SaveBoardInput {
  projectId: string;
  scope: BoardScope;
  mode?: BoardMode;
  subBoardSlug?: string;
  title: string;
  goal: string;
  questions?: Array<{ id?: string; text: string; resolved: boolean }>;
  todos: Array<{
    id?: string;
    text: string;
    done: boolean;
    mastery?: ConceptMastery;
    detail?: string;
  }>;
  notes: Array<{ id?: string; text: string }>;
  extraSections?: ExtraMarkdownSection[];
  expectedRevision?: string;
  forceOverwrite?: boolean;
}

export interface CreateSubBoardInput {
  title: string;
  slug?: string;
  mode?: BoardMode;
  goal?: string;
  questions?: string[];
  todos?: string[];
  notes?: string[];
  conversationId?: string;
}

export interface RawBoardFileState {
  filePath: string;
  existed: boolean;
  content: string;
  revision: string;
}

export interface EnsureProjectOptions {
  name?: string;
  storageMode?: StorageMode;
  masterMode?: BoardMode;
  setActive?: boolean;
}

/**
 * Coordinates hybrid storage:
 * - Pure human-readable Markdown inside `<project>/.blackboard/` (or `<dataDir>/global-boards/<id>/` in global-only mode)
 * - Structured metadata, proposal queues, and direct-write undo snapshots inside GlobalStore.
 */
export class HybridStore {
  public readonly globalStore: GlobalStore;
  private readonly fileLock = new KeyedAsyncLock();

  constructor(globalStoreOrDataDir?: GlobalStore | string) {
    this.globalStore =
      globalStoreOrDataDir instanceof GlobalStore
        ? globalStoreOrDataDir
        : new GlobalStore(globalStoreOrDataDir);
  }

  getBoardBaseDir(project: ProjectRegistryEntry): string {
    if (
      project.projectId === GLOBAL_PROJECT_ID ||
      project.storageMode === 'global-only' ||
      !project.rootPath
    ) {
      return this.globalStore.getGlobalBoardsDir(project.projectId);
    }
    return path.join(project.rootPath, BLACKBOARD_DIR_NAME);
  }

  getMasterBoardPath(project: ProjectRegistryEntry): string {
    const baseDir = this.getBoardBaseDir(project);
    return assertPathInsideDir(path.join(baseDir, MASTER_BOARD_FILENAME), baseDir);
  }

  getSubBoardsDir(project: ProjectRegistryEntry): string {
    const baseDir = this.getBoardBaseDir(project);
    return assertPathInsideDir(path.join(baseDir, SUB_BOARDS_DIR_NAME), baseDir);
  }

  getSubBoardPath(project: ProjectRegistryEntry, slug: string): string {
    const safeSlug = assertValidSlug(slug);
    const dir = this.getSubBoardsDir(project);
    return assertPathInsideDir(path.join(dir, `${safeSlug}.md`), dir);
  }

  resolveBoardFilePath(
    project: ProjectRegistryEntry,
    scope: BoardScope,
    subBoardSlug?: string,
  ): string {
    if (scope === 'project') {
      return this.getMasterBoardPath(project);
    }
    if (!subBoardSlug) {
      throw new Error('subBoardSlug is required when scope is "sub"');
    }
    return this.getSubBoardPath(project, subBoardSlug);
  }

  // --- Project Registry & Lifecycle ---

  async ensureProject(
    rootPathOrNull: string | null,
    options?: EnsureProjectOptions,
  ): Promise<ProjectRegistryEntry> {
    const now = new Date().toISOString();
    const setActive = options?.setActive ?? true;

    if (!rootPathOrNull || rootPathOrNull === GLOBAL_PROJECT_ID) {
      return this.globalStore.updateIndex((index) => {
        const entry = index.projects[GLOBAL_PROJECT_ID]!;
        entry.lastOpenedAt = now;
        if (setActive) {
          index.lastActiveProjectId = GLOBAL_PROJECT_ID;
        }
        return { ...entry };
      });
    }

    const normalizedRoot = normalizeFsPath(rootPathOrNull);
    const projectId = computeProjectId(normalizedRoot);
    const inferredName = path.basename(normalizedRoot) || normalizedRoot;
    const gitExcluded = await isBlackboardGitExcluded(normalizedRoot);

    const entry = await this.globalStore.updateIndex((index) => {
      const existing = index.projects[projectId];
      if (existing) {
        existing.rootPath = normalizedRoot;
        existing.gitExcluded = gitExcluded;
        existing.lastOpenedAt = now;
        if (options?.name) {
          existing.name = options.name.trim() || existing.name;
        }
        if (setActive) {
          index.lastActiveProjectId = projectId;
        }
        return { ...existing };
      }

      const created: ProjectRegistryEntry = {
        projectId,
        name: options?.name?.trim() || inferredName,
        rootPath: normalizedRoot,
        storageMode: options?.storageMode ?? 'hybrid',
        gitExcluded,
        createdAt: now,
        lastOpenedAt: now,
      };
      index.projects[projectId] = created;
      if (setActive) {
        index.lastActiveProjectId = projectId;
      }
      return { ...created };
    });

    if (options?.masterMode) {
      await this.globalStore.updateProjectMeta(projectId, (meta) => {
        meta.masterMode = options.masterMode;
      });
    }

    return entry;
  }

  async getProject(projectId: string): Promise<ProjectRegistryEntry | null> {
    const index = await this.globalStore.getIndex();
    const entry = index.projects[projectId];
    return entry ? { ...entry } : null;
  }

  async requireProject(projectId: string): Promise<ProjectRegistryEntry> {
    const project = await this.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: "${projectId}"`);
    }
    return project;
  }

  async setActiveProject(projectId: string): Promise<ProjectRegistryEntry> {
    const now = new Date().toISOString();
    return this.globalStore.updateIndex((index) => {
      const entry = index.projects[projectId];
      if (!entry) {
        throw new Error(`Project not found: "${projectId}"`);
      }
      entry.lastOpenedAt = now;
      index.lastActiveProjectId = projectId;
      return { ...entry };
    });
  }

  async renameProject(projectId: string, newName: string): Promise<ProjectRegistryEntry> {
    const clean = newName.trim();
    if (!clean) {
      throw new Error('Project name cannot be empty');
    }
    return this.globalStore.updateIndex((index) => {
      const entry = index.projects[projectId];
      if (!entry) {
        throw new Error(`Project not found: "${projectId}"`);
      }
      entry.name = clean;
      return { ...entry };
    });
  }

  async removeProject(projectId: string): Promise<boolean> {
    if (projectId === GLOBAL_PROJECT_ID) {
      throw new Error('Cannot remove the built-in Global Scratchpad project');
    }
    return this.globalStore.updateIndex((index) => {
      if (!index.projects[projectId]) return false;
      delete index.projects[projectId];
      if (index.lastActiveProjectId === projectId) {
        index.lastActiveProjectId = GLOBAL_PROJECT_ID;
      }
      return true;
    });
  }

  /**
   * Switches a project between `hybrid` (.blackboard/ in repo) and `global-only`
   * (zero-footprint global data dir), migrating existing Markdown boards losslessly.
   */
  async switchStorageMode(
    projectId: string,
    targetMode: StorageMode,
  ): Promise<ProjectRegistryEntry> {
    const project = await this.requireProject(projectId);
    if (projectId === GLOBAL_PROJECT_ID && targetMode === 'hybrid') {
      throw new Error('Built-in Global Scratchpad only supports global-only storage mode');
    }
    if (targetMode === 'hybrid' && !project.rootPath) {
      throw new Error('Cannot enable hybrid storage mode for a project without a rootPath');
    }
    if (project.storageMode === targetMode) {
      return project;
    }

    const oldMasterPath = this.getMasterBoardPath(project);
    const oldSubDir = this.getSubBoardsDir(project);

    const updatedPreview: ProjectRegistryEntry = {
      ...project,
      storageMode: targetMode,
    };
    const newMasterPath = this.getMasterBoardPath(updatedPreview);
    const newSubDir = this.getSubBoardsDir(updatedPreview);

    // Copy master board if it exists at source and target doesn't already have newer content
    const masterRaw = await readTextFileIfExists(oldMasterPath);
    if (masterRaw !== null) {
      await atomicWriteFile(newMasterPath, masterRaw);
    }

    // Copy all sub-boards
    const slugs = await this.scanSubBoardSlugsInDir(oldSubDir);
    for (const slug of slugs) {
      const src = assertPathInsideDir(path.join(oldSubDir, `${slug}.md`), oldSubDir);
      const dst = assertPathInsideDir(path.join(newSubDir, `${slug}.md`), newSubDir);
      const raw = await readTextFileIfExists(src);
      if (raw !== null) {
        await atomicWriteFile(dst, raw);
      }
    }

    return this.globalStore.updateIndex((index) => {
      const entry = index.projects[projectId]!;
      entry.storageMode = targetMode;
      return { ...entry };
    });
  }

  async setGitExcluded(
    projectId: string,
    excluded: boolean,
  ): Promise<{ project: ProjectRegistryEntry; gitRepo: boolean; excluded: boolean }> {
    const project = await this.requireProject(projectId);
    if (!project.rootPath) {
      return { project, gitRepo: false, excluded: false };
    }
    const result = await setBlackboardGitExcluded(project.rootPath, excluded);
    const updated = await this.globalStore.updateIndex((index) => {
      const entry = index.projects[projectId]!;
      entry.gitExcluded = result.excluded;
      return { ...entry };
    });
    return { project: updated, gitRepo: result.gitRepo, excluded: result.excluded };
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const index = await this.globalStore.getIndex();
    const summaries: ProjectSummary[] = [];

    for (const entry of Object.values(index.projects)) {
      const master = await this.readBoard(entry.projectId, 'project');
      const subBoards = await this.listSubBoards(entry.projectId, { includeArchived: false });
      const pendingProposals = await this.globalStore.listProposals(entry.projectId, {
        status: 'pending',
      });

      const masterOpenTodos = master.todos.filter((t) => !t.done).length;
      const masterOpenQuestions = master.questions.filter((q) => !q.resolved).length;
      const masterFuzzy = master.todos.filter(
        (t) => getEffectiveTodoMastery(t) === 'fuzzy',
      ).length;

      const subOpenTodos = subBoards.reduce((sum, sb) => sum + (sb.todoTotal - sb.todoDone), 0);
      const subOpenQuestions = subBoards.reduce((sum, sb) => sum + sb.openQuestionCount, 0);
      const subFuzzy = subBoards.reduce((sum, sb) => sum + sb.fuzzyCount, 0);

      summaries.push({
        projectId: entry.projectId,
        name: entry.name,
        rootPath: entry.rootPath,
        masterMode: master.mode,
        storageMode: entry.storageMode,
        gitExcluded: entry.gitExcluded,
        subBoardCount: subBoards.length,
        openTodoCount: masterOpenTodos + subOpenTodos + masterOpenQuestions + subOpenQuestions,
        fuzzyCount: masterFuzzy + subFuzzy,
        openQuestionCount: masterOpenQuestions + subOpenQuestions,
        pendingProposalCount: pendingProposals.length,
        lastOpenedAt: entry.lastOpenedAt,
      });
    }

    summaries.sort((a, b) => {
      // Sort most recently opened first, with __global__ pinned cleanly if equal
      return b.lastOpenedAt.localeCompare(a.lastOpenedAt);
    });

    return summaries;
  }

  // --- Board Read / Save / Raw Snapshot Support ---

  async readRawBoardFile(
    projectId: string,
    scope: BoardScope,
    subBoardSlug?: string,
  ): Promise<RawBoardFileState> {
    const project = await this.requireProject(projectId);
    const filePath = this.resolveBoardFilePath(project, scope, subBoardSlug);
    const raw = await readTextFileIfExists(filePath);
    if (raw === null) {
      return {
        filePath,
        existed: false,
        content: '',
        revision: EMPTY_FILE_REVISION,
      };
    }
    return {
      filePath,
      existed: true,
      content: raw,
      revision: computeRevision(raw),
    };
  }

  async restoreRawBoardFile(
    projectId: string,
    scope: BoardScope,
    subBoardSlug: string | undefined,
    existedBefore: boolean,
    previousContent: string,
  ): Promise<BoardDocument> {
    const project = await this.requireProject(projectId);
    const filePath = this.resolveBoardFilePath(project, scope, subBoardSlug);

    await this.fileLock.run(filePath, async () => {
      if (existedBefore) {
        await atomicWriteFile(filePath, previousContent);
      } else {
        await removeFileIfExists(filePath);
      }
    });

    const board = await this.readBoard(projectId, scope, subBoardSlug);
    await this.syncBoardMeta(projectId, scope, board);
    return board;
  }

  async readBoard(
    projectId: string,
    scope: BoardScope,
    subBoardSlug?: string,
  ): Promise<BoardDocument> {
    const project = await this.requireProject(projectId);
    const filePath = this.resolveBoardFilePath(project, scope, subBoardSlug);
    const meta = await this.globalStore.getProjectMeta(projectId);

    const fallbackTitle =
      scope === 'project'
        ? project.name
        : (meta.subBoards[subBoardSlug!]?.title ?? subBoardSlug!);
    const metaMode: BoardMode =
      scope === 'project'
        ? (meta.masterMode ?? 'task')
        : (meta.subBoards[subBoardSlug!]?.mode ?? meta.masterMode ?? 'task');

    const raw = await readTextFileIfExists(filePath);
    if (raw === null) {
      return {
        scope,
        mode: metaMode,
        projectId,
        subBoardSlug: scope === 'sub' ? subBoardSlug : undefined,
        title: fallbackTitle,
        goal: '',
        questions: [],
        todos: [],
        notes: [],
        extraSections: [],
        filePath,
        revision: EMPTY_FILE_REVISION,
        updatedAt:
          scope === 'sub'
            ? (meta.subBoards[subBoardSlug!]?.updatedAt ?? project.lastOpenedAt)
            : project.lastOpenedAt,
      };
    }

    const parsed = parseBoardMarkdown(raw, { fallbackTitle, modeHint: metaMode });
    const resolvedMode: BoardMode = parsed.detectedMode ?? metaMode;
    let updatedAt: string;
    try {
      const stat = await fs.stat(filePath);
      updatedAt = stat.mtime.toISOString();
    } catch {
      updatedAt = new Date().toISOString();
    }

    return {
      scope,
      mode: resolvedMode,
      projectId,
      subBoardSlug: scope === 'sub' ? subBoardSlug : undefined,
      title: parsed.title,
      goal: parsed.goal,
      questions: parsed.questions,
      todos: parsed.todos,
      notes: parsed.notes,
      extraSections: parsed.extraSections,
      filePath,
      revision: computeRevision(raw),
      updatedAt,
    };
  }

  async saveBoard(input: SaveBoardInput): Promise<SaveBoardResult> {
    const project = await this.requireProject(input.projectId);
    const safeSlug = input.scope === 'sub' ? assertValidSlug(input.subBoardSlug ?? '') : undefined;
    const filePath = this.resolveBoardFilePath(project, input.scope, safeSlug);

    return this.fileLock.run(filePath, async () => {
      const meta = await this.globalStore.getProjectMeta(input.projectId);
      const metaMode: BoardMode =
        input.scope === 'project'
          ? (meta.masterMode ?? 'task')
          : (meta.subBoards[safeSlug!]?.mode ?? meta.masterMode ?? 'task');

      const diskRaw = await readTextFileIfExists(filePath);
      const diskRevision = diskRaw === null ? EMPTY_FILE_REVISION : computeRevision(diskRaw);
      const fallbackTitle =
        input.scope === 'project' ? project.name : (safeSlug ?? 'Sub-board');
      const diskParsed =
        diskRaw !== null
          ? parseBoardMarkdown(diskRaw, { fallbackTitle, modeHint: metaMode })
          : null;

      if (
        input.expectedRevision !== undefined &&
        !input.forceOverwrite &&
        diskRevision !== input.expectedRevision
      ) {
        const diskBoard = await this.readBoard(input.projectId, input.scope, safeSlug);
        return {
          ok: false,
          code: 'CONFLICT',
          expectedRevision: input.expectedRevision,
          diskRevision,
          diskBoard,
        };
      }

      const effectiveMode: BoardMode =
        input.mode ?? diskParsed?.detectedMode ?? metaMode;

      // Preserve unknown user-written Markdown sections and existing questions if caller omitted them
      const extraSections = input.extraSections ?? diskParsed?.extraSections ?? [];
      const questions: QuestionItem[] =
        input.questions !== undefined
          ? assignStableQuestionIds(
              input.questions.map((q) => ({ text: q.text, resolved: q.resolved })),
            )
          : (diskParsed?.questions ?? []);
      const todos: TodoItem[] = assignStableTodoIds(
        input.todos.map((t) => ({
          text: t.text,
          done: t.done,
          mastery: t.mastery,
          detail: t.detail,
        })),
        {
          learningMode: effectiveMode === 'learning',
          splitInlineDetail: effectiveMode === 'learning',
        },
      );
      const notes: NoteItem[] = assignStableNoteIds(input.notes.map((n) => ({ text: n.text })));

      const cleanTitle = input.title.trim() || fallbackTitle;
      const serialized = serializeBoardMarkdown({
        mode: effectiveMode,
        title: cleanTitle,
        goal: input.goal,
        questions,
        todos,
        notes,
        extraSections,
      });

      await atomicWriteFile(filePath, serialized);
      const now = new Date().toISOString();
      const revision = computeRevision(serialized);

      const board: BoardDocument = {
        scope: input.scope,
        mode: effectiveMode,
        projectId: input.projectId,
        subBoardSlug: safeSlug,
        title: cleanTitle,
        goal: input.goal.replace(/\r\n/g, '\n').trim(),
        questions,
        todos,
        notes,
        extraSections,
        filePath,
        revision,
        updatedAt: now,
      };

      await this.syncBoardMeta(input.projectId, input.scope, board);
      return { ok: true, board };
    });
  }

  private async syncBoardMeta(
    projectId: string,
    scope: BoardScope,
    board: BoardDocument,
  ): Promise<void> {
    await this.globalStore.updateProjectMeta(projectId, (meta) => {
      if (scope === 'project') {
        meta.masterMode = board.mode;
        meta.masterQuestionOrder = board.questions.map((q) => q.id);
        meta.masterTodoOrder = board.todos.map((t) => t.id);
        meta.masterNoteOrder = board.notes.map((n) => n.id);
        return;
      }

      const slug = board.subBoardSlug!;
      const existing = meta.subBoards[slug];
      if (existing) {
        existing.title = board.title;
        existing.mode = board.mode;
        existing.questionOrder = board.questions.map((q) => q.id);
        existing.todoOrder = board.todos.map((t) => t.id);
        existing.noteOrder = board.notes.map((n) => n.id);
        existing.updatedAt = board.updatedAt;
      } else {
        const nextOrder = Object.keys(meta.subBoards).length;
        meta.subBoards[slug] = {
          slug,
          title: board.title,
          mode: board.mode,
          status: 'active',
          pinned: false,
          order: nextOrder,
          writeMode: 'proposal',
          linkedConversationIds: [],
          questionOrder: board.questions.map((q) => q.id),
          todoOrder: board.todos.map((t) => t.id),
          noteOrder: board.notes.map((n) => n.id),
          createdAt: board.updatedAt,
          updatedAt: board.updatedAt,
        };
      }
    });
  }

  // --- Sub-boards Discovery & Management ---

  private async scanSubBoardSlugsInDir(dir: string): Promise<string[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw err;
    }

    const slugs: string[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.md')) continue;
      const slug = entry.slice(0, -3);
      if (isValidSubBoardSlug(slug)) {
        slugs.push(slug);
      }
    }
    return slugs;
  }

  /**
   * Reconciles sub-board files on disk with meta.json so externally added or deleted
   * `.blackboard/boards/*.md` files stay automatically in sync.
   */
  async discoverSubBoards(projectId: string): Promise<ProjectMeta> {
    const project = await this.requireProject(projectId);
    const subDir = this.getSubBoardsDir(project);
    const diskSlugs = await this.scanSubBoardSlugsInDir(subDir);
    const diskSet = new Set(diskSlugs);

    const parsedTitles = new Map<
      string,
      { title: string; detectedMode?: BoardMode; updatedAt: string }
    >();
    for (const slug of diskSlugs) {
      const filePath = this.getSubBoardPath(project, slug);
      const raw = await readTextFileIfExists(filePath);
      if (raw !== null) {
        const parsed = parseBoardMarkdown(raw, { fallbackTitle: slug });
        let updatedAt = new Date().toISOString();
        try {
          updatedAt = (await fs.stat(filePath)).mtime.toISOString();
        } catch {
          // ignore stat race
        }
        parsedTitles.set(slug, {
          title: parsed.title,
          detectedMode: parsed.detectedMode,
          updatedAt,
        });
      }
    }

    return this.globalStore.updateProjectMeta(projectId, (meta) => {
      // Remove stale entries whose .md files no longer exist on disk
      for (const existingSlug of Object.keys(meta.subBoards)) {
        if (!diskSet.has(existingSlug)) {
          delete meta.subBoards[existingSlug];
          if (meta.activeSubBoardSlug === existingSlug) {
            meta.activeSubBoardSlug = null;
          }
        }
      }

      // Register newly discovered .md files
      let maxOrder = Object.values(meta.subBoards).reduce(
        (max, sb) => Math.max(max, sb.order),
        -1,
      );
      for (const slug of diskSlugs) {
        const info = parsedTitles.get(slug);
        if (!meta.subBoards[slug]) {
          maxOrder += 1;
          meta.subBoards[slug] = {
            slug,
            title: info?.title ?? slug,
            mode: info?.detectedMode ?? meta.masterMode ?? 'task',
            status: 'active',
            pinned: false,
            order: maxOrder,
            writeMode: 'proposal',
            linkedConversationIds: [],
            questionOrder: [],
            todoOrder: [],
            noteOrder: [],
            createdAt: info?.updatedAt ?? new Date().toISOString(),
            updatedAt: info?.updatedAt ?? new Date().toISOString(),
          };
        } else if (info) {
          meta.subBoards[slug]!.title = info.title;
          if (info.detectedMode) {
            meta.subBoards[slug]!.mode = info.detectedMode;
          } else if (!meta.subBoards[slug]!.mode) {
            meta.subBoards[slug]!.mode = meta.masterMode ?? 'task';
          }
        }
      }

      return { ...meta, subBoards: { ...meta.subBoards } };
    });
  }

  async listSubBoards(
    projectId: string,
    options?: { includeArchived?: boolean },
  ): Promise<SubBoardSummary[]> {
    const meta = await this.discoverSubBoards(projectId);
    const includeArchived = options?.includeArchived ?? false;
    const pendingProposals = await this.globalStore.listProposals(projectId, {
      status: 'pending',
      scope: 'sub',
    });

    const proposalCounts = new Map<string, number>();
    for (const prop of pendingProposals) {
      if (prop.subBoardSlug) {
        proposalCounts.set(prop.subBoardSlug, (proposalCounts.get(prop.subBoardSlug) ?? 0) + 1);
      }
    }

    const items: SubBoardSummary[] = [];
    for (const subMeta of Object.values(meta.subBoards)) {
      if (!includeArchived && subMeta.status === 'archived') continue;
      const doc = await this.readBoard(projectId, 'sub', subMeta.slug);
      const todoDone = doc.todos.filter((t) => t.done).length;
      const fuzzyCount = doc.todos.filter((t) => getEffectiveTodoMastery(t) === 'fuzzy').length;
      const openQuestionCount = doc.questions.filter((q) => !q.resolved).length;
      items.push({
        slug: subMeta.slug,
        title: doc.title,
        mode: doc.mode,
        status: subMeta.status,
        pinned: subMeta.pinned,
        order: subMeta.order,
        todoTotal: doc.todos.length,
        todoDone,
        fuzzyCount,
        openQuestionCount,
        pendingProposalCount: proposalCounts.get(subMeta.slug) ?? 0,
        writeMode: subMeta.writeMode,
        linkedConversationIds: [...subMeta.linkedConversationIds],
        updatedAt: doc.updatedAt,
      });
    }

    items.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    return items;
  }

  async createSubBoard(
    projectId: string,
    input: CreateSubBoardInput,
  ): Promise<{ board: BoardDocument; meta: SubBoardMeta }> {
    const project = await this.requireProject(projectId);
    const title = input.title.trim();
    if (!title) {
      throw new Error('Sub-board title cannot be empty');
    }

    const existingMeta = await this.discoverSubBoards(projectId);

    let slug: string;
    if (input.slug) {
      slug = assertValidSlug(input.slug);
      const targetPath = this.getSubBoardPath(project, slug);
      if (existingMeta.subBoards[slug] || (await pathExists(targetPath))) {
        throw new Error(`Sub-board slug "${slug}" already exists`);
      }
    } else {
      const baseSlug = slugifySubBoardTitle(title);
      slug = baseSlug;
      let suffix = 2;
      while (
        existingMeta.subBoards[slug] ||
        (await pathExists(this.getSubBoardPath(project, slug)))
      ) {
        const candidate = `${baseSlug.slice(0, 58)}-${suffix}`;
        slug = assertValidSlug(candidate);
        suffix += 1;
      }
    }

    const targetMode: BoardMode = input.mode ?? existingMeta.masterMode ?? 'task';
    const questions = (input.questions ?? []).map((text) => ({ text, resolved: false }));
    const todos = (input.todos ?? []).map((text) => ({ text, done: false }));
    const notes = (input.notes ?? []).map((text) => ({ text }));

    const saveRes = await this.saveBoard({
      projectId,
      scope: 'sub',
      mode: targetMode,
      subBoardSlug: slug,
      title,
      goal: input.goal ?? '',
      questions,
      todos,
      notes,
      forceOverwrite: true,
    });

    if (!saveRes.ok) {
      throw new Error('Unexpected conflict while creating sub-board');
    }

    const subMeta = await this.globalStore.updateProjectMeta(projectId, (meta) => {
      const entry = meta.subBoards[slug]!;
      if (input.conversationId && !entry.linkedConversationIds.includes(input.conversationId)) {
        entry.linkedConversationIds.push(input.conversationId);
      }
      meta.activeSubBoardSlug = slug;
      return { ...entry };
    });

    return { board: saveRes.board, meta: subMeta };
  }

  async renameSubBoard(
    projectId: string,
    slug: string,
    newTitle: string,
  ): Promise<BoardDocument> {
    const safeSlug = assertValidSlug(slug);
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) {
      throw new Error('Sub-board title cannot be empty');
    }

    const existing = await this.readBoard(projectId, 'sub', safeSlug);
    const saveRes = await this.saveBoard({
      projectId,
      scope: 'sub',
      mode: existing.mode,
      subBoardSlug: safeSlug,
      title: cleanTitle,
      goal: existing.goal,
      questions: existing.questions,
      todos: existing.todos,
      notes: existing.notes,
      extraSections: existing.extraSections,
      forceOverwrite: true,
    });
    if (!saveRes.ok) {
      throw new Error('Unexpected conflict while renaming sub-board');
    }
    return saveRes.board;
  }

  async setSubBoardStatus(
    projectId: string,
    slug: string,
    status: SubBoardStatus,
  ): Promise<SubBoardMeta> {
    const safeSlug = assertValidSlug(slug);
    await this.discoverSubBoards(projectId);
    return this.globalStore.updateProjectMeta(projectId, (meta) => {
      const entry = meta.subBoards[safeSlug];
      if (!entry) {
        throw new Error(`Sub-board not found: "${safeSlug}"`);
      }
      entry.status = status;
      entry.updatedAt = new Date().toISOString();
      if (status === 'archived' && meta.activeSubBoardSlug === safeSlug) {
        meta.activeSubBoardSlug = null;
      }
      return { ...entry };
    });
  }

  async setSubBoardPinned(
    projectId: string,
    slug: string,
    pinned: boolean,
  ): Promise<SubBoardMeta> {
    const safeSlug = assertValidSlug(slug);
    await this.discoverSubBoards(projectId);
    return this.globalStore.updateProjectMeta(projectId, (meta) => {
      const entry = meta.subBoards[safeSlug];
      if (!entry) {
        throw new Error(`Sub-board not found: "${safeSlug}"`);
      }
      entry.pinned = pinned;
      return { ...entry };
    });
  }

  async reorderSubBoards(projectId: string, orderedSlugs: string[]): Promise<void> {
    await this.discoverSubBoards(projectId);
    await this.globalStore.updateProjectMeta(projectId, (meta) => {
      const seen = new Set<string>();
      let order = 0;
      for (const rawSlug of orderedSlugs) {
        const slug = assertValidSlug(rawSlug);
        const entry = meta.subBoards[slug];
        if (entry && !seen.has(slug)) {
          entry.order = order++;
          seen.add(slug);
        }
      }
      for (const entry of Object.values(meta.subBoards)) {
        if (!seen.has(entry.slug)) {
          entry.order = order++;
        }
      }
    });
  }

  async selectSubBoard(projectId: string, slug: string | null): Promise<void> {
    if (slug !== null) {
      const safeSlug = assertValidSlug(slug);
      const meta = await this.discoverSubBoards(projectId);
      if (!meta.subBoards[safeSlug]) {
        throw new Error(`Sub-board not found: "${safeSlug}"`);
      }
    }
    await this.globalStore.updateProjectMeta(projectId, (meta) => {
      meta.activeSubBoardSlug = slug;
    });
  }

  async deleteSubBoard(projectId: string, slug: string): Promise<boolean> {
    const project = await this.requireProject(projectId);
    const safeSlug = assertValidSlug(slug);
    const filePath = this.getSubBoardPath(project, safeSlug);

    const removedFile = await this.fileLock.run(filePath, () => removeFileIfExists(filePath));
    let removedMeta = false;

    await this.globalStore.updateProjectMeta(projectId, (meta) => {
      if (meta.subBoards[safeSlug]) {
        delete meta.subBoards[safeSlug];
        removedMeta = true;
      }
      if (meta.activeSubBoardSlug === safeSlug) {
        meta.activeSubBoardSlug = null;
      }
    });

    return removedFile || removedMeta;
  }

  async promoteTodoToMaster(
    projectId: string,
    subBoardSlug: string,
    todoId: string,
    options?: { removeFromSub?: boolean },
  ): Promise<{ masterBoard: BoardDocument; subBoard: BoardDocument; promotedTodo: TodoItem }> {
    const safeSlug = assertValidSlug(subBoardSlug);
    const subBoard = await this.readBoard(projectId, 'sub', safeSlug);
    const idx = subBoard.todos.findIndex((t) => t.id === todoId);
    if (idx === -1) {
      throw new Error(`TODO item "${todoId}" not found in sub-board "${safeSlug}"`);
    }

    const target = subBoard.todos[idx]!;
    const master = await this.readBoard(projectId, 'project');

    const masterSave = await this.saveBoard({
      projectId,
      scope: 'project',
      mode: master.mode,
      title: master.title,
      goal: master.goal,
      questions: master.questions,
      todos: [
        ...master.todos,
        {
          text: target.text,
          done: target.done,
          mastery: target.mastery,
          detail: target.detail,
        },
      ],
      notes: master.notes,
      extraSections: master.extraSections,
      forceOverwrite: true,
    });
    if (!masterSave.ok) {
      throw new Error('Unexpected conflict while promoting TODO to master board');
    }

    let nextSubBoard = subBoard;
    if (options?.removeFromSub) {
      const remaining = subBoard.todos.filter((_, i) => i !== idx);
      const subSave = await this.saveBoard({
        projectId,
        scope: 'sub',
        mode: subBoard.mode,
        subBoardSlug: safeSlug,
        title: subBoard.title,
        goal: subBoard.goal,
        questions: subBoard.questions,
        todos: remaining,
        notes: subBoard.notes,
        extraSections: subBoard.extraSections,
        forceOverwrite: true,
      });
      if (subSave.ok) {
        nextSubBoard = subSave.board;
      }
    }

    return {
      masterBoard: masterSave.board,
      subBoard: nextSubBoard,
      promotedTodo: target,
    };
  }

  async linkConversation(
    projectId: string,
    slug: string,
    conversationId: string,
  ): Promise<SubBoardMeta> {
    const safeSlug = assertValidSlug(slug);
    await this.discoverSubBoards(projectId);
    return this.globalStore.updateProjectMeta(projectId, (meta) => {
      const entry = meta.subBoards[safeSlug];
      if (!entry) {
        throw new Error(`Sub-board not found: "${safeSlug}"`);
      }
      if (!entry.linkedConversationIds.includes(conversationId)) {
        entry.linkedConversationIds.push(conversationId);
      }
      return { ...entry };
    });
  }

  async unlinkConversation(
    projectId: string,
    slug: string,
    conversationId: string,
  ): Promise<SubBoardMeta> {
    const safeSlug = assertValidSlug(slug);
    await this.discoverSubBoards(projectId);
    return this.globalStore.updateProjectMeta(projectId, (meta) => {
      const entry = meta.subBoards[safeSlug];
      if (!entry) {
        throw new Error(`Sub-board not found: "${safeSlug}"`);
      }
      entry.linkedConversationIds = entry.linkedConversationIds.filter(
        (id) => id !== conversationId,
      );
      return { ...entry };
    });
  }

  async findSubBoardByQuery(projectId: string, query: string): Promise<string | null> {
    const meta = await this.discoverSubBoards(projectId);
    const trimmed = query.trim();
    if (!trimmed) return null;

    if (meta.subBoards[trimmed]) {
      return trimmed;
    }

    const lower = trimmed.toLowerCase();
    const entries = Object.values(meta.subBoards);

    // Exact case-insensitive slug or title match
    const exact = entries.find(
      (e) => e.slug.toLowerCase() === lower || e.title.toLowerCase() === lower,
    );
    if (exact) return exact.slug;

    // Substring match (prefer active over archived)
    const activeMatch = entries.find(
      (e) =>
        e.status === 'active' &&
        (e.slug.toLowerCase().includes(lower) || e.title.toLowerCase().includes(lower)),
    );
    if (activeMatch) return activeMatch.slug;

    const anyMatch = entries.find(
      (e) => e.slug.toLowerCase().includes(lower) || e.title.toLowerCase().includes(lower),
    );
    return anyMatch?.slug ?? null;
  }

  async findSubBoardByConversationId(
    projectId: string,
    conversationId: string,
  ): Promise<string | null> {
    const meta = await this.discoverSubBoards(projectId);
    const entries = Object.values(meta.subBoards);
    const activeMatch = entries.find(
      (e) => e.status === 'active' && e.linkedConversationIds.includes(conversationId),
    );
    if (activeMatch) return activeMatch.slug;

    const anyMatch = entries.find((e) => e.linkedConversationIds.includes(conversationId));
    return anyMatch?.slug ?? null;
  }

  // --- Write Mode & UI Prefs ---

  async getWriteMode(
    projectId: string,
    scope: BoardScope,
    subBoardSlug?: string,
  ): Promise<WriteMode> {
    const meta = await this.globalStore.getProjectMeta(projectId);
    if (scope === 'project') {
      return meta.masterWriteMode;
    }
    if (!subBoardSlug) return 'proposal';
    return meta.subBoards[subBoardSlug]?.writeMode ?? 'proposal';
  }

  async setWriteMode(
    projectId: string,
    scope: BoardScope,
    writeMode: WriteMode,
    subBoardSlug?: string,
  ): Promise<WriteMode> {
    if (scope === 'sub') {
      const safeSlug = assertValidSlug(subBoardSlug ?? '');
      await this.discoverSubBoards(projectId);
      await this.globalStore.updateProjectMeta(projectId, (meta) => {
        const entry = meta.subBoards[safeSlug];
        if (!entry) {
          throw new Error(`Sub-board not found: "${safeSlug}"`);
        }
        entry.writeMode = writeMode;
      });
      return writeMode;
    }

    await this.globalStore.updateProjectMeta(projectId, (meta) => {
      meta.masterWriteMode = writeMode;
    });
    return writeMode;
  }

  async setBoardMode(
    projectId: string,
    scope: BoardScope,
    mode: BoardMode,
    subBoardSlug?: string,
  ): Promise<BoardDocument> {
    const project = await this.requireProject(projectId);
    const safeSlug = scope === 'sub' ? assertValidSlug(subBoardSlug ?? '') : undefined;

    if (scope === 'sub') {
      const meta = await this.discoverSubBoards(projectId);
      if (!meta.subBoards[safeSlug!]) {
        throw new Error(`Sub-board not found: "${safeSlug}"`);
      }
    }

    const existing = await this.readBoard(projectId, scope, safeSlug);
    const filePath = this.resolveBoardFilePath(project, scope, safeSlug);
    const fileExists = await pathExists(filePath);

    await this.globalStore.updateProjectMeta(projectId, (meta) => {
      if (scope === 'project') {
        meta.masterMode = mode;
      } else if (safeSlug && meta.subBoards[safeSlug]) {
        meta.subBoards[safeSlug]!.mode = mode;
        meta.subBoards[safeSlug]!.updatedAt = new Date().toISOString();
      }
    });

    // If the Markdown file already exists on disk (or has content), rewrite headings losslessly
    const hasContent =
      existing.goal.trim().length > 0 ||
      existing.questions.length > 0 ||
      existing.todos.length > 0 ||
      existing.notes.length > 0 ||
      existing.extraSections.length > 0;

    if (fileExists || hasContent) {
      const saved = await this.saveBoard({
        projectId,
        scope,
        mode,
        subBoardSlug: safeSlug,
        title: existing.title,
        goal: existing.goal,
        questions: existing.questions,
        todos: existing.todos,
        notes: existing.notes,
        extraSections: existing.extraSections,
        forceOverwrite: true,
      });
      if (saved.ok) {
        return saved.board;
      }
    }

    return this.readBoard(projectId, scope, safeSlug);
  }

  async updateUiPrefs(
    projectId: string,
    patch: Partial<UiPreferences>,
  ): Promise<UiPreferences> {
    return this.globalStore.updateProjectMeta(projectId, (meta) => {
      meta.uiPrefs = {
        ...meta.uiPrefs,
        ...patch,
      };
      return { ...meta.uiPrefs };
    });
  }
}
