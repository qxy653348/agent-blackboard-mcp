import { GLOBAL_PROJECT_ID } from '../../shared/constants.js';
import type { ContextResolutionSource, ProjectRegistryEntry, ResolvedContext } from '../../shared/types.js';
import { fileUriToPath, isDirectory } from '../storage/atomic-fs.js';
import type { HybridStore } from '../storage/hybrid-store.js';

export type RootsProvider = () => Promise<string[]>;

export interface ContextResolverOptions {
  defaultProjectPath?: string;
  listRootUris?: RootsProvider;
}

export interface ResolveContextInput {
  projectPath?: string;
  projectId?: string;
  subBoard?: string;
  conversationId?: string;
  updateLastActive?: boolean;
}

export interface DetailedResolvedContext extends ResolvedContext {
  requestedSubBoardNotFound: boolean;
}

/**
 * 4-level deterministic project & sub-board resolver:
 *   1. Explicit projectPath / projectId in tool arguments
 *   2. First valid local directory returned by MCP roots/list
 *   3. Last active project in global index.json (or CLI --default-project fallback)
 *   4. Built-in "__global__" Global Scratchpad (never fails on empty input {})
 */
export class ContextResolver {
  private readonly store: HybridStore;
  private readonly defaultProjectPath?: string;
  private readonly listRootUris?: RootsProvider;

  constructor(store: HybridStore, options?: ContextResolverOptions) {
    this.store = store;
    this.defaultProjectPath = options?.defaultProjectPath;
    this.listRootUris = options?.listRootUris;
  }

  async resolve(input?: ResolveContextInput): Promise<DetailedResolvedContext> {
    const updateLastActive = input?.updateLastActive ?? true;
    const { project, source } = await this.resolveProject(input, updateLastActive);

    // Ensure disk sub-boards are synced before resolving active/queried sub-board
    const meta = await this.store.discoverSubBoards(project.projectId);

    let subBoardSlug: string | null = null;
    let requestedSubBoardNotFound = false;

    if (input?.subBoard) {
      subBoardSlug = await this.store.findSubBoardByQuery(project.projectId, input.subBoard);
      if (!subBoardSlug) {
        requestedSubBoardNotFound = true;
      }
    } else if (input?.conversationId) {
      subBoardSlug = await this.store.findSubBoardByConversationId(
        project.projectId,
        input.conversationId,
      );
    }

    if (!subBoardSlug && !requestedSubBoardNotFound && meta.activeSubBoardSlug) {
      const activeMeta = meta.subBoards[meta.activeSubBoardSlug];
      if (activeMeta && activeMeta.status === 'active') {
        subBoardSlug = activeMeta.slug;
      }
    }

    return {
      project,
      source,
      subBoardSlug,
      requestedSubBoardNotFound,
    };
  }

  private async resolveProject(
    input: ResolveContextInput | undefined,
    updateLastActive: boolean,
  ): Promise<{ project: ProjectRegistryEntry; source: ContextResolutionSource }> {
    // Priority 1: explicit arguments
    if (input?.projectPath) {
      const project = await this.store.ensureProject(input.projectPath, {
        setActive: updateLastActive,
      });
      return { project, source: 'explicit' };
    }

    if (input?.projectId) {
      const existing = await this.store.getProject(input.projectId);
      if (!existing) {
        throw new Error(`Project not found: "${input.projectId}"`);
      }
      const project = updateLastActive
        ? await this.store.setActiveProject(existing.projectId)
        : existing;
      return { project, source: 'explicit' };
    }

    // Priority 2: MCP roots/list
    if (this.listRootUris) {
      try {
        const rootUris = await this.listRootUris();
        for (const uri of rootUris) {
          const localPath = fileUriToPath(uri);
          if (localPath && (await isDirectory(localPath))) {
            const project = await this.store.ensureProject(localPath, {
              setActive: updateLastActive,
            });
            return { project, source: 'roots' };
          }
        }
      } catch {
        // Gracefully ignore hosts that do not support roots/list
      }
    }

    // Priority 3: lastActiveProjectId from global index (if still valid)
    const index = await this.store.globalStore.getIndex();
    if (index.lastActiveProjectId && index.lastActiveProjectId !== GLOBAL_PROJECT_ID) {
      const candidate = index.projects[index.lastActiveProjectId];
      if (candidate) {
        const isValid =
          candidate.storageMode === 'global-only' ||
          (candidate.rootPath !== null && (await isDirectory(candidate.rootPath)));
        if (isValid) {
          const project = updateLastActive
            ? await this.store.setActiveProject(candidate.projectId)
            : candidate;
          return { project, source: 'last-active' };
        }
      }
    }

    // Priority 3b: CLI --default-project fallback when no active real project exists
    if (this.defaultProjectPath && (await isDirectory(this.defaultProjectPath))) {
      const project = await this.store.ensureProject(this.defaultProjectPath, {
        setActive: updateLastActive,
      });
      return { project, source: 'default-project' };
    }

    // Priority 4: built-in "__global__" scratchpad
    const globalProject = await this.store.ensureProject(null, {
      setActive: updateLastActive,
    });
    return { project: globalProject, source: 'global' };
  }
}
