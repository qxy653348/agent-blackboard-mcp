import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BadgeSummary, WindowControlEvent } from '../bridge/http-bridge.js';

export interface DiscoveredBridgeInfo {
  dataDir: string;
  url: string;
  embedUrl: string;
  baseUrl: string;
  token: string;
  port: number;
  pid: number;
  version?: string;
  clients: number;
  startedAt?: string;
}

export function getCandidateDataDirs(explicitDataDir?: string): string[] {
  const home = os.homedir();
  const candidates = [
    explicitDataDir?.trim(),
    process.env.AGENT_BLACKBOARD_DATA_DIR?.trim(),
    process.env.PLUGIN_DATA?.trim(),
    path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agent-blackboard'),
    path.join(home, '.agent-blackboard'),
  ].filter((p): p is string => Boolean(p));

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const dir of candidates) {
    const resolved = path.resolve(dir);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(resolved);
    }
  }
  return unique;
}

function extractTokenFromUrl(urlStr: string): string | null {
  try {
    const parsed = new URL(urlStr);
    return parsed.searchParams.get('token');
  } catch {
    return null;
  }
}

/**
 * Discovers a live loopback bridge instance by scanning candidate data directories
 * for `bridge.json` and confirming liveness via `/health`.
 */
export async function discoverRunningBridge(
  explicitDataDir?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<DiscoveredBridgeInfo | null> {
  const dirs = getCandidateDataDirs(explicitDataDir);

  for (const dataDir of dirs) {
    const bridgeFile = path.join(dataDir, 'bridge.json');
    let parsed: {
      url?: string;
      embedUrl?: string;
      baseUrl?: string;
      port?: number;
      pid?: number;
      version?: string;
      startedAt?: string;
    };
    try {
      const raw = await fs.readFile(bridgeFile, 'utf8');
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      continue;
    }

    if (!parsed.url || !parsed.baseUrl) continue;
    const token = extractTokenFromUrl(parsed.url);
    if (!token) continue;

    try {
      const res = await fetchFn(`${parsed.baseUrl}/health`, {
        headers: { 'X-Blackboard-Token': token },
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) continue;
      const health = (await res.json()) as {
        ok?: boolean;
        clients?: number;
        version?: string;
        port?: number;
        pid?: number;
      };
      if (!health.ok) continue;

      const embedUrl =
        parsed.embedUrl ?? `${parsed.baseUrl}/?token=${encodeURIComponent(token)}&embed=1`;

      return {
        dataDir,
        url: parsed.url,
        embedUrl,
        baseUrl: parsed.baseUrl,
        token,
        port: health.port ?? parsed.port ?? 0,
        pid: health.pid ?? parsed.pid ?? 0,
        version: health.version ?? parsed.version,
        clients: health.clients ?? 0,
        startedAt: parsed.startedAt,
      };
    } catch {
      // Stale bridge.json from an exited process; try next candidate
    }
  }

  return null;
}

export async function fetchBridgeBadge(
  bridge: DiscoveredBridgeInfo,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<BadgeSummary | null> {
  const res = await fetchFn(`${bridge.baseUrl}/api/badge`, {
    headers: { 'X-Blackboard-Token': bridge.token },
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as BadgeSummary & { ok?: boolean };
  return data.ok === false ? null : data;
}

export async function sendBridgeWindowCommand(
  bridge: DiscoveredBridgeInfo,
  action: 'open' | 'toggle' | 'hide',
  payload?: Omit<WindowControlEvent, 'action'>,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<Record<string, unknown>> {
  const res = await fetchFn(`${bridge.baseUrl}/api/window/${action}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Blackboard-Token': bridge.token,
    },
    body: JSON.stringify(payload ?? {}),
    signal: AbortSignal.timeout(3000),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string'
        ? data.error
        : `Window command "${action}" failed (HTTP ${res.status})`,
    );
  }
  return data;
}
