import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteFile, pathExists } from '../storage/atomic-fs.js';

export interface InstallAntigravityOptions {
  targetDir?: string;
  sourceRoot?: string;
  noAutoOverlay?: boolean;
}

export type BundledOverlayPlatform = 'win32' | 'darwin' | 'linux';

export interface InstallAntigravityResult {
  targetDir: string;
  sourceRoot: string;
  version: string;
  copiedFiles: string[];
  includesWindowsOverlay: boolean;
  includesCurrentPlatformOverlay: boolean;
  bundledOverlays: BundledOverlayPlatform[];
  overlayReplacedWhileRunning: boolean;
  noAutoOverlay: boolean;
}

export interface UninstallAntigravityOptions {
  targetDir?: string;
}

export interface UninstallAntigravityResult {
  targetDir: string;
  removed: boolean;
}

export const PLUGIN_DIR_NAME = 'agent-blackboard';

const REQUIRED_PLUGIN_FILES = [
  'plugin.json',
  'mcp_config.json',
  'dist/server/index.js',
  'dist/ui/app.html',
  'skills/blackboard/SKILL.md',
  'assets/logo.svg',
] as const;

const OPTIONAL_DOC_FILES = [
  'LICENSE',
  'README.md',
  'README.zh-CN.md',
  'CHANGELOG.md',
] as const;

const OVERLAY_ARTIFACTS: ReadonlyArray<{
  relPath: string;
  platform: BundledOverlayPlatform;
  executableOnPosix: boolean;
}> = [
  {
    relPath: 'dist/desktop/AgentBlackboardOverlay.exe',
    platform: 'win32',
    executableOnPosix: false,
  },
  {
    relPath: 'dist/desktop/agent-blackboard-overlay-darwin',
    platform: 'darwin',
    executableOnPosix: true,
  },
  {
    relPath: 'dist/desktop/agent-blackboard-overlay-linux-x64',
    platform: 'linux',
    executableOnPosix: true,
  },
  {
    relPath: 'dist/desktop/agent-blackboard-overlay-linux-arm64',
    platform: 'linux',
    executableOnPosix: true,
  },
];

export function getDefaultAntigravityPluginDir(homeDir: string = os.homedir()): string {
  return path.join(homeDir, '.gemini', 'config', 'plugins', PLUGIN_DIR_NAME);
}

/**
 * Resolves the package root containing plugin.json + mcp_config.json + dist/.
 * Works identically from bundled dist/server/index.js (npm / npx / release zip)
 * and unbundled src/server/cli/installer.ts (Vitest).
 */
export async function resolvePackageRoot(explicitRoot?: string): Promise<string> {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    explicitRoot ? path.resolve(explicitRoot) : null,
    path.resolve(moduleDir, '../..'),
    path.resolve(moduleDir, '../../..'),
    process.cwd(),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    const hasPlugin = await pathExists(path.join(candidate, 'plugin.json'));
    const hasMcpConfig = await pathExists(path.join(candidate, 'mcp_config.json'));
    if (hasPlugin && hasMcpConfig) {
      return candidate;
    }
  }

  throw new Error(
    `Unable to locate Agent Blackboard package root (missing plugin.json / mcp_config.json). Searched: ${candidates.join(', ')}`,
  );
}

function isWindowsFileLockError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

async function cleanupStaleOldBinaries(dir: string, baseName: string): Promise<void> {
  try {
    const entries = await fs.readdir(dir);
    for (const entry of entries) {
      if (entry.startsWith(`${baseName}.old.`)) {
        await fs.unlink(path.join(dir, entry)).catch(() => {});
      }
    }
  } catch {
    // ignore
  }
}

/**
 * Copies a binary file safely, supporting live replacement of a running Windows
 * executable by renaming the running binary aside before moving the new one in.
 */
async function copyFileWithLiveReplace(
  srcPath: string,
  destPath: string,
): Promise<{ replacedWhileRunning: boolean }> {
  const destDir = path.dirname(destPath);
  const baseName = path.basename(destPath);
  await fs.mkdir(destDir, { recursive: true });
  await cleanupStaleOldBinaries(destDir, baseName);

  const tmpPath = path.join(destDir, `.${baseName}.${process.pid}.${Date.now()}.tmp`);
  await fs.copyFile(srcPath, tmpPath);

  try {
    await fs.rename(tmpPath, destPath);
    return { replacedWhileRunning: false };
  } catch (err) {
    if (!isWindowsFileLockError(err) || !(await pathExists(destPath))) {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }

    const oldPath = path.join(destDir, `${baseName}.old.${process.pid}.${Date.now()}`);
    try {
      await fs.rename(destPath, oldPath);
      await fs.rename(tmpPath, destPath);
      return { replacedWhileRunning: true };
    } catch (renameErr) {
      await fs.unlink(tmpPath).catch(() => {});
      throw new Error(
        `Could not update "${destPath}" because AgentBlackboardOverlay.exe is currently running and locked. Click Settings (⚙) -> Quit Overlay first, then re-run install-antigravity. (${renameErr instanceof Error ? renameErr.message : String(renameErr)})`,
      );
    }
  }
}

