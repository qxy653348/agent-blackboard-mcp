import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  APP_RESOURCE_MIME_TYPE,
  APP_RESOURCE_URI,
} from '../shared/constants.js';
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
  ListBlackboardsInputSchema,
  OpenBlackboardInputSchema,
  ProposeBlackboardUpdateInputSchema,
  ReadBlackboardInputSchema,
  ReviewProposalInputSchema,
} from '../shared/schemas.js';
import {
  BlackboardActionRouter,
  type AppToolName,
} from './bridge/action-router.js';
import { LocalHttpBridge } from './bridge/http-bridge.js';
import { launchOrFocusOverlay } from './bridge/overlay-launcher.js';
import {
  formatBlackboardListText,
  formatBoardText,
} from './domain/context-formatter.js';
import { ContextResolver } from './domain/context-resolver.js';
import { ProposalEngine } from './domain/proposal-engine.js';
import { readTextFileIfExists } from './storage/atomic-fs.js';
import { BoardFileWatcher } from './storage/board-watcher.js';
import { HybridStore } from './storage/hybrid-store.js';

export interface BlackboardMcpServerOptions {
  version?: string;
  dataDir?: string;
  defaultProjectPath?: string;
  uiHtmlPath?: string;
  overlayExePath?: string;
  disableOverlaySpawn?: boolean;
  loadUiHtml?: () => Promise<string>;
}

export interface BlackboardServerBundle {
  server: McpServer;
  store: HybridStore;
  resolver: ContextResolver;
  proposalEngine: ProposalEngine;
  actionRouter: BlackboardActionRouter;
  bridge: LocalHttpBridge;
  close: () => Promise<void>;
}

const APP_ONLY_META = {
  ui: {
    visibility: ['app'] as const,
  },
};

const UI_RESOURCE_META = {
  ui: {
    prefersBorder: false,
  },
  'com.google.antigravity/ui': {
    scrollable: true,
  },
};

const FALLBACK_UI_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>Agent Blackboard</title></head>
  <body style="font-family:system-ui,sans-serif;padding:16px">
    <h2>Agent Blackboard UI bundle not found</h2>
    <p>Run <code>npm run build:ui</code> to build <code>dist/ui/app.html</code>.</p>
  </body>
