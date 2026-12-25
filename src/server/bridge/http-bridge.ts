import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { BlackboardStatePayload } from '../../shared/types.js';
import { atomicWriteJson, pathExists, removeFileIfExists } from '../storage/atomic-fs.js';
import type { BlackboardActionRouter } from './action-router.js';

export interface FocusOverlayEvent {
  projectId: string;
  subBoardSlug: string | null;
  expand?: boolean;
}

export interface LocalHttpBridgeOptions {
  router: BlackboardActionRouter;
  dataDir: string;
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

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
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
  private readonly loadUiHtml: () => Promise<string>;
  private readonly token = crypto.randomBytes(24).toString('hex');
  private readonly sseClients = new Set<http.ServerResponse>();

  private server: http.Server | null = null;
  private port: number | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: LocalHttpBridgeOptions) {
    this.router = options.router;
    this.dataDir = options.dataDir;
    this.loadUiHtml = options.loadUiHtml;
  }

  getBridgeInfoPath(): string {
    return path.join(this.dataDir, 'bridge.json');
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
  }

  broadcastFocus(payload: FocusOverlayEvent): void {
    this.broadcastEvent('focus', payload);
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

  async ensureStarted(): Promise<string> {
    if (this.server && this.port !== null) {
      return this.getAppUrl();
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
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
      url: this.getAppUrl(),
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

    if (!this.isAuthorized(req, url)) {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    // Health check
    if (method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, clients: this.sseClients.size });
      return;
    }

    // Serve compiled single-file HTML with injected desktop bridge bootstrap config
    if (method === 'GET' && (url.pathname === '/' || url.pathname === '/app.html')) {
      try {
        const html = await this.loadUiHtml();
        const bootstrap = `<script>window.__BLACKBOARD_BRIDGE__=${JSON.stringify({
          apiBase: '',
          token: this.token,
          mode: 'desktop',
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
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    // Real-time Server-Sent Events stream
    if (method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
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
        sendJson(res, 200, {
          ok: true,
          text: result.text,
          structuredContent: result.structuredContent,
        });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    // Open local .md source file in user's OS default editor
    if (method === 'POST' && url.pathname === '/api/open-file') {
      try {
        const body = (await readJsonBody(req)) as { filePath?: string };
        const filePath = body?.filePath?.trim();
        if (!filePath || !filePath.toLowerCase().endsWith('.md')) {
          sendJson(res, 400, { ok: false, error: 'Only .md blackboard files can be opened' });
          return;
        }
        if (!(await pathExists(filePath))) {
          sendJson(res, 404, { ok: false, error: 'Markdown file does not exist on disk yet' });
          return;
        }
        openFileInOsShell(filePath);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  }
}