function buildInstalledMcpConfig(rawJson: string, noAutoOverlay: boolean): string {
  if (!noAutoOverlay) return rawJson;
  const parsed = JSON.parse(rawJson) as {
    mcpServers?: {
      blackboard?: {
        command?: string;
        args?: string[];
      };
    };
  };
  const args = parsed.mcpServers?.blackboard?.args;
  if (Array.isArray(args) && !args.includes('--no-auto-overlay')) {
    args.push('--no-auto-overlay');
  }
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

export async function installAntigravityPlugin(
  options?: InstallAntigravityOptions,
): Promise<InstallAntigravityResult> {
  const sourceRoot = await resolvePackageRoot(options?.sourceRoot);
  const targetDir = path.resolve(options?.targetDir ?? getDefaultAntigravityPluginDir());
  const noAutoOverlay = options?.noAutoOverlay ?? false;

  // Validate required source assets exist before writing anything
  const missing: string[] = [];
  for (const rel of REQUIRED_PLUGIN_FILES) {
    if (!(await pathExists(path.join(sourceRoot, rel)))) {
      missing.push(rel);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Missing required plugin build artifact(s): ${missing.join(', ')}. Run "npm run build" first if installing from a local git clone.`,
    );
  }

  const pluginJsonRaw = await fs.readFile(path.join(sourceRoot, 'plugin.json'), 'utf8');
  const pluginMeta = JSON.parse(pluginJsonRaw) as { version?: string };
  const version = pluginMeta.version ?? '0.4.0';

  await fs.mkdir(targetDir, { recursive: true });

  const copiedFiles: string[] = [];
  const sameDirectory = path.resolve(sourceRoot).toLowerCase() === targetDir.toLowerCase();

  for (const rel of REQUIRED_PLUGIN_FILES) {
    const src = path.join(sourceRoot, rel);
    const dest = path.join(targetDir, rel);

    if (rel === 'mcp_config.json') {
      const raw = await fs.readFile(src, 'utf8');
      const nextContent = buildInstalledMcpConfig(raw, noAutoOverlay);
      await atomicWriteFile(dest, nextContent);
    } else if (!sameDirectory) {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(src, dest);
    }

    if (rel === 'dist/server/index.js' && process.platform !== 'win32') {
      await fs.chmod(dest, 0o755).catch(() => {});
    }
    copiedFiles.push(rel);
  }

  // Copy all bundled native Desktop Pet overlays (Windows / macOS / Linux) present in package
  let includesWindowsOverlay = false;
  let overlayReplacedWhileRunning = false;
  const bundledPlatformSet = new Set<BundledOverlayPlatform>();

  for (const item of OVERLAY_ARTIFACTS) {
    const overlaySrc = path.join(sourceRoot, item.relPath);
    if (!(await pathExists(overlaySrc))) continue;

    const overlayDest = path.join(targetDir, item.relPath);
    if (!sameDirectory) {
      const res = await copyFileWithLiveReplace(overlaySrc, overlayDest);
      if (res.replacedWhileRunning) {
        overlayReplacedWhileRunning = true;
      }
    }
    if (item.executableOnPosix && process.platform !== 'win32') {
      await fs.chmod(overlayDest, 0o755).catch(() => {});
    }
    if (item.platform === 'win32') {
      includesWindowsOverlay = true;
    }
    bundledPlatformSet.add(item.platform);
    copiedFiles.push(item.relPath);
  }

  const bundledOverlays = Array.from(bundledPlatformSet);
  const includesCurrentPlatformOverlay =
    (process.platform === 'win32' && bundledPlatformSet.has('win32')) ||
    (process.platform === 'darwin' && bundledPlatformSet.has('darwin')) ||
    (process.platform === 'linux' && bundledPlatformSet.has('linux'));

  // Copy documentation & license files when present
  for (const rel of OPTIONAL_DOC_FILES) {
    const src = path.join(sourceRoot, rel);
    if (await pathExists(src)) {
      if (!sameDirectory) {
        await fs.copyFile(src, path.join(targetDir, rel));
      }
      copiedFiles.push(rel);
    }
  }

  return {
    targetDir,
    sourceRoot,
    version,
    copiedFiles,
    includesWindowsOverlay,
    includesCurrentPlatformOverlay,
    bundledOverlays,
    overlayReplacedWhileRunning,
    noAutoOverlay,
  };
}

export async function uninstallAntigravityPlugin(
  options?: UninstallAntigravityOptions,
): Promise<UninstallAntigravityResult> {
  const targetDir = path.resolve(options?.targetDir ?? getDefaultAntigravityPluginDir());

  if (!(await pathExists(targetDir))) {
    return { targetDir, removed: false };
  }

  const pluginJsonPath = path.join(targetDir, 'plugin.json');
  if (!(await pathExists(pluginJsonPath))) {
    throw new Error(
      `Refusing to remove "${targetDir}" because it does not contain an Agent Blackboard plugin.json.`,
    );
  }

  const meta = JSON.parse(await fs.readFile(pluginJsonPath, 'utf8')) as { name?: string };
  if (meta.name !== PLUGIN_DIR_NAME) {
    throw new Error(
      `Refusing to remove "${targetDir}" because plugin.json name is "${meta.name ?? 'unknown'}" (expected "${PLUGIN_DIR_NAME}").`,
    );
  }

  await fs.rm(targetDir, { recursive: true, force: true });
  return { targetDir, removed: true };
}
