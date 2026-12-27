import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathExists } from '../storage/atomic-fs.js';
import type { FocusOverlayEvent, LocalHttpBridge } from './http-bridge.js';

export interface OverlayLaunchResult {
  launched: boolean;
  alreadyOpen: boolean;
  mode: 'native-overlay' | 'url-only';
  url: string;
  executablePath?: string;
}

export async function resolveOverlayExecutablePath(
  explicitPath?: string,
): Promise<string | null> {
  if (process.platform !== 'win32') return null;

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.AGENT_BLACKBOARD_OVERLAY_EXE?.trim(),
    explicitPath,
    path.resolve(currentDir, '../desktop/AgentBlackboardOverlay.exe'),
    path.resolve(currentDir, '../../dist/desktop/AgentBlackboardOverlay.exe'),
    path.resolve(currentDir, '../../../dist/desktop/AgentBlackboardOverlay.exe'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (await pathExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

export interface LaunchOverlayParams {
  bridge: LocalHttpBridge;
  dataDir: string;
  focus?: FocusOverlayEvent;
  action?: 'open' | 'toggle' | 'hide';
  startCollapsed?: boolean;
  companion?: boolean;
  anchorX?: number;
  anchorY?: number;
  overlayExePath?: string;
  disableSpawn?: boolean;
}

/**
 * Ensures the loopback bridge is listening, then either focuses/toggles/hides
 * the already-connected native Desktop Pet overlay via SSE or spawns it detached.
 */
export async function launchOrFocusOverlay(
  params: LaunchOverlayParams,
): Promise<OverlayLaunchResult> {
  const url = await params.bridge.ensureStarted();
  const action = params.action ?? 'open';

  if (params.bridge.hasConnectedClients()) {
    if (action === 'toggle' || action === 'hide') {
      params.bridge.broadcastWindowControl({
        action,
        projectId: params.focus?.projectId,
        subBoardSlug: params.focus?.subBoardSlug,
        anchorX: params.anchorX ?? params.focus?.anchorX,
        anchorY: params.anchorY ?? params.focus?.anchorY,
        companion: params.companion,
      });
    } else if (params.focus) {
      params.bridge.broadcastFocus({
        ...params.focus,
        expand: params.startCollapsed ? false : (params.focus.expand ?? true),
        anchorX: params.anchorX ?? params.focus.anchorX,
        anchorY: params.anchorY ?? params.focus.anchorY,
      });
    }
    return {
      launched: false,
      alreadyOpen: true,
      mode: 'native-overlay',
      url,
    };
  }

  if (action === 'hide' || params.disableSpawn) {
    return {
      launched: false,
      alreadyOpen: false,
      mode: 'url-only',
      url,
    };
  }

  const exePath = await resolveOverlayExecutablePath(params.overlayExePath);
  if (!exePath) {
    return {
      launched: false,
      alreadyOpen: false,
      mode: 'url-only',
      url,
    };
  }

  const args = ['--url', url, '--data-dir', params.dataDir];
  if (params.companion) {
    args.push('--companion');
  }
  if (action === 'toggle') {
    args.push('--toggle');
  } else if (params.startCollapsed === true) {
    args.push('--start-collapsed');
  } else if (params.startCollapsed === false) {
    args.push('--start-expanded');
  }
  if (typeof params.anchorX === 'number' && typeof params.anchorY === 'number') {
    args.push('--anchor-x', String(Math.round(params.anchorX)));
    args.push('--anchor-y', String(Math.round(params.anchorY)));
  }

  const child = spawn(exePath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  return {
    launched: true,
    alreadyOpen: false,
    mode: 'native-overlay',
    url,
    executablePath: exePath,
  };
}
