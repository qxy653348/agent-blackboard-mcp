import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  APP_RESOURCE_MIME_TYPE,
  APP_RESOURCE_URI,
  GLOBAL_PROJECT_ID,
} from '../src/shared/constants.js';
import type { BlackboardStatePayload } from '../src/shared/types.js';
import { listAntigravityConversations } from '../src/server/adapters/antigravity-conv.js';
import { buildTodoDispatchPrompt } from '../src/server/domain/context-formatter.js';
import { createBlackboardMcpServer } from '../src/server/mcp-server.js';
import { pathToFileUri } from '../src/server/storage/atomic-fs.js';

describe('MCP Server integration (InMemoryTransport)', () => {
  let tmpRoot: string;
  let dataDir: string;
  let workspaceDir: string;
  let client: Client;
  let closeAll: () => Promise<void>;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-mcp-int-'));
    dataDir = path.join(tmpRoot, 'data');
    workspaceDir = path.join(tmpRoot, 'demo-workspace');
    await fs.mkdir(path.join(workspaceDir, '.git', 'info'), { recursive: true });

    const bundle = createBlackboardMcpServer({
      version: '0.1.0-test',
      dataDir,
      disableOverlaySpawn: true,
      loadUiHtml: async () => '<!doctype html><html><head></head><body>Mock UI</body></html>',
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test-host', version: '1.0.0' }, { capabilities: { roots: {} } });

    await bundle.server.connect(serverTransport);
    await client.connect(clientTransport);

    closeAll = async () => {
      await client.close();
      await bundle.close();
    };
  });

  afterEach(async () => {
    await closeAll();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('registers ui://blackboard/app.html resource and separates 5 model tools from 11 app-only tools', async () => {
    const resources = await client.listResources();
    const uiRes = resources.resources.find((r) => r.uri === APP_RESOURCE_URI);
    expect(uiRes).toBeDefined();
    expect(uiRes?.mimeType).toBe(APP_RESOURCE_MIME_TYPE);

    const readRes = await client.readResource({ uri: APP_RESOURCE_URI });
    expect(readRes.contents).toHaveLength(1);
    const first = readRes.contents[0] as { text?: string; mimeType?: string; _meta?: Record<string, unknown> };
    expect(first.mimeType).toBe(APP_RESOURCE_MIME_TYPE);
    expect(first.text).toContain('Mock UI');
    expect((first._meta?.ui as { prefersBorder?: boolean })?.prefersBorder).toBe(false);

    const tools = await client.listTools();
    const toolMap = new Map(tools.tools.map((t) => [t.name, t]));

    const modelTools = [
      'open_blackboard',
      'read_blackboard',
      'propose_blackboard_update',
      'list_blackboards',
      'review_proposal',
    ];
    const appOnlyTools = [
      'app_get_state',
      'app_save_board',
      'app_manage_project',
      'app_manage_sub_board',
      'app_resolve_proposal',
      'app_set_write_mode',
      'app_undo_last_direct_write',
      'app_list_antigravity_conversations',
      'app_scan_project_docs',
      'app_import_document',
      'app_export_report',
    ];

    expect(tools.tools.length).toBe(modelTools.length + appOnlyTools.length);

    for (const name of modelTools) {
      const tool = toolMap.get(name);
      expect(tool).toBeDefined();
      const vis = (tool?._meta?.ui as { visibility?: string[] } | undefined)?.visibility;
      expect(vis).toBeUndefined();
    }

    for (const name of appOnlyTools) {
      const tool = toolMap.get(name);
      expect(tool).toBeDefined();
      expect((tool?._meta?.ui as { visibility?: string[] })?.visibility).toEqual(['app']);
    }

    const openTool = toolMap.get('open_blackboard')!;
    // Floating desktop-pet mode intentionally omits docked aux_pane/global entrypoints
    expect(openTool._meta?.['com.google.antigravity/ui']).toBeUndefined();
  });

  it('serves token-protected loopback HTTP + SSE bridge when open_blackboard is called', async () => {
    client.setRequestHandler(ListRootsRequestSchema, async () => ({
      roots: [{ uri: pathToFileUri(workspaceDir), name: 'demo-workspace' }],
    }));

    const openRes = await client.callTool({ name: 'open_blackboard', arguments: {} });
    expect(openRes.isError).not.toBe(true);
    const payload = openRes.structuredContent as unknown as {
      overlay: { url: string; mode: string };
      activeProject: { projectId: string };
    };

    const bridgeUrl = new URL(payload.overlay.url);
    const token = bridgeUrl.searchParams.get('token')!;
    expect(bridgeUrl.hostname).toBe('127.0.0.1');
    expect(token.length).toBeGreaterThan(20);

    // Unauthorized request must be rejected with 401
    const unauth = await fetch(`${bridgeUrl.origin}/health`);
    expect(unauth.status).toBe(401);

    // Authorized HTML request injects desktop bridge bootstrap config
    const htmlRes = await fetch(payload.overlay.url);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('window.__BLACKBOARD_BRIDGE__');
    expect(html).toContain('Mock UI');

    // Authorized HTTP tool call returns live state
    const stateRes = await fetch(`${bridgeUrl.origin}/api/tool/app_get_state`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Blackboard-Token': token,
      },
      body: JSON.stringify({ includeArchived: true }),
    });
    expect(stateRes.status).toBe(200);
    const stateJson = (await stateRes.json()) as {
      ok: boolean;
      structuredContent: BlackboardStatePayload;
    };
    expect(stateJson.ok).toBe(true);
    expect(stateJson.structuredContent.activeProject.projectId).toBe(
      payload.activeProject.projectId,
    );
  });

  it('opens cleanly with empty {} arguments (falling back to __global__, then resolving MCP roots)', async () => {
    // Roots returns empty initially -> falls back to built-in Global Scratchpad
    client.setRequestHandler(ListRootsRequestSchema, async () => ({ roots: [] }));

    const emptyRes = await client.callTool({ name: 'open_blackboard', arguments: {} });
    expect(emptyRes.isError).not.toBe(true);
    const state1 = emptyRes.structuredContent as unknown as BlackboardStatePayload;
    expect(state1.activeProject.projectId).toBe(GLOBAL_PROJECT_ID);
    expect(state1.resolutionSource).toBe('global');

    // Now advertise workspaceDir via MCP roots/list -> auto-resolves workspace
    client.setRequestHandler(ListRootsRequestSchema, async () => ({
      roots: [{ uri: pathToFileUri(workspaceDir), name: 'demo-workspace' }],
    }));

    const rootRes = await client.callTool({ name: 'open_blackboard', arguments: {} });
    expect(rootRes.isError).not.toBe(true);
    const state2 = rootRes.structuredContent as unknown as BlackboardStatePayload;
    expect(state2.resolutionSource).toBe('roots');
    expect(state2.activeProject.rootPath).toBe(path.resolve(workspaceDir));
    expect(state2.gitRepo).toBe(true);
  });

  it('executes full human edit, conflict detection, sub-board lifecycle, AI proposal approval, and direct-write undo', async () => {
    client.setRequestHandler(ListRootsRequestSchema, async () => ({
      roots: [{ uri: pathToFileUri(workspaceDir), name: 'demo-workspace' }],
    }));

    // 1. Open and get initial state
    const openRes = await client.callTool({ name: 'open_blackboard', arguments: {} });
    const initial = openRes.structuredContent as unknown as BlackboardStatePayload;
    const projectId = initial.activeProject.projectId;

    // 2. Save master board from UI
    const saveRes = await client.callTool({
      name: 'app_save_board',
      arguments: {
        projectId,
        scope: 'project',
        title: 'Demo Workspace',
        goal: 'Ship MCP server',
        todos: [{ id: 'tmp1', text: 'Implement tools', done: false }],
        notes: [{ id: 'n1', text: 'No console.log on stdout' }],
        expectedRevision: initial.masterBoard.revision,
      },
    });
    const savePayload = saveRes.structuredContent as unknown as {
      ok: boolean;
      state: BlackboardStatePayload;
    };
    expect(savePayload.ok).toBe(true);
    expect(savePayload.state.masterBoard.todos).toHaveLength(1);
    expect(savePayload.state.formattedContextCapsule).toContain('Ship MCP server');

    // 3. Simulate external file edit -> stale revision returns CONFLICT
    await fs.appendFile(savePayload.state.masterBoard.filePath, '\n## Links\n- https://example.com\n', 'utf8');
    const conflictRes = await client.callTool({
      name: 'app_save_board',
      arguments: {
        projectId,
        scope: 'project',
        title: 'Demo Workspace',
        goal: 'Stale edit',
        todos: [],
        notes: [],
        expectedRevision: savePayload.state.masterBoard.revision,
      },
    });
    const conflictPayload = conflictRes.structuredContent as unknown as {
      ok: boolean;
      code: string;
    };
    expect(conflictPayload.ok).toBe(false);
    expect(conflictPayload.code).toBe('CONFLICT');

    // 4. Create sub-board via app_manage_sub_board & read via read_blackboard
    const createSubRes = await client.callTool({
      name: 'app_manage_sub_board',
      arguments: {
        action: 'create',
        projectId,
        title: '鉴权改造',
        goal: '统一 token 验证',
        todos: ['拆分中间件'],
      },
    });
    const subPayload = createSubRes.structuredContent as unknown as {
      ok: boolean;
      state: BlackboardStatePayload;
    };
    expect(subPayload.ok).toBe(true);
    expect(subPayload.state.activeSubBoard?.subBoardSlug).toBe('鉴权改造');

    const readRes = await client.callTool({
      name: 'read_blackboard',
      arguments: { projectId, scope: 'both' },
    });
    const readText = (readRes.content as Array<{ text: string }>)[0]!.text;
    expect(readText).toContain('Demo Workspace');
    expect(readText).toContain('鉴权改造');
    expect(readText).toMatch(/\[t_[a-f0-9]{8}\]/);

    // 5. AI submits proposal (queued by default, .md untouched)
    const propRes = await client.callTool({
      name: 'propose_blackboard_update',
      arguments: {
        projectId,
        scope: 'sub',
        subBoard: '鉴权改造',
        summary: 'Add integration test step',
        operations: [
          { op: 'add_todo', text: '补充鉴权集成测试' },
          { op: 'add_note', text: '兼容旧版 Bearer Header' },
        ],
      },
    });
    const propStructured = propRes.structuredContent as unknown as {
      status: string;
      proposalId: string;
    };
    expect(propStructured.status).toBe('queued_for_approval');

    // Approve via app_resolve_proposal with inline edit on op #0
    const acceptRes = await client.callTool({
      name: 'app_resolve_proposal',
      arguments: {
        projectId,
        proposalId: propStructured.proposalId,
        decision: 'accept',
        selectedOps: [
          { index: 0, override: { op: 'add_todo', text: '补充完整鉴权集成测试（已微调）' } },
          { index: 1 },
        ],
      },
    });
    const acceptPayload = acceptRes.structuredContent as unknown as {
      ok: boolean;
      state: BlackboardStatePayload;
    };
    expect(acceptPayload.ok).toBe(true);
    expect(acceptPayload.state.activeSubBoard?.todos.map((t) => t.text)).toContain(
      '补充完整鉴权集成测试（已微调）',
    );
    expect(acceptPayload.state.pendingProposals).toHaveLength(0);

    // 6. Enable direct write on sub-board -> AI writes directly -> Undo restores cleanly
    await client.callTool({
      name: 'app_set_write_mode',
      arguments: {
        projectId,
        scope: 'sub',
        subBoardSlug: '鉴权改造',
        writeMode: 'direct',
      },
    });

    const directRes = await client.callTool({
      name: 'propose_blackboard_update',
      arguments: {
        projectId,
        scope: 'sub',
        subBoard: '鉴权改造',
        summary: 'Quick direct goal tweak',
        operations: [{ op: 'set_goal', goal: 'AI 直接修改的目标' }],
      },
    });
    expect(
      (directRes.structuredContent as unknown as { status: string }).status,
    ).toBe('applied_directly');

    const undoRes = await client.callTool({
      name: 'app_undo_last_direct_write',
      arguments: {
        projectId,
        scope: 'sub',
        subBoardSlug: '鉴权改造',
      },
    });
    const undoPayload = undoRes.structuredContent as unknown as {
      ok: boolean;
      state: BlackboardStatePayload;
    };
    expect(undoPayload.ok).toBe(true);
    expect(undoPayload.state.activeSubBoard?.goal).toBe('统一 token 验证');

    // 7. Text-only fallback review_proposal & list_blackboards & project management
    await client.callTool({
      name: 'app_set_write_mode',
      arguments: { projectId, scope: 'sub', subBoardSlug: '鉴权改造', writeMode: 'proposal' },
    });
    const prop2 = await client.callTool({
      name: 'propose_blackboard_update',
      arguments: {
        projectId,
        scope: 'sub',
        subBoard: '鉴权改造',
        summary: 'Dismissable proposal',
        operations: [{ op: 'add_note', text: 'Temporary' }],
      },
    });
    const prop2Id = (prop2.structuredContent as unknown as { proposalId: string }).proposalId;
    const reviewRes = await client.callTool({
      name: 'review_proposal',
      arguments: { projectId, proposalId: prop2Id, action: 'dismiss' },
    });
    expect(reviewRes.isError).not.toBe(true);

    const listRes = await client.callTool({
      name: 'list_blackboards',
      arguments: { projectId },
    });
    expect((listRes.content as Array<{ text: string }>)[0]!.text).toContain('鉴权改造');

    const gitRes = await client.callTool({
      name: 'app_manage_project',
      arguments: { action: 'set_git_excluded', projectId, gitExcluded: true },
    });
    expect(
      (gitRes.structuredContent as unknown as { state: BlackboardStatePayload }).state.activeProject
        .gitExcluded,
    ).toBe(true);

    const convRes = await client.callTool({
      name: 'app_list_antigravity_conversations',
      arguments: { pageSize: 10 },
    });
    expect(convRes.isError).not.toBe(true);

    // 8. Document auto-import ALWAYS queues a pending proposal for human confirmation even in direct mode
    await fs.writeFile(
      path.join(workspaceDir, 'TODO.md'),
      '# Project TODO\n\n## Goal\nBuild great docs\n\n## TODO\n- [ ] Imported item A\n\n## Constraints\n- Keep clean\n',
      'utf8',
    );
    await client.callTool({
      name: 'app_set_write_mode',
      arguments: { projectId, scope: 'project', writeMode: 'direct' },
    });

    const scanRes = await client.callTool({
      name: 'app_scan_project_docs',
      arguments: { projectId },
    });
    const scanned = scanRes.structuredContent as unknown as {
      ok: boolean;
      files: Array<{ relativePath: string }>;
    };
    expect(scanned.files.some((f) => f.relativePath === 'TODO.md')).toBe(true);

    const importRes = await client.callTool({
      name: 'app_import_document',
      arguments: {
        projectId,
        scope: 'project',
        filePath: 'TODO.md',
      },
    });
    const imported = importRes.structuredContent as unknown as {
      ok: boolean;
      proposal: { id: string; status: string; operations: unknown[] } | null;
      state: BlackboardStatePayload;
    };
    expect(imported.ok).toBe(true);
    expect(imported.proposal?.status).toBe('pending');
    expect(imported.proposal?.operations.length).toBe(3);
    // Master board MUST NOT have applied "Imported item A" before explicit human approval
    expect(imported.state.masterBoard.todos.map((t) => t.text)).not.toContain('Imported item A');
  });

  it('tests dispatch prompt formatter and optional Antigravity conversation adapter', async () => {
    const prompt = buildTodoDispatchPrompt(
      'Master project goal',
      {
        scope: 'sub',
        projectId: 'p1',
        subBoardSlug: 'auth',
        title: 'Auth Refactor',
        goal: 'Clean JWT flow',
        todos: [{ id: 't_1', text: 'Add unit tests', done: false }],
        notes: [{ id: 'n_1', text: 'Do not change DB schema' }],
        extraSections: [],
        filePath: '/tmp/auth.md',
        revision: 'abc',
        updatedAt: new Date().toISOString(),
      },
      { id: 't_1', text: 'Add unit tests', done: false },
    );
    expect(prompt).toContain('Add unit tests');
    expect(prompt).toContain('Master project goal');
    expect(prompt).toContain('Do not change DB schema');

    // Adapter: inert when env absent
    const noEnv = await listAntigravityConversations({ env: { lsAddress: '', csrfToken: '' } });
    expect(noEnv).toEqual({ available: false, conversations: [] });

    // Adapter: refuses non-loopback address
    const nonLoopback = await listAntigravityConversations({
      env: { lsAddress: 'example.com:5387', csrfToken: 'tok' },
    });
    expect(nonLoopback.available).toBe(false);
    expect(nonLoopback.error).toContain('non-loopback');

    // Adapter: parses valid loopback response
    const mockRes = await listAntigravityConversations({
      env: { lsAddress: '127.0.0.1:5387', csrfToken: 'secret-csrf' },
      fetchFn: (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({
            conversations: [
              { conversationId: 'c1', title: 'Refactor Auth', updatedAt: '2026-12-25T00:00:00Z' },
            ],
          }),
        }) as unknown as Response) as typeof fetch,
    });
    expect(mockRes.available).toBe(true);
    expect(mockRes.conversations).toEqual([
      { conversationId: 'c1', title: 'Refactor Auth', updatedAt: '2026-12-25T00:00:00Z' },
    ]);
  });

  it('declares all four explicit boolean MCP tool annotations on every registered tool', async () => {
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);

    for (const tool of tools) {
      expect(tool.annotations, `Tool "${tool.name}" is missing annotations`).toBeDefined();
      expect(
        typeof tool.annotations?.readOnlyHint,
        `Tool "${tool.name}" must declare boolean readOnlyHint`,
      ).toBe('boolean');
      expect(
        typeof tool.annotations?.destructiveHint,
        `Tool "${tool.name}" must declare boolean destructiveHint`,
      ).toBe('boolean');
      expect(
        typeof tool.annotations?.idempotentHint,
        `Tool "${tool.name}" must declare boolean idempotentHint`,
      ).toBe('boolean');
      expect(
        typeof tool.annotations?.openWorldHint,
        `Tool "${tool.name}" must declare boolean openWorldHint`,
      ).toBe('boolean');
      if (tool.annotations?.readOnlyHint) {
        expect(
          tool.annotations.destructiveHint,
          `Read-only tool "${tool.name}" must have destructiveHint: false`,
        ).toBe(false);
      }
      expect(
        tool.annotations?.openWorldHint,
        `Local blackboard tool "${tool.name}" should keep openWorldHint: false`,
      ).toBe(false);
    }

    const byName = new Map(tools.map((t) => [t.name, t.annotations]));
    for (const roTool of [
      'read_blackboard',
      'list_blackboards',
      'app_get_state',
      'app_list_antigravity_conversations',
      'app_scan_project_docs',
      'app_export_report',
    ]) {
      expect(byName.get(roTool)?.readOnlyHint, `${roTool} should be read-only`).toBe(true);
    }
    expect(byName.get('propose_blackboard_update')).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(byName.get('review_proposal')).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
  });
});
