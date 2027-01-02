import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { BlackboardStatePayload, BoardMode } from '../../shared/types.js';
import { atomicWriteJson, pathExists, removeFileIfExists } from '../storage/atomic-fs.js';
import { getEffectiveTodoMastery } from '../storage/markdown-codec.js';
import type { BlackboardActionRouter } from './action-router.js';

export interface FocusOverlayEvent {
  projectId: string;
  subBoardSlug: string | null;
  expand?: boolean;
  anchorX?: number;
  anchorY?: number;
}

export interface WindowControlEvent {
  action: 'open' | 'toggle' | 'hide';
  projectId?: string;
  projectPath?: string;
  subBoard?: string;
  subBoardSlug?: string | null;
  anchorX?: number;
  anchorY?: number;
  companion?: boolean;
}

export interface BadgeSummary {
  version: string;
  projectId: string;
  projectName: string;
  boardMode: BoardMode;
  activeSubBoardSlug: string | null;
  activeSubBoardTitle: string | null;
  openTodoCount: number;
  doneTodoCount: number;
  fuzzyCount: number;
  openQuestionCount: number;
  pendingProposalCount: number;
  embedUrl: string;
}

export interface LocalHttpBridgeOptions {
  router: BlackboardActionRouter;
  dataDir: string;
  version?: string;
  loadUiHtml: () => Promise<string>;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}

function isAllowedLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  if (origin === 'null') return true;
  return /^(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?|(?:tauri|app|capacitor):\/\/.*)$/i.test(
    origin,
  );
}

