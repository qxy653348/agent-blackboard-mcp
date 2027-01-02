import fs from 'node:fs/promises';
import {
  AppExportReportInputSchema,
  AppGetStateInputSchema,
  AppImportDocumentInputSchema,
  AppListAntigravityConversationsInputSchema,
  AppManageProjectInputSchema,
  AppManageSubBoardInputSchema,
  AppResolveProposalInputSchema,
  AppSaveBoardInputSchema,
  AppScanProjectDocsInputSchema,
  AppSetWriteModeInputSchema,
  AppUndoLastDirectWriteInputSchema,
} from '../../shared/schemas.js';
import type {
  BlackboardStatePayload,
  ContextResolutionSource,
  ProjectRegistryEntry,
} from '../../shared/types.js';
import {
  isAntigravityConversationAdapterAvailable,
  listAntigravityConversations,
} from '../adapters/antigravity-conv.js';
import {
  formatContextCapsule,
  formatWeeklyReportMarkdown,
} from '../domain/context-formatter.js';
import type { ContextResolver } from '../domain/context-resolver.js';
import {
  extractOperationsFromDocument,
  readProjectDocumentFile,
  scanProjectDocuments,
} from '../domain/doc-importer.js';
import type { ProposalEngine } from '../domain/proposal-engine.js';
import { isGitRepository } from '../storage/git-exclude.js';
import type { HybridStore } from '../storage/hybrid-store.js';

export type AppToolName =
  | 'app_get_state'
  | 'app_save_board'
  | 'app_manage_project'
  | 'app_manage_sub_board'
  | 'app_resolve_proposal'
  | 'app_set_write_mode'
  | 'app_undo_last_direct_write'
  | 'app_list_antigravity_conversations'
  | 'app_scan_project_docs'
  | 'app_import_document'
  | 'app_export_report';

export interface AppActionResult {
  text: string;
  structuredContent: Record<string, unknown>;
  mutatedState?: BlackboardStatePayload;
}

export interface BlackboardActionRouterDeps {
  store: HybridStore;
  resolver: ContextResolver;
  proposalEngine: ProposalEngine;
  onStateChanged?: (state: BlackboardStatePayload) => void;
}

function asRecord(val: unknown): Record<string, unknown> {
  return val as unknown as Record<string, unknown>;
}

/**
 * Shared command router powering both MCP app-only tools and the local loopback
 * HTTP bridge for the native floating Desktop Pet overlay.
 */
export class BlackboardActionRouter {
  private readonly store: HybridStore;
  private readonly resolver: ContextResolver;
  private readonly proposalEngine: ProposalEngine;
  private onStateChanged?: (state: BlackboardStatePayload) => void;

  constructor(deps: BlackboardActionRouterDeps) {
    this.store = deps.store;
    this.resolver = deps.resolver;
    this.proposalEngine = deps.proposalEngine;
    this.onStateChanged = deps.onStateChanged;
  }

  setOnStateChanged(cb: (state: BlackboardStatePayload) => void): void {
    this.onStateChanged = cb;
  }

  async buildStatePayload(params: {
    project: ProjectRegistryEntry;
    source: ContextResolutionSource;
    subBoardSlug: string | null;
    viewMode?: 'auto' | 'project' | 'sub' | 'dashboard';
    includeArchived?: boolean;
  }): Promise<BlackboardStatePayload> {
    const { project, source, includeArchived } = params;
    const viewMode = params.viewMode ?? 'auto';
    const meta = await this.store.discoverSubBoards(project.projectId);

    const effectiveSubSlug =
      params.subBoardSlug && meta.subBoards[params.subBoardSlug] ? params.subBoardSlug : null;

    const [masterBoard, subBoards, projects, pendingProposals] = await Promise.all([
      this.store.readBoard(project.projectId, 'project'),
      this.store.listSubBoards(project.projectId, { includeArchived: includeArchived ?? true }),
      this.store.listProjects(),
      this.store.globalStore.listProposals(project.projectId, { status: 'pending' }),
    ]);

    const activeSubBoard = effectiveSubSlug
      ? await this.store.readBoard(project.projectId, 'sub', effectiveSubSlug)
      : null;

    const [masterSnapshots, subSnapshots, gitRepo] = await Promise.all([
      this.store.globalStore.listSnapshots(project.projectId, {
        scope: 'project',
        includeReverted: false,
      }),
      effectiveSubSlug
        ? this.store.globalStore.listSnapshots(project.projectId, {
            scope: 'sub',
            subBoardSlug: effectiveSubSlug,
            includeReverted: false,
          })
        : Promise.resolve([]),
      project.rootPath ? isGitRepository(project.rootPath) : Promise.resolve(false),
    ]);

    const activeSubMeta = effectiveSubSlug ? meta.subBoards[effectiveSubSlug] : undefined;

    return {
      activeProject: project,
      resolutionSource: source,
      viewMode,
      masterBoard,
      activeSubBoard,
      subBoards,
      projects,
      pendingProposals,
      writeModes: {
        master: meta.masterWriteMode,
        activeSub: activeSubMeta ? activeSubMeta.writeMode : null,
      },
      undoAvailable: {
        master: masterSnapshots[0] ?? null,
        activeSub: subSnapshots[0] ?? null,
      },
      uiPrefs: meta.uiPrefs,
      gitRepo,
      antigravityConversationsAvailable: isAntigravityConversationAdapterAvailable(),
      formattedContextCapsule: formatContextCapsule({
        projectName: project.name,
        masterBoard,
        activeSubBoard,
      }),
    };
  }

