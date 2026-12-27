import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  discoverRunningBridge,
  fetchBridgeBadge,
  sendBridgeWindowCommand,
} from '../src/server/cli/control.js';
import { createBlackboardMcpServer, type BlackboardServerBundle } from '../src/server/mcp-server.js';

describe('v0.3.0 Companion / Embed APIs & Weekly Report Export', () => {
  let tmpRoot: string;
  let dataDir: string;
  let workspaceDir: string;
  let bundle: BlackboardServerBundle;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-v030-'));
    dataDir = path.join(tmpRoot, 'data');
    workspaceDir = path.join(tmpRoot, 'demo-proj');
    await fs.mkdir(workspaceDir, { recursive: true });

    bundle = createBlackboardMcpServer({
      version: '0.3.0-test',
      dataDir,
      defaultProjectPath: workspaceDir,
      disableOverlaySpawn: true,
      loadUiHtml: async () =>
        '<!doctype html><html><head><title>Mock</title></head><body><div id="root"></div></body></html>',
    });

    const project = await bundle.store.ensureProject(workspaceDir, { setActive: true });
    await bundle.store.saveBoard({
      projectId: project.projectId,
      scope: 'project',
      title: 'Demo Project',
      goal: 'Ship v0.3.0 open desktop-pet integration',
      todos: [
        { text: 'Build Companion trigger CLI', done: true },
        { text: 'Build Embed iframe bridge', done: false },
      ],
      notes: [{ text: 'Keep default standalone experience zero-clutter' }],
      forceOverwrite: true,
    });
    const sub = await bundle.store.createSubBoard(project.projectId, {
      title: 'Pet SDK',
      goal: 'Document Electron and Tauri examples',
      todos: ['Write EMBEDDING.md'],
    });
    await bundle.store.setSubBoardStatus(project.projectId, sub.meta.slug, 'archived');
    await bundle.store.selectSubBoard(project.projectId, null);
  });

  afterEach(async () => {
    await bundle.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('serves /api/badge, ?embed=1 bootstrap config, local CORS, and /api/window commands', async () => {
    const appUrl = await bundle.bridge.ensureStarted();
    const discovered = await discoverRunningBridge(dataDir);
    expect(discovered).not.toBeNull();
    expect(discovered!.url).toBe(appUrl);
    expect(discovered!.embedUrl).toContain('embed=1');
    expect(discovered!.version).toBe('0.3.0-test');

    // Badge endpoint
    const badge = await fetchBridgeBadge(discovered!);
    expect(badge).not.toBeNull();
    expect(badge!.projectName).toBe('demo-proj');
    expect(badge!.openTodoCount).toBe(1);
    expect(badge!.doneTodoCount).toBe(1);
    expect(badge!.pendingProposalCount).toBe(0);
    expect(badge!.embedUrl).toContain('embed=1');

    // Embed HTML bootstrap injection (?embed=1&transparent=1&theme=dark)
    const embedRes = await fetch(
      `${discovered!.baseUrl}/?token=${encodeURIComponent(discovered!.token)}&embed=1&transparent=1&theme=dark`,
    );
    expect(embedRes.status).toBe(200);
    const html = await embedRes.text();
    expect(html).toContain('"embed":true');
    expect(html).toContain('"transparent":true');
    expect(html).toContain('"theme":"dark"');

    // Local CORS allowed for localhost / tauri, omitted for untrusted remote origin
    const localCorsRes = await fetch(`${discovered!.baseUrl}/api/badge`, {
      headers: {
        Origin: 'tauri://localhost',
        'X-Blackboard-Token': discovered!.token,
      },
    });
    expect(localCorsRes.headers.get('access-control-allow-origin')).toBe('tauri://localhost');

    const remoteCorsRes = await fetch(`${discovered!.baseUrl}/api/badge`, {
      headers: {
        Origin: 'https://evil.example.com',
        'X-Blackboard-Token': discovered!.token,
      },
    });
    expect(remoteCorsRes.headers.get('access-control-allow-origin')).toBeNull();

    // Window toggle / open / hide endpoints
    const toggleRes = await sendBridgeWindowCommand(discovered!, 'toggle', {
      anchorX: 1200,
      anchorY: 500,
      companion: true,
    });
    expect(toggleRes.ok).toBe(true);
    expect(toggleRes.action).toBe('toggle');

    const hideRes = await sendBridgeWindowCommand(discovered!, 'hide');
    expect(hideRes.ok).toBe(true);
    expect(hideRes.action).toBe('hide');
  });

  it('exports structured weekly report Markdown aggregating master and sub-boards', async () => {
    const project = await bundle.store.ensureProject(workspaceDir, { setActive: true });
    const res = await bundle.actionRouter.executeAppTool('app_export_report', {
      projectId: project.projectId,
      includeArchived: true,
    });

    const structured = res.structuredContent as {
      ok: boolean;
      markdown: string;
      stats: { completedCount: number; openCount: number; noteCount: number; subBoardCount: number };
    };
    expect(structured.ok).toBe(true);
    expect(structured.stats).toEqual({
      completedCount: 1,
      openCount: 2,
      noteCount: 1,
      subBoardCount: 1,
    });
    expect(structured.markdown).toContain('# demo-proj — 进度周报');
    expect(structured.markdown).toContain('- [主黑板] Build Companion trigger CLI');
    expect(structured.markdown).toContain('- [主黑板] Build Embed iframe bridge');
    expect(structured.markdown).toContain('- [Pet SDK · 已归档] Write EMBEDDING.md');
    expect(structured.markdown).toContain('- Keep default standalone experience zero-clutter');
  });
});