</html>`;

export async function resolveDefaultUiHtml(explicitPath?: string): Promise<string> {
  const envHtmlPath = process.env.AGENT_BLACKBOARD_APP_HTML?.trim();
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    envHtmlPath,
    explicitPath,
    path.resolve(currentDir, '../ui/app.html'),
    path.resolve(currentDir, '../../dist/ui/app.html'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    const content = await readTextFileIfExists(candidate);
    if (content && content.trim().length > 0) {
      return content;
    }
  }

  return FALLBACK_UI_HTML;
}

function toolError(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text', text: `Error: ${message}` }],
  };
}

function asStructured(value: unknown): Record<string, unknown> {
  return value as unknown as Record<string, unknown>;
}

/**
 * Creates the Agent Blackboard MCP Server backed by:
 * - Hybrid pure-Markdown project storage + global metadata/proposal engine
 * - Local loopback HTTP + SSE bridge driving the native floating Desktop Pet overlay
 * - 5 concise model-visible tools (`open_blackboard` launches/focuses the floating overlay
 *   without occupying Antigravity's docked side pane or full-page sidebar)
 */
export function createBlackboardMcpServer(
  options?: BlackboardMcpServerOptions,
): BlackboardServerBundle {
  const version = options?.version ?? '0.5.0';
  const store = new HybridStore(options?.dataDir);
  const proposalEngine = new ProposalEngine(store);

  const server = new McpServer({
    name: 'agent-blackboard',
    version,
  });

  const resolver = new ContextResolver(store, {
    defaultProjectPath: options?.defaultProjectPath,
    listRootUris: async () => {
      const caps = server.server.getClientCapabilities();
      if (!caps?.roots) return [];
      const res = await server.server.listRoots();
      return res.roots.map((r) => r.uri);
    },
  });

  const actionRouter = new BlackboardActionRouter({
    store,
    resolver,
    proposalEngine,
  });

  const loadUiHtml = options?.loadUiHtml
    ? options.loadUiHtml
    : () => resolveDefaultUiHtml(options?.uiHtmlPath);

  const bridge = new LocalHttpBridge({
    router: actionRouter,
    dataDir: store.globalStore.dataDir,
    version,
    loadUiHtml,
  });

  const watcher = new BoardFileWatcher({
    onExternalChange: async (projectId) => {
      await notifyOverlayOfProjectChange(projectId);
    },
  });

  function syncWatcherToProject(project: {
    projectId: string;
    name: string;
    rootPath: string | null;
    storageMode: 'hybrid' | 'global-only';
    gitExcluded: boolean;
    createdAt: string;
    lastOpenedAt: string;
  }): void {
    watcher.watchProject(project.projectId, store.getBoardBaseDir(project));
  }

  actionRouter.setOnStateChanged((nextState) => {
    watcher.markInternalWrite();
    syncWatcherToProject(nextState.activeProject);
    bridge.broadcastState(nextState);
  });

  bridge.setWindowControlHandler(async (cmd) => {
    if (cmd.action === 'hide') {
      const overlay = await launchOrFocusOverlay({
        bridge,
        dataDir: store.globalStore.dataDir,
        action: 'hide',
        overlayExePath: options?.overlayExePath,
        disableSpawn: options?.disableOverlaySpawn,
      });
      return { overlay };
    }

    const resolved = await resolver.resolve({
      projectPath: cmd.projectPath,
      projectId: cmd.projectId,
      subBoard: cmd.subBoard,
      updateLastActive: Boolean(cmd.projectPath || cmd.projectId),
    });
    if (cmd.subBoard && resolved.subBoardSlug) {
      await store.selectSubBoard(resolved.project.projectId, resolved.subBoardSlug);
    }

    const state = await actionRouter.buildStatePayload({
      project: resolved.project,
      source: resolved.source,
      subBoardSlug: resolved.subBoardSlug,
      includeArchived: true,
    });
    syncWatcherToProject(resolved.project);

    const overlay = await launchOrFocusOverlay({
      bridge,
      dataDir: store.globalStore.dataDir,
      action: cmd.action,
      companion: cmd.companion,
      anchorX: cmd.anchorX,
      anchorY: cmd.anchorY,
      focus: {
        projectId: resolved.project.projectId,
        subBoardSlug: resolved.subBoardSlug,
        expand: true,
        anchorX: cmd.anchorX,
        anchorY: cmd.anchorY,
      },
      startCollapsed: false,
      overlayExePath: options?.overlayExePath,
      disableSpawn: options?.disableOverlaySpawn,
    });

    bridge.broadcastState(state);
    return { overlay, badge: bridge.buildBadgeSummary(state) };
  });

  async function notifyOverlayOfProjectChange(
    projectId: string,
    subBoardSlug?: string | null,
  ): Promise<void> {
    if (!bridge.isRunning() || !bridge.hasConnectedClients()) return;
    try {
      const project = await store.requireProject(projectId);
      const meta = await store.discoverSubBoards(projectId);
      const nextState = await actionRouter.buildStatePayload({
        project,
        source: 'explicit',
        subBoardSlug: subBoardSlug !== undefined ? subBoardSlug : meta.activeSubBoardSlug,
        includeArchived: true,
      });
      bridge.broadcastState(nextState);
    } catch {
      // Non-fatal live push failure
    }
  }

  // Keep UI resource readable for standard MCP clients/inspectors
  server.registerResource(
    'Agent Blackboard UI',
    APP_RESOURCE_URI,
    {
      description: 'Agent Blackboard single-file HTML interface.',
      mimeType: APP_RESOURCE_MIME_TYPE,
      _meta: UI_RESOURCE_META,
    },
    async (uri) => {
      const html = await loadUiHtml();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: APP_RESOURCE_MIME_TYPE,
            text: html,
            _meta: UI_RESOURCE_META,
          },
        ],
      };
    },
  );

  // =========================================================================
  // Model-visible tools (5 core tools — desktop floating overlay driven)
  // Every registered MCP tool MUST declare explicit inline boolean annotations
  // (readOnlyHint, destructiveHint, idempotentHint, openWorldHint) — enforced
  // by tests/mcp-server.test.ts so future tools never miss them.
  // =========================================================================

  server.registerTool(
    'open_blackboard',
    {
      title: 'Open Floating Blackboard',
      description:
        'Launch or focus the floating Desktop Pet Blackboard window (always-on-top, draggable anywhere, freely resizable, collapsible into a compact pet orb) for the active project or specified sub-board without occupying the IDE side pane.',
      inputSchema: OpenBlackboardInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const resolved = await resolver.resolve({
          projectPath: args.projectPath,
          projectId: args.projectId,
          subBoard: args.subBoard,
          conversationId: args.conversationId,
          updateLastActive: true,
        });

        let selectedSubSlug = resolved.subBoardSlug;
        if (args.view === 'project') {
          selectedSubSlug = null;
          await store.selectSubBoard(resolved.project.projectId, null);
        } else if (args.subBoard && selectedSubSlug) {
          await store.selectSubBoard(resolved.project.projectId, selectedSubSlug);
        }

        const state = await actionRouter.buildStatePayload({
          project: resolved.project,
          source: resolved.source,
          subBoardSlug: selectedSubSlug,
          viewMode: args.view ?? 'auto',
          includeArchived: true,
        });

        const overlay = await launchOrFocusOverlay({
          bridge,
          dataDir: store.globalStore.dataDir,
          focus: {
            projectId: resolved.project.projectId,
            subBoardSlug: selectedSubSlug,
            expand: true,
          },
          startCollapsed: false,
          overlayExePath: options?.overlayExePath,
          disableSpawn: options?.disableOverlaySpawn,
        });

        syncWatcherToProject(resolved.project);
        bridge.broadcastState(state);

        const previewBoard = state.activeSubBoard ?? state.masterBoard;
        const statusLine = overlay.alreadyOpen
          ? 'Floating Blackboard focused on desktop.'
          : overlay.launched
            ? 'Floating Blackboard launched on desktop.'
            : `Local Blackboard UI ready at ${overlay.url}`;

        const previewLines = [
          statusLine,
          '',
          formatBoardText(previewBoard, { includeCompleted: true }),
        ];
        if (state.pendingProposals.length > 0) {
          previewLines.push(
            '',
            `Pending AI proposals awaiting approval: ${state.pendingProposals.length}`,
          );
        }

        return {
          content: [{ type: 'text', text: previewLines.join('\n') }],
          structuredContent: asStructured({
            overlay,
            ...state,
          }),
        };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  server.registerTool(
    'read_blackboard',
    {
      title: 'Read Blackboard',
      description:
        'Read-only access to the project master blackboard and/or active sub-board in either Task Mode (Goal, TODOs, Notes) or Learning Mode (Understanding/Feynman summary, Open Questions, 3-state Concepts [new/fuzzy/mastered + detail], and Pitfalls), including item IDs and custom sections. Zero side effects.',
      inputSchema: ReadBlackboardInputSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const resolved = await resolver.resolve({
          projectPath: args.projectPath,
          projectId: args.projectId,
          subBoard: args.subBoard,
          conversationId: args.conversationId,
          updateLastActive: false,
        });

        const scope = args.scope ?? 'both';
        const includeCompleted = args.includeCompleted ?? true;
        const masterBoard = await store.readBoard(resolved.project.projectId, 'project');
        const subBoards = await store.listSubBoards(resolved.project.projectId);
        const subBoard = resolved.subBoardSlug
          ? await store.readBoard(resolved.project.projectId, 'sub', resolved.subBoardSlug)
          : null;

        const textParts: string[] = [];
        if (scope === 'project' || scope === 'both') {
          textParts.push(
            formatBoardText(masterBoard, { includeCompleted, includeIds: true }),
          );
        }
        if (scope === 'sub' || scope === 'both') {
          if (subBoard) {
            textParts.push(
              formatBoardText(subBoard, { includeCompleted, includeIds: true }),
            );
          } else if (scope === 'sub') {
            textParts.push(
              args.subBoard
                ? `Sub-board "${args.subBoard}" was not found in project "${resolved.project.name}".`
                : `No active sub-board is selected for project "${resolved.project.name}".`,
            );
          }
        }

        return {
          content: [{ type: 'text', text: textParts.join('\n\n---\n\n') }],
          structuredContent: asStructured({
            project: resolved.project,
            resolutionSource: resolved.source,
            masterBoard: scope === 'sub' ? null : masterBoard,
            subBoard: scope === 'project' ? null : subBoard,
            subBoards,
          }),
        };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  server.registerTool(
    'propose_blackboard_update',
    {
      title: 'Propose Blackboard Update',
      description:
        'Submit structured update operations to a Task or Learning blackboard: set_goal (Goal or Feynman Understanding), set_board_mode (task | learning), add_todo / update_todo / toggle_todo / set_concept_mastery / remove_todo (TODOs or 3-state Concepts with optional mastery: new | fuzzy | mastered and flashcard detail), add_question / resolve_question (with optional convertToConcept) / update_question / remove_question, add_note / update_note / remove_note (Notes or Pitfalls), and create_sub_board (with optional mode). Queued for human approval by default.',
      inputSchema: ProposeBlackboardUpdateInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const resolved = await resolver.resolve({
          projectPath: args.projectPath,
          projectId: args.projectId,
          subBoard: args.subBoard,
          updateLastActive: false,
        });

        const onlyCreateSubBoard = args.operations.every((op) => op.op === 'create_sub_board');
        let targetSubSlug: string | undefined;

        if (args.scope === 'sub') {
          if (args.subBoard && resolved.requestedSubBoardNotFound && !onlyCreateSubBoard) {
            throw new Error(
              `Sub-board "${args.subBoard}" not found. Use list_blackboards to inspect existing sub-boards or include a create_sub_board operation.`,
            );
          }
          targetSubSlug = resolved.subBoardSlug ?? undefined;
          if (!targetSubSlug && !onlyCreateSubBoard) {
            throw new Error(
              'No active sub-board found. Specify subBoard, switch to a sub-board, or use a create_sub_board operation.',
            );
          }
        }

        watcher.markInternalWrite();
        const result = await proposalEngine.submitUpdate({
          projectId: resolved.project.projectId,
          scope: args.scope,
          subBoardSlug: targetSubSlug,
          summary: args.summary,
          operations: args.operations,
        });

        await notifyOverlayOfProjectChange(resolved.project.projectId, targetSubSlug);

        if (result.mode === 'queued_for_approval') {
          const targetLabel =
            args.scope === 'project'
              ? `project master board (${resolved.project.name})`
              : `sub-board "${targetSubSlug}"`;
          return {
            content: [
              {
                type: 'text',
                text: `Queued proposal ${result.proposal.id} for human approval on ${targetLabel} (${result.proposal.operations.length} operation(s)): "${result.proposal.summary}". The Markdown file was not modified yet.`,
              },
            ],
            structuredContent: asStructured({
              status: 'queued_for_approval',
              proposalId: result.proposal.id,
              proposal: result.proposal,
            }),
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Applied ${result.results.filter((r) => r.applied).length}/${result.results.length} operation(s) directly (${result.snapshot ? `undo snapshot: ${result.snapshot.id}` : 'new sub-board created'}).`,
            },
          ],
          structuredContent: asStructured({
            status: 'applied_directly',
            snapshotId: result.snapshot?.id ?? null,
            board: result.board,
            createdSubBoards: result.createdSubBoards,
            results: result.results,
          }),
        };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  server.registerTool(
    'list_blackboards',
    {
      title: 'List Blackboards',
      description:
        'List all registered blackboard projects and the sub-boards belonging to the current or specified project (with open TODO and pending proposal counts).',
      inputSchema: ListBlackboardsInputSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const resolved = await resolver.resolve({
          projectPath: args.projectPath,
          projectId: args.projectId,
          updateLastActive: false,
        });
        const [projects, subBoards] = await Promise.all([
          store.listProjects(),
          store.listSubBoards(resolved.project.projectId, {
            includeArchived: args.includeArchived ?? false,
          }),
        ]);

        return {
          content: [
            {
              type: 'text',
              text: formatBlackboardListText(projects, resolved.project.projectId, subBoards),
            },
          ],
          structuredContent: asStructured({
            activeProjectId: resolved.project.projectId,
            resolutionSource: resolved.source,
            projects,
            subBoards,
          }),
        };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  server.registerTool(
    'review_proposal',
    {
      title: 'Review Proposal (Text Fallback)',
      description:
        'Fallback tool for text-only MCP hosts without UI. ONLY call this tool when the user explicitly instructs you to accept or dismiss a specific pending proposal. NEVER approve or dismiss AI proposals autonomously without explicit user instruction.',
      inputSchema: ReviewProposalInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const resolved = await resolver.resolve({
          projectPath: args.projectPath,
          projectId: args.projectId,
          updateLastActive: false,
        });

        watcher.markInternalWrite();
        const res = await proposalEngine.resolveProposal({
          projectId: resolved.project.projectId,
          proposalId: args.proposalId,
          decision: args.action,
        });

        await notifyOverlayOfProjectChange(resolved.project.projectId);

        const summaryText =
          args.action === 'accept'
            ? `Accepted proposal ${res.proposal.id} (${res.appliedResults.filter((r) => r.applied).length} operation(s) applied).`
            : `Dismissed proposal ${res.proposal.id}. No Markdown files were modified.`;

        return {
          content: [{ type: 'text', text: summaryText }],
          structuredContent: asStructured(res),
        };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  // =========================================================================
  // App-only tools (11 tools delegating to shared BlackboardActionRouter)
  // Every tool must keep all four explicit boolean annotations in sync with
  // its handler behavior.
  // =========================================================================

  const makeAppHandler =
    (name: AppToolName) =>
    async (args: unknown): Promise<CallToolResult> => {
      try {
        const res = await actionRouter.executeAppTool(name, args);
        return {
          content: [{ type: 'text', text: res.text }],
          structuredContent: res.structuredContent,
        };
      } catch (err) {
        return toolError(err);
      }
    };

  server.registerTool(
    'app_get_state',
    {
      title: 'App: Get State',
      description: 'Fetch latest blackboard state payload for the UI.',
      inputSchema: AppGetStateInputSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_get_state'),
  );
  server.registerTool(
    'app_save_board',
    {
      title: 'App: Save Board',
      description: 'Persist human edits from the Blackboard UI with optimistic revision checking.',
      inputSchema: AppSaveBoardInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_save_board'),
  );
  server.registerTool(
    'app_manage_project',
    {
      title: 'App: Manage Project',
      description: 'Add, switch, rename, remove projects, change storage mode, git exclude, or UI prefs.',
      inputSchema: AppManageProjectInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_manage_project'),
  );
  server.registerTool(
    'app_manage_sub_board',
    {
      title: 'App: Manage Sub-board',
      description: 'Create, select, rename, archive/restore, pin, reorder, delete, link conversation, or promote TODO.',
      inputSchema: AppManageSubBoardInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_manage_sub_board'),
  );
  server.registerTool(
    'app_resolve_proposal',
    {
      title: 'App: Resolve Proposal',
      description: 'Accept (all, subset, or inline-edited) or dismiss a pending AI proposal from the UI.',
      inputSchema: AppResolveProposalInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_resolve_proposal'),
  );
  server.registerTool(
    'app_set_write_mode',
    {
      title: 'App: Set Write Mode',
      description: 'Toggle proposal vs direct write mode for a master board or sub-board.',
      inputSchema: AppSetWriteModeInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_set_write_mode'),
  );
  server.registerTool(
    'app_undo_last_direct_write',
    {
      title: 'App: Undo Direct Write',
      description: 'Revert the latest (or specified) direct AI write from snapshots.',
      inputSchema: AppUndoLastDirectWriteInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_undo_last_direct_write'),
  );
  server.registerTool(
    'app_list_antigravity_conversations',
    {
      title: 'App: List Antigravity Conversations',
      description: 'Optionally fetch recent local Antigravity conversations for sub-board linking.',
      inputSchema: AppListAntigravityConversationsInputSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_list_antigravity_conversations'),
  );
  server.registerTool(
    'app_scan_project_docs',
    {
      title: 'App: Scan Project Docs',
      description: 'Scan the active project for Markdown/text requirement and TODO documents.',
      inputSchema: AppScanProjectDocsInputSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_scan_project_docs'),
  );
  server.registerTool(
    'app_import_document',
    {
      title: 'App: Import Document to Proposal Queue',
      description:
        'Extract Goal, TODOs, and Notes from a project document or pasted text into a pending proposal for human confirmation.',
      inputSchema: AppImportDocumentInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_import_document'),
  );
  server.registerTool(
    'app_export_report',
    {
      title: 'App: Export Project Report',
      description:
        'Generate a concise Markdown progress/weekly report summarizing the project master board and sub-boards.',
      inputSchema: AppExportReportInputSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: APP_ONLY_META,
    },
    makeAppHandler('app_export_report'),
  );

  return {
    server,
    store,
    resolver,
    proposalEngine,
    actionRouter,
    bridge,
    close: async () => {
      watcher.close();
      await bridge.close();
      await server.close();
    },
  };
}