  async executeAppTool(toolName: string, rawArgs: unknown): Promise<AppActionResult> {
    const input = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

    switch (toolName as AppToolName) {
      case 'app_get_state': {
        const args = AppGetStateInputSchema.parse(input);
        const resolved = await this.resolver.resolve({
          projectPath: args.projectPath,
          projectId: args.projectId,
          subBoard: args.subBoardSlug,
          updateLastActive: Boolean(args.projectId || args.projectPath),
        });
        const state = await this.buildStatePayload({
          project: resolved.project,
          source: resolved.source,
          subBoardSlug: resolved.subBoardSlug,
          includeArchived: args.includeArchived ?? true,
        });
        return { text: 'OK', structuredContent: asRecord(state) };
      }

      case 'app_save_board': {
        const args = AppSaveBoardInputSchema.parse(input);
        const saveRes = await this.store.saveBoard({
          projectId: args.projectId,
          scope: args.scope,
          mode: args.mode,
          subBoardSlug: args.subBoardSlug,
          title: args.title,
          goal: args.goal,
          questions: args.questions,
          todos: args.todos,
          notes: args.notes,
          expectedRevision: args.expectedRevision,
          forceOverwrite: args.forceOverwrite,
        });

        const project = await this.store.requireProject(args.projectId);
        const meta = await this.store.globalStore.getProjectMeta(args.projectId);
        const state = await this.buildStatePayload({
          project,
          source: 'explicit',
          subBoardSlug: args.scope === 'sub' ? (args.subBoardSlug ?? null) : meta.activeSubBoardSlug,
          includeArchived: true,
        });

        if (!saveRes.ok) {
          return {
            text: 'CONFLICT',
            structuredContent: asRecord({
              ok: false,
              code: 'CONFLICT',
              expectedRevision: saveRes.expectedRevision,
              diskRevision: saveRes.diskRevision,
              diskBoard: saveRes.diskBoard,
              state,
            }),
          };
        }

        this.onStateChanged?.(state);
        return {
          text: 'SAVED',
          structuredContent: asRecord({ ok: true, board: saveRes.board, state }),
          mutatedState: state,
        };
      }

      case 'app_manage_project': {
        const args = AppManageProjectInputSchema.parse(input);
        let activeProject: ProjectRegistryEntry;

        switch (args.action) {
          case 'add': {
            if (!args.rootPath) throw new Error('rootPath is required for action="add"');
            const stat = await fs.stat(args.rootPath).catch(() => null);
            if (!stat?.isDirectory()) {
              throw new Error(`Directory does not exist: "${args.rootPath}"`);
            }
            activeProject = await this.store.ensureProject(args.rootPath, {
              name: args.name,
              storageMode: args.storageMode,
              masterMode: args.masterMode,
              setActive: true,
            });
            break;
          }
          case 'set_master_mode': {
            if (!args.projectId || !args.masterMode) {
              throw new Error('projectId and masterMode are required for action="set_master_mode"');
            }
            await this.store.setBoardMode(args.projectId, 'project', args.masterMode);
            activeProject = await this.store.requireProject(args.projectId);
            break;
          }
          case 'switch': {
            if (!args.projectId) throw new Error('projectId is required for action="switch"');
            activeProject = await this.store.setActiveProject(args.projectId);
            break;
          }
          case 'rename': {
            if (!args.projectId || !args.name) {
              throw new Error('projectId and name are required for action="rename"');
            }
            activeProject = await this.store.renameProject(args.projectId, args.name);
            break;
          }
          case 'remove': {
            if (!args.projectId) throw new Error('projectId is required for action="remove"');
            await this.store.removeProject(args.projectId);
            activeProject = await this.store.ensureProject(null, { setActive: true });
            break;
          }
          case 'set_storage_mode': {
            if (!args.projectId || !args.storageMode) {
              throw new Error('projectId and storageMode are required for action="set_storage_mode"');
            }
            activeProject = await this.store.switchStorageMode(args.projectId, args.storageMode);
            break;
          }
          case 'set_git_excluded': {
            if (!args.projectId || typeof args.gitExcluded !== 'boolean') {
              throw new Error('projectId and gitExcluded are required for action="set_git_excluded"');
            }
            const res = await this.store.setGitExcluded(args.projectId, args.gitExcluded);
            activeProject = res.project;
            break;
          }
          case 'update_ui_prefs': {
            if (!args.projectId || !args.uiPrefs) {
              throw new Error('projectId and uiPrefs are required for action="update_ui_prefs"');
            }
            await this.store.updateUiPrefs(args.projectId, args.uiPrefs);
            activeProject = await this.store.requireProject(args.projectId);
            break;
          }
        }

        const meta = await this.store.discoverSubBoards(activeProject.projectId);
        const state = await this.buildStatePayload({
          project: activeProject,
          source: 'explicit',
          subBoardSlug: meta.activeSubBoardSlug,
          includeArchived: true,
        });

        this.onStateChanged?.(state);
        return {
          text: 'OK',
          structuredContent: asRecord({ ok: true, state }),
          mutatedState: state,
        };
      }

      case 'app_manage_sub_board': {
        const args = AppManageSubBoardInputSchema.parse(input);
        const project = await this.store.requireProject(args.projectId);
        let nextSubSlug: string | null | undefined;

        switch (args.action) {
          case 'create': {
            if (!args.title) throw new Error('title is required for action="create"');
            const created = await this.store.createSubBoard(args.projectId, {
              title: args.title,
              slug: args.slug ?? undefined,
              mode: args.mode,
              goal: args.goal,
              questions: args.questions,
              todos: args.todos,
              notes: args.notes,
              conversationId: args.conversationId,
            });
            nextSubSlug = created.meta.slug;
            break;
          }
          case 'set_mode': {
            if (!args.slug || !args.mode) {
              throw new Error('slug and mode are required for action="set_mode"');
            }
            await this.store.setBoardMode(args.projectId, 'sub', args.mode, args.slug);
            nextSubSlug = args.slug;
            break;
          }
          case 'select': {
            const target = args.slug ?? null;
            await this.store.selectSubBoard(args.projectId, target);
            nextSubSlug = target;
            break;
          }
          case 'rename': {
            if (!args.slug || !args.title) {
              throw new Error('slug and title are required for action="rename"');
            }
            await this.store.renameSubBoard(args.projectId, args.slug, args.title);
            nextSubSlug = args.slug;
            break;
          }
          case 'archive': {
            if (!args.slug) throw new Error('slug is required for action="archive"');
            await this.store.setSubBoardStatus(args.projectId, args.slug, 'archived');
            break;
          }
          case 'restore': {
            if (!args.slug) throw new Error('slug is required for action="restore"');
            await this.store.setSubBoardStatus(args.projectId, args.slug, 'active');
            await this.store.selectSubBoard(args.projectId, args.slug);
            nextSubSlug = args.slug;
            break;
          }
          case 'pin': {
            if (!args.slug) throw new Error('slug is required for action="pin"');
            await this.store.setSubBoardPinned(args.projectId, args.slug, true);
            break;
          }
          case 'unpin': {
            if (!args.slug) throw new Error('slug is required for action="unpin"');
            await this.store.setSubBoardPinned(args.projectId, args.slug, false);
            break;
          }
          case 'reorder': {
            if (!args.orderedSlugs) throw new Error('orderedSlugs is required for action="reorder"');
            await this.store.reorderSubBoards(args.projectId, args.orderedSlugs);
            break;
          }
          case 'delete': {
            if (!args.slug) throw new Error('slug is required for action="delete"');
            await this.store.deleteSubBoard(args.projectId, args.slug);
            break;
          }
          case 'promote_todo': {
            if (!args.slug || !args.todoId) {
              throw new Error('slug and todoId are required for action="promote_todo"');
            }
            await this.store.promoteTodoToMaster(args.projectId, args.slug, args.todoId, {
              removeFromSub: args.removeFromSub ?? false,
            });
            nextSubSlug = args.slug;
            break;
          }
          case 'link_conversation': {
            if (!args.slug || !args.conversationId) {
              throw new Error('slug and conversationId are required for action="link_conversation"');
            }
            await this.store.linkConversation(args.projectId, args.slug, args.conversationId);
            nextSubSlug = args.slug;
            break;
          }
          case 'unlink_conversation': {
            if (!args.slug || !args.conversationId) {
              throw new Error('slug and conversationId are required for action="unlink_conversation"');
            }
            await this.store.unlinkConversation(args.projectId, args.slug, args.conversationId);
            nextSubSlug = args.slug;
            break;
          }
        }

        const meta = await this.store.discoverSubBoards(args.projectId);
        const state = await this.buildStatePayload({
          project,
          source: 'explicit',
          subBoardSlug: nextSubSlug !== undefined ? nextSubSlug : meta.activeSubBoardSlug,
          includeArchived: true,
        });

        this.onStateChanged?.(state);
        return {
          text: 'OK',
          structuredContent: asRecord({ ok: true, state }),
          mutatedState: state,
        };
      }

      case 'app_resolve_proposal': {
        const args = AppResolveProposalInputSchema.parse(input);
        const res = await this.proposalEngine.resolveProposal({
          projectId: args.projectId,
          proposalId: args.proposalId,
          decision: args.decision,
          selectedOps: args.selectedOps,
        });

        const project = await this.store.requireProject(args.projectId);
        const meta = await this.store.discoverSubBoards(args.projectId);
        const state = await this.buildStatePayload({
          project,
          source: 'explicit',
          subBoardSlug: meta.activeSubBoardSlug,
          includeArchived: true,
        });

        this.onStateChanged?.(state);
        return {
          text: 'OK',
          structuredContent: asRecord({
            ok: true,
            proposal: res.proposal,
            appliedResults: res.appliedResults,
            state,
          }),
          mutatedState: state,
        };
      }

      case 'app_set_write_mode': {
        const args = AppSetWriteModeInputSchema.parse(input);
        await this.store.setWriteMode(args.projectId, args.scope, args.writeMode, args.subBoardSlug);
        const project = await this.store.requireProject(args.projectId);
        const meta = await this.store.globalStore.getProjectMeta(args.projectId);
        const state = await this.buildStatePayload({
          project,
          source: 'explicit',
          subBoardSlug: args.scope === 'sub' ? (args.subBoardSlug ?? null) : meta.activeSubBoardSlug,
          includeArchived: true,
        });

        this.onStateChanged?.(state);
        return {
          text: 'OK',
          structuredContent: asRecord({ ok: true, state }),
          mutatedState: state,
        };
      }

      case 'app_undo_last_direct_write': {
        const args = AppUndoLastDirectWriteInputSchema.parse(input);
        const res = await this.proposalEngine.undoLastDirectWrite({
          projectId: args.projectId,
          scope: args.scope,
          subBoardSlug: args.subBoardSlug,
          snapshotId: args.snapshotId,
        });

        const project = await this.store.requireProject(args.projectId);
        const meta = await this.store.globalStore.getProjectMeta(args.projectId);
        const state = await this.buildStatePayload({
          project,
          source: 'explicit',
          subBoardSlug: args.scope === 'sub' ? (args.subBoardSlug ?? null) : meta.activeSubBoardSlug,
          includeArchived: true,
        });

        this.onStateChanged?.(state);
        return {
          text: 'REVERTED',
          structuredContent: asRecord({ ok: true, revertedSnapshot: res.snapshot, state }),
          mutatedState: state,
        };
      }

      case 'app_list_antigravity_conversations': {
        const args = AppListAntigravityConversationsInputSchema.parse(input);
        const res = await listAntigravityConversations({ pageSize: args.pageSize });
        return {
          text: res.available ? 'OK' : 'UNAVAILABLE',
          structuredContent: asRecord(res),
        };
      }

      case 'app_scan_project_docs': {
        const args = AppScanProjectDocsInputSchema.parse(input);
        const project = await this.store.requireProject(args.projectId);
        if (!project.rootPath) {
          return {
            text: 'OK',
            structuredContent: asRecord({ ok: true, files: [] }),
          };
        }
        const files = await scanProjectDocuments(project.rootPath);
        return {
          text: 'OK',
          structuredContent: asRecord({ ok: true, files }),
        };
      }

      case 'app_import_document': {
        const args = AppImportDocumentInputSchema.parse(input);
        const project = await this.store.requireProject(args.projectId);

        let content: string;
        let sourceLabel = args.sourceLabel?.trim();

        if (args.filePath) {
          if (!project.rootPath) {
            throw new Error('Cannot read relative project document for Global Scratchpad');
          }
          const loaded = await readProjectDocumentFile(project.rootPath, args.filePath);
          content = loaded.content;
          sourceLabel = sourceLabel || loaded.relativePath;
        } else if (args.rawContent) {
          content = args.rawContent;
          sourceLabel = sourceLabel || '粘贴内容';
        } else {
          throw new Error('Either filePath or rawContent must be provided');
        }

        const existingBoard = await this.store.readBoard(
          args.projectId,
          args.scope,
          args.scope === 'sub' ? args.subBoardSlug : undefined,
        );

        const extracted = extractOperationsFromDocument(content, {
          sourceLabel,
          boardMode: existingBoard.mode,
          includeGoal: args.includeGoal ?? true,
          includeQuestions: args.includeQuestions ?? existingBoard.mode === 'learning',
          includeTodos: args.includeTodos ?? true,
          includeNotes: args.includeNotes ?? true,
          includeCompletedTodos: args.includeCompletedTodos ?? false,
          existingBoard,
        });

        const meta = await this.store.globalStore.getProjectMeta(args.projectId);

        if (extracted.operations.length === 0) {
          const state = await this.buildStatePayload({
            project,
            source: 'explicit',
            subBoardSlug: args.scope === 'sub' ? (args.subBoardSlug ?? null) : meta.activeSubBoardSlug,
            includeArchived: true,
          });
          return {
            text: 'NO_NEW_ITEMS',
            structuredContent: asRecord({
              ok: true,
              proposal: null,
              stats: extracted.stats,
              summary: extracted.summary,
              state,
            }),
          };
        }

        // Document imports ALWAYS require explicit human confirmation via the Proposal Queue
        const submitted = await this.proposalEngine.submitUpdate({
          projectId: args.projectId,
          scope: args.scope,
          subBoardSlug: args.scope === 'sub' ? args.subBoardSlug : undefined,
          summary: extracted.summary,
          operations: extracted.operations,
          forceQueue: true,
        });

        const state = await this.buildStatePayload({
          project,
          source: 'explicit',
          subBoardSlug: args.scope === 'sub' ? (args.subBoardSlug ?? null) : meta.activeSubBoardSlug,
          includeArchived: true,
        });

        this.onStateChanged?.(state);
        return {
          text: 'QUEUED',
          structuredContent: asRecord({
            ok: true,
            proposal: submitted.mode === 'queued_for_approval' ? submitted.proposal : null,
            stats: extracted.stats,
            summary: extracted.summary,
            state,
          }),
          mutatedState: state,
        };
      }

      case 'app_export_report': {
        const args = AppExportReportInputSchema.parse(input);
        const project = await this.store.requireProject(args.projectId);
        const includeArchived = args.includeArchived ?? true;
        const [masterBoard, subSummaries] = await Promise.all([
          this.store.readBoard(project.projectId, 'project'),
          this.store.listSubBoards(project.projectId, { includeArchived }),
        ]);

        const subBoards = await Promise.all(
          subSummaries.map(async (summary) => ({
            summary,
            board: await this.store.readBoard(project.projectId, 'sub', summary.slug),
          })),
        );

        const report = formatWeeklyReportMarkdown({
          projectName: project.name,
          masterBoard,
          subBoards,
        });

        return {
          text: report.markdown,
          structuredContent: asRecord({
            ok: true,
            markdown: report.markdown,
            stats: report.stats,
          }),
        };
      }

      default:
        throw new Error(`Unknown app tool: "${toolName}"`);
    }
  }
}
