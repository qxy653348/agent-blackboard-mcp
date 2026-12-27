import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathExists } from '../storage/atomic-fs.js';
import type { FocusOverlayEvent, LocalHttpBridge } from './http-bridge.js';

export const OVERLAY_BINARIES = {
  win32: 'AgentBlackboardOverlay.exe',
  darwin: 'agent-blackboard-overlay-darwin',
  linuxX64: 'agent-blackboard-overlay-linux-x64',
  linuxArm64: 'agent-blackboard-overlay-linux-arm64',
} as const;

export interface OverlayLaunchResult {
  launched: boolean;
  alreadyOpen: boolean;
  mode: 'native-overlay' | 'url-only';
  url: string;
  executablePath?: string;
}

export interface ResolveOverlayOptions {
  platform?: NodeJS.Platform;
  arch?: string;
  searchDirs?: string[];
  envOverride?: string;
}

export function getOverlayBinaryCandidatesForPlatform(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string[] {
  if (platform === 'win32') {
    return [OVERLAY_BINARIES.win32];
  }
  if (platform === 'darwin') {
    return [OVERLAY_BINARIES.darwin];
  }
  if (platform === 'linux') {
    return arch === 'arm64'
      ? [OVERLAY_BINARIES.linuxArm64, 'agent-blackboard-overlay']
      : [OVERLAY_BINARIES.linuxX64, 'agent-blackboard-overlay'];
  }
  return [];
}

export async function resolveOverlayExecutablePath(
  explicitPath?: string,
  options?: ResolveOverlayOptions,
): Promise<string | null> {
  const platform = options?.platform ?? process.platform;
  const arch = options?.arch ?? process.arch;
  const binNames = getOverlayBinaryCandidatesForPlatform(platform, arch);

  const envPath =
    options?.envOverride !== undefined
      ? options.envOverride.trim()
      : process.env.AGENT_BLACKBOARD_OVERLAY_EXE?.trim();

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const desktopDirs = options?.searchDirs ?? [
    path.resolve(currentDir, '../desktop'),
    path.resolve(currentDir, '../../dist/desktop'),
    path.resolve(currentDir, '../../../dist/desktop'),
  ];

  const candidates: string[] = [];
  if (envPath) candidates.push(envPath);
  if (explicitPath) candidates.push(explicitPath);
  for (const dir of desktopDirs) {
    for (const bin of binNames) {
      candidates.push(path.join(dir, bin));
    }
  }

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

  if (process.platform !== 'win32') {
    await fs.chmod(exePath, 0o755).catch(() => {});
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
