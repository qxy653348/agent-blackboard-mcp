import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  GLOBAL_PROJECT_ID,
  GLOBAL_PROJECT_NAME,
  MAX_PROPOSAL_HISTORY,
  MAX_SNAPSHOTS_PER_BOARD,
} from '../../shared/constants.js';
import type {
  BoardScope,
  GlobalIndex,
  ProjectMeta,
  ProposalRecord,
  ProposalStatus,
  SnapshotRecord,
} from '../../shared/types.js';
import {
  assertPathInsideDir,
  atomicWriteJson,
  KeyedAsyncLock,
  readJsonFile,
  removeFileIfExists,
} from './atomic-fs.js';

export function defaultDataDir(): string {
  return path.join(os.homedir(), '.agent-blackboard');
}

export function createDefaultGlobalIndex(now = new Date().toISOString()): GlobalIndex {
  return {
    version: 1,
    lastActiveProjectId: GLOBAL_PROJECT_ID,
    projects: {
      [GLOBAL_PROJECT_ID]: {
        projectId: GLOBAL_PROJECT_ID,
        name: GLOBAL_PROJECT_NAME,
        rootPath: null,
        storageMode: 'global-only',
        gitExcluded: false,
        createdAt: now,
        lastOpenedAt: now,
      },
    },
  };
}

export function createDefaultProjectMeta(projectId: string): ProjectMeta {
  return {
    version: 1,
    projectId,
    activeSubBoardSlug: null,
    masterMode: 'task',
    masterWriteMode: 'proposal',
    masterQuestionOrder: [],
    masterTodoOrder: [],
    masterNoteOrder: [],
    uiPrefs: {
      notesExpanded: true,
      completedExpanded: false,
      masterGoalExpanded: false,
    },
    subBoards: {},
  };
}

export interface ProposalFilter {
  status?: ProposalStatus;
  scope?: BoardScope;
  subBoardSlug?: string;
}

export interface SnapshotFilter {
  scope?: BoardScope;
  subBoardSlug?: string;
  includeReverted?: boolean;
}

/**
 * Manages global non-repository metadata: project registry (index.json),
 * per-project metadata (meta.json), AI proposal queues (proposals.json),
 * direct-write undo snapshots (snapshots/*.json), and global-only board files.
 */
export class GlobalStore {
  public readonly dataDir: string;
  private readonly lock = new KeyedAsyncLock();

  constructor(dataDir?: string) {
    this.dataDir = path.resolve(dataDir || defaultDataDir());
  }

  getIndexPath(): string {
    return path.join(this.dataDir, 'index.json');
  }

  getProjectDataDir(projectId: string): string {
    const projectsRoot = path.join(this.dataDir, 'projects');
    return assertPathInsideDir(path.join(projectsRoot, projectId), projectsRoot);
  }

  getGlobalBoardsDir(projectId: string): string {
    const globalRoot = path.join(this.dataDir, 'global-boards');
    return assertPathInsideDir(path.join(globalRoot, projectId), globalRoot);
  }

  getProjectMetaPath(projectId: string): string {
    return path.join(this.getProjectDataDir(projectId), 'meta.json');
  }

  getProposalsPath(projectId: string): string {
    return path.join(this.getProjectDataDir(projectId), 'proposals.json');
  }

  getSnapshotsDir(projectId: string): string {
    return path.join(this.getProjectDataDir(projectId), 'snapshots');
  }

  private normalizeIndex(raw: GlobalIndex | null): GlobalIndex {
    const now = new Date().toISOString();
    if (!raw || typeof raw !== 'object' || !raw.projects) {
      return createDefaultGlobalIndex(now);
    }

    const projects = { ...raw.projects };
    if (!projects[GLOBAL_PROJECT_ID]) {
      projects[GLOBAL_PROJECT_ID] = {
        projectId: GLOBAL_PROJECT_ID,
        name: GLOBAL_PROJECT_NAME,
        rootPath: null,
        storageMode: 'global-only',
        gitExcluded: false,
        createdAt: now,
        lastOpenedAt: now,
      };
    }

    const lastActiveProjectId = projects[raw.lastActiveProjectId]
      ? raw.lastActiveProjectId
      : GLOBAL_PROJECT_ID;

    return {
      version: 1,
      lastActiveProjectId,
      projects,
    };
  }

  async getIndex(): Promise<GlobalIndex> {
    const raw = await readJsonFile<GlobalIndex>(this.getIndexPath());
    return this.normalizeIndex(raw);
  }