function getCorsHeaders(req: http.IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  if (!isAllowedLocalOrigin(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin!,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Blackboard-Token',
    Vary: 'Origin',
  };
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function openFileInOsShell(filePath: string): void {
  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/c', 'start', '', filePath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } else if (process.platform === 'darwin') {
    const child = spawn('open', [filePath], { detached: true, stdio: 'ignore' });
    child.unref();
  } else {
    const child = spawn('xdg-open', [filePath], { detached: true, stdio: 'ignore' });
    child.unref();
  }
}

/**
 * Loopback-only (127.0.0.1) HTTP + SSE bridge serving the compiled React UI
 * to the native Windows WebView2 floating Desktop Pet overlay with zero external deps.
 */
export class LocalHttpBridge {
  private readonly router: BlackboardActionRouter;
  private readonly dataDir: string;
  private readonly version: string;
  private readonly loadUiHtml: () => Promise<string>;
  private readonly token = crypto.randomBytes(24).toString('hex');
  private readonly sseClients = new Set<http.ServerResponse>();

  private server: http.Server | null = null;
  private port: number | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private windowControlHandler?: (
    cmd: WindowControlEvent,
  ) => Promise<Record<string, unknown>>;

  constructor(options: LocalHttpBridgeOptions) {
    this.router = options.router;
    this.dataDir = options.dataDir;
    this.version = options.version ?? '0.3.0';
    this.loadUiHtml = options.loadUiHtml;
  }

  setWindowControlHandler(
    handler: (cmd: WindowControlEvent) => Promise<Record<string, unknown>>,
  ): void {
    this.windowControlHandler = handler;
  }

  getBridgeInfoPath(): string {
    return path.join(this.dataDir, 'bridge.json');
  }

  getToken(): string {
    return this.token;
  }

  getPort(): number | null {
    return this.port;
  }

  getBaseUrl(): string {
    if (this.port === null) {
      throw new Error('LocalHttpBridge has not been started');
    }
    return `http://127.0.0.1:${this.port}`;
  }

  getAppUrl(): string {
    return `${this.getBaseUrl()}/?token=${encodeURIComponent(this.token)}`;
  }

  getEmbedUrl(opts?: { theme?: 'light' | 'dark'; transparent?: boolean }): string {
    const params = new URLSearchParams({ token: this.token, embed: '1' });
    if (opts?.theme) params.set('theme', opts.theme);
    if (opts?.transparent) params.set('transparent', '1');
    return `${this.getBaseUrl()}/?${params.toString()}`;
  }

  buildBadgeSummary(state: BlackboardStatePayload): BadgeSummary {
    const activeBoard = state.activeSubBoard ?? state.masterBoard;
    const openQuestionCount = (activeBoard.questions ?? []).filter((q) => !q.resolved).length;
    const fuzzyCount = activeBoard.todos.filter(
      (t) => getEffectiveTodoMastery(t) === 'fuzzy',
    ).length;
    const openTodoCount =
      activeBoard.todos.filter((t) => !t.done).length +
      (activeBoard.mode === 'learning' ? openQuestionCount : 0);
    const doneTodoCount = activeBoard.todos.filter((t) => t.done).length;
    return {
      version: this.version,
      projectId: state.activeProject.projectId,
      projectName: state.activeProject.name,
      boardMode: activeBoard.mode,
      activeSubBoardSlug: state.activeSubBoard?.subBoardSlug ?? null,
      activeSubBoardTitle: state.activeSubBoard?.title ?? null,
      openTodoCount,
      doneTodoCount,
      fuzzyCount,
      openQuestionCount,
      pendingProposalCount: state.pendingProposals.length,
      embedUrl: this.isRunning() ? this.getEmbedUrl() : '',
    };
  }

  hasConnectedClients(): boolean {
    return this.sseClients.size > 0;
  }

  getConnectedClientCount(): number {
    return this.sseClients.size;
  }

  isRunning(): boolean {
    return this.server !== null && this.port !== null;
  }

  private isAuthorized(req: http.IncomingMessage, url: URL): boolean {
    const headerToken = req.headers['x-blackboard-token'];
    const queryToken = url.searchParams.get('token');
    const candidate = typeof headerToken === 'string' ? headerToken : (queryToken ?? '');
    if (candidate.length !== this.token.length) return false;
    return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(this.token));
  }

  broadcastState(state: BlackboardStatePayload): void {
    this.broadcastEvent('state', state);
    this.broadcastEvent('badge', this.buildBadgeSummary(state));
  }

  broadcastFocus(payload: FocusOverlayEvent): void {
    this.broadcastEvent('focus', payload);
  }

  broadcastWindowControl(payload: WindowControlEvent): void {
    this.broadcastEvent('window', payload);
  }

  private broadcastEvent(eventName: string, data: unknown): void {
    if (this.sseClients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.sseClients) {
      try {
        res.write(frame);
      } catch {
        this.sseClients.delete(res);
      }
    }
  }

  async ensureStarted(options?: { port?: number }): Promise<string> {
    if (this.server && this.port !== null) {
      return this.getAppUrl();
    }

    const listenPort =
      typeof options?.port === 'number' &&
      Number.isInteger(options.port) &&
      options.port >= 0 &&
      options.port <= 65535
        ? options.port
        : 0;

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(listenPort, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });

    const addr = server.address() as AddressInfo;
    this.server = server;
    this.port = addr.port;

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.sseClients) {
        try {
          client.write(': ping\n\n');
        } catch {
          this.sseClients.delete(client);
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref();

    await atomicWriteJson(this.getBridgeInfoPath(), {
      version: this.version,
      url: this.getAppUrl(),
      embedUrl: this.getEmbedUrl(),
      baseUrl: this.getBaseUrl(),
      port: this.port,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    });

    return this.getAppUrl();
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();

    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.port = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }

    await removeFileIfExists(this.getBridgeInfoPath()).catch(() => {});
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port ?? 0}`);
    const corsHeaders = getCorsHeaders(req);

    if (method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    if (!this.isAuthorized(req, url)) {
      sendJson(res, 401, { error: 'Unauthorized' }, corsHeaders);
      return;
    }

    // Health check
    if (method === 'GET' && url.pathname === '/health') {
      sendJson(
        res,
        200,
        {
          ok: true,
          version: this.version,
          clients: this.sseClients.size,
          port: this.port,
          pid: process.pid,
        },
        corsHeaders,
      );
      return;
    }

    // Lightweight badge summary for third-party desktop pets & companion triggers
    if (method === 'GET' && url.pathname === '/api/badge') {
      try {
        const result = await this.router.executeAppTool('app_get_state', {
          includeArchived: true,
        });
        const state = result.structuredContent as unknown as BlackboardStatePayload;
        sendJson(
          res,
          200,
          { ok: true, ...this.buildBadgeSummary(state) },
          corsHeaders,
        );
      } catch (err) {
        sendJson(
          res,
          500,
          { ok: false, error: err instanceof Error ? err.message : String(err) },
          corsHeaders,
        );
      }
      return;
    }

    // Companion window control endpoints: POST /api/window/{open,toggle,hide}
    if (
      method === 'POST' &&
      (url.pathname === '/api/window/open' ||
        url.pathname === '/api/window/toggle' ||
        url.pathname === '/api/window/hide')
    ) {
      const action = url.pathname.slice('/api/window/'.length) as 'open' | 'toggle' | 'hide';
      try {
        const body = (await readJsonBody(req)) as Partial<WindowControlEvent>;
        const cmd: WindowControlEvent = {
          action,
          projectPath: typeof body.projectPath === 'string' ? body.projectPath : undefined,
          projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
          subBoard: typeof body.subBoard === 'string' ? body.subBoard : undefined,
          anchorX: typeof body.anchorX === 'number' && Number.isFinite(body.anchorX) ? body.anchorX : undefined,
          anchorY: typeof body.anchorY === 'number' && Number.isFinite(body.anchorY) ? body.anchorY : undefined,
          companion: typeof body.companion === 'boolean' ? body.companion : undefined,
        };
        if (this.windowControlHandler) {
          const outcome = await this.windowControlHandler(cmd);
          sendJson(res, 200, { ok: true, action, ...outcome }, corsHeaders);
        } else {
          this.broadcastWindowControl(cmd);
          sendJson(res, 200, { ok: true, action, clients: this.sseClients.size }, corsHeaders);
        }
      } catch (err) {
        sendJson(
          res,
          400,
          { ok: false, error: err instanceof Error ? err.message : String(err) },
          corsHeaders,
        );
      }
      return;
    }

    // Serve compiled single-file HTML with injected desktop/embed bridge bootstrap config
    if (method === 'GET' && (url.pathname === '/' || url.pathname === '/app.html')) {
      try {
        const html = await this.loadUiHtml();
        const embedParam = url.searchParams.get('embed');
        const embed = embedParam === '1' || embedParam === 'true';
        const transparentParam = url.searchParams.get('transparent');
        const transparent = transparentParam === '1' || transparentParam === 'true';
        const themeParam = url.searchParams.get('theme');
        const theme = themeParam === 'dark' || themeParam === 'light' ? themeParam : undefined;

        const bootstrap = `<script>window.__BLACKBOARD_BRIDGE__=${JSON.stringify({
          apiBase: '',
          token: this.token,
          mode: 'desktop',
          embed,
          transparent,
          theme,
          embedUrl: this.getEmbedUrl(),
        })};</script>`;
        const injected = html.includes('</head>')
          ? html.replace('</head>', `${bootstrap}</head>`)
          : `${bootstrap}${html}`;

        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(injected);
      } catch (err) {
        sendJson(
          res,
          500,
          { error: err instanceof Error ? err.message : String(err) },
          corsHeaders,
        );
      }
      return;
    }

    // Real-time Server-Sent Events stream
    if (method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        ...corsHeaders,
      });
      res.write(': connected\n\n');
      this.sseClients.add(res);

      req.on('close', () => {
        this.sseClients.delete(res);
      });
      return;
    }

    // Execute app_* tools
    if (method === 'POST' && url.pathname.startsWith('/api/tool/')) {
      const toolName = decodeURIComponent(url.pathname.slice('/api/tool/'.length));
      try {
        const body = await readJsonBody(req);
        const result = await this.router.executeAppTool(toolName, body);
        sendJson(
          res,
          200,
          {
            ok: true,
            text: result.text,
            structuredContent: result.structuredContent,
          },
          corsHeaders,
        );
      } catch (err) {
        sendJson(
          res,
          400,
          {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
          corsHeaders,
        );
      }
      return;
    }

    // Open local .md source file in user's OS default editor
    if (method === 'POST' && url.pathname === '/api/open-file') {
      try {
        const body = (await readJsonBody(req)) as { filePath?: string };
        const filePath = body?.filePath?.trim();
        if (!filePath || !filePath.toLowerCase().endsWith('.md')) {
          sendJson(
            res,
            400,
            { ok: false, error: 'Only .md blackboard files can be opened' },
            corsHeaders,
          );
          return;
        }
        if (!(await pathExists(filePath))) {
          sendJson(
            res,
            404,
            { ok: false, error: 'Markdown file does not exist on disk yet' },
            corsHeaders,
          );
          return;
        }
        openFileInOsShell(filePath);
        sendJson(res, 200, { ok: true }, corsHeaders);
      } catch (err) {
        sendJson(
          res,
          500,
          {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
          corsHeaders,
        );
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' }, corsHeaders);
  }
}