  async updateIndex<T>(mutator: (index: GlobalIndex) => T | Promise<T>): Promise<T> {
    return this.lock.run('index', async () => {
      const index = await this.getIndex();
      const result = await mutator(index);
      const normalized = this.normalizeIndex(index);
      await atomicWriteJson(this.getIndexPath(), normalized);
      return result;
    });
  }

  private normalizeProjectMeta(projectId: string, raw: ProjectMeta | null): ProjectMeta {
    const defaults = createDefaultProjectMeta(projectId);
    if (!raw || typeof raw !== 'object') {
      return defaults;
    }

    return {
      version: 1,
      projectId,
      activeSubBoardSlug:
        typeof raw.activeSubBoardSlug === 'string' ? raw.activeSubBoardSlug : null,
      masterMode: raw.masterMode === 'learning' ? 'learning' : 'task',
      masterWriteMode: raw.masterWriteMode === 'direct' ? 'direct' : 'proposal',
      masterQuestionOrder: Array.isArray(raw.masterQuestionOrder)
        ? raw.masterQuestionOrder
        : [],
      masterTodoOrder: Array.isArray(raw.masterTodoOrder) ? raw.masterTodoOrder : [],
      masterNoteOrder: Array.isArray(raw.masterNoteOrder) ? raw.masterNoteOrder : [],
      uiPrefs: {
        notesExpanded: raw.uiPrefs?.notesExpanded ?? defaults.uiPrefs.notesExpanded,
        completedExpanded: raw.uiPrefs?.completedExpanded ?? defaults.uiPrefs.completedExpanded,
        masterGoalExpanded: raw.uiPrefs?.masterGoalExpanded ?? defaults.uiPrefs.masterGoalExpanded,
        ...(raw.uiPrefs?.questionsExpanded !== undefined
          ? { questionsExpanded: raw.uiPrefs.questionsExpanded }
          : {}),
        ...(raw.uiPrefs?.resolvedQuestionsExpanded !== undefined
          ? { resolvedQuestionsExpanded: raw.uiPrefs.resolvedQuestionsExpanded }
          : {}),
        ...(raw.uiPrefs?.flashcardMaskMode !== undefined
          ? { flashcardMaskMode: raw.uiPrefs.flashcardMaskMode }
          : {}),
      },
      subBoards: raw.subBoards && typeof raw.subBoards === 'object' ? { ...raw.subBoards } : {},
    };
  }

  async getProjectMeta(projectId: string): Promise<ProjectMeta> {
    const raw = await readJsonFile<ProjectMeta>(this.getProjectMetaPath(projectId));
    return this.normalizeProjectMeta(projectId, raw);
  }

  async updateProjectMeta<T>(
    projectId: string,
    mutator: (meta: ProjectMeta) => T | Promise<T>,
  ): Promise<T> {
    return this.lock.run(`meta:${projectId}`, async () => {
      const meta = await this.getProjectMeta(projectId);
      const result = await mutator(meta);
      await atomicWriteJson(this.getProjectMetaPath(projectId), meta);
      return result;
    });
  }

  // --- Proposals ---

  async listProposals(projectId: string, filter?: ProposalFilter): Promise<ProposalRecord[]> {
    const all = (await readJsonFile<ProposalRecord[]>(this.getProposalsPath(projectId))) ?? [];
    return all.filter((item) => {
      if (filter?.status && item.status !== filter.status) return false;
      if (filter?.scope && item.scope !== filter.scope) return false;
      if (filter?.subBoardSlug !== undefined && item.subBoardSlug !== filter.subBoardSlug) {
        return false;
      }
      return true;
    });
  }

  async getProposal(projectId: string, proposalId: string): Promise<ProposalRecord | null> {
    const all = await this.listProposals(projectId);
    return all.find((p) => p.id === proposalId) ?? null;
  }

  async addProposal(projectId: string, proposal: ProposalRecord): Promise<ProposalRecord> {
    return this.lock.run(`proposals:${projectId}`, async () => {
      const existing =
        (await readJsonFile<ProposalRecord[]>(this.getProposalsPath(projectId))) ?? [];
      const combined = [proposal, ...existing];
      const pruned = pruneProposalHistory(combined, MAX_PROPOSAL_HISTORY);
      await atomicWriteJson(this.getProposalsPath(projectId), pruned);
      return proposal;
    });
  }

  async updateProposal(
    projectId: string,
    proposalId: string,
    updater: (record: ProposalRecord) => ProposalRecord,
  ): Promise<ProposalRecord | null> {
    return this.lock.run(`proposals:${projectId}`, async () => {
      const existing =
        (await readJsonFile<ProposalRecord[]>(this.getProposalsPath(projectId))) ?? [];
      const idx = existing.findIndex((item) => item.id === proposalId);
      if (idx === -1) return null;

      const updated = updater(existing[idx]!);
      existing[idx] = updated;
      const pruned = pruneProposalHistory(existing, MAX_PROPOSAL_HISTORY);
      await atomicWriteJson(this.getProposalsPath(projectId), pruned);
      return updated;
    });
  }

  // --- Direct-Write Undo Snapshots ---

  private getSnapshotFilePath(projectId: string, snapshotId: string): string {
    const dir = this.getSnapshotsDir(projectId);
    return assertPathInsideDir(path.join(dir, `${snapshotId}.json`), dir);
  }

  async saveSnapshot(projectId: string, snapshot: SnapshotRecord): Promise<SnapshotRecord> {
    return this.lock.run(`snapshots:${projectId}`, async () => {
      const filePath = this.getSnapshotFilePath(projectId, snapshot.id);
      await atomicWriteJson(filePath, snapshot);

      // Prune oldest snapshots for the same board target beyond MAX_SNAPSHOTS_PER_BOARD
      const sameTarget = await this.listSnapshotsUnlocked(projectId, {
        scope: snapshot.scope,
        subBoardSlug: snapshot.subBoardSlug,
        includeReverted: true,
      });

      if (sameTarget.length > MAX_SNAPSHOTS_PER_BOARD) {
        const toDelete = sameTarget.slice(MAX_SNAPSHOTS_PER_BOARD);
        for (const old of toDelete) {
          await removeFileIfExists(this.getSnapshotFilePath(projectId, old.id));
        }
      }

      return snapshot;
    });
  }

  private async listSnapshotsUnlocked(
    projectId: string,
    filter?: SnapshotFilter,
  ): Promise<SnapshotRecord[]> {
    const dir = this.getSnapshotsDir(projectId);
    let entries: string[];
    try {
      entries = await fs.readdir(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw err;
    }

    const records: SnapshotRecord[] = [];
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      const fullPath = assertPathInsideDir(path.join(dir, file), dir);
      const record = await readJsonFile<SnapshotRecord>(fullPath);
      if (!record) continue;
      if (filter?.scope && record.scope !== filter.scope) continue;
      if (filter?.subBoardSlug !== undefined && record.subBoardSlug !== filter.subBoardSlug) {
        continue;
      }
      if (!filter?.includeReverted && record.revertedAt) continue;
      records.push(record);
    }

    // Newest first (createdAt descending, then id descending for deterministic tie-break)
    records.sort((a, b) => {
      const cmp = b.createdAt.localeCompare(a.createdAt);
      return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
    });
    return records;
  }

  async listSnapshots(projectId: string, filter?: SnapshotFilter): Promise<SnapshotRecord[]> {
    return this.listSnapshotsUnlocked(projectId, filter);
  }

  async getSnapshot(projectId: string, snapshotId: string): Promise<SnapshotRecord | null> {
    return readJsonFile<SnapshotRecord>(this.getSnapshotFilePath(projectId, snapshotId));
  }

  async markSnapshotReverted(
    projectId: string,
    snapshotId: string,
  ): Promise<SnapshotRecord | null> {
    return this.lock.run(`snapshots:${projectId}`, async () => {
      const filePath = this.getSnapshotFilePath(projectId, snapshotId);
      const existing = await readJsonFile<SnapshotRecord>(filePath);
      if (!existing) return null;
      const updated: SnapshotRecord = {
        ...existing,
        revertedAt: new Date().toISOString(),
      };
      await atomicWriteJson(filePath, updated);
      return updated;
    });
  }
}

function pruneProposalHistory(records: ProposalRecord[], maxTotal: number): ProposalRecord[] {
  if (records.length <= maxTotal) return records;

  // Never drop pending proposals; prune oldest resolved proposals first
  const pending = records.filter((r) => r.status === 'pending');
  const resolved = records.filter((r) => r.status !== 'pending');
  const keepResolvedCount = Math.max(0, maxTotal - pending.length);
  return [...pending, ...resolved.slice(0, keepResolvedCount)];
}
