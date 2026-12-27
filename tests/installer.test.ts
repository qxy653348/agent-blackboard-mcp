import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCliArgs } from '../src/server/cli/args.js';
import {
  getDefaultAntigravityPluginDir,
  installAntigravityPlugin,
  uninstallAntigravityPlugin,
} from '../src/server/cli/installer.js';

describe('CLI arg parser & Antigravity plugin installer', () => {
  let tmpRoot: string;
  let mockPkgRoot: string;
  let targetPluginDir: string;

  async function seedMockPackage(opts?: { includeOverlayExe?: boolean; omitUi?: boolean }) {
    await fs.mkdir(path.join(mockPkgRoot, 'dist', 'server'), { recursive: true });
    await fs.mkdir(path.join(mockPkgRoot, 'dist', 'ui'), { recursive: true });
    await fs.mkdir(path.join(mockPkgRoot, 'skills', 'blackboard'), { recursive: true });
    await fs.mkdir(path.join(mockPkgRoot, 'assets'), { recursive: true });

    await fs.writeFile(
      path.join(mockPkgRoot, 'plugin.json'),
      JSON.stringify({ name: 'agent-blackboard', version: '0.2.0' }, null, 2),
      'utf8',
    );
    await fs.writeFile(
      path.join(mockPkgRoot, 'mcp_config.json'),
      JSON.stringify(
        {
          mcpServers: {
            blackboard: {
              command: 'node',
              args: ['${PLUGIN_ROOT}/dist/server/index.js', '--data-dir', '${PLUGIN_DATA}'],
            },
          },
        },
        null,
        2,
      ),
      'utf8',
    );
    await fs.writeFile(
      path.join(mockPkgRoot, 'dist', 'server', 'index.js'),
      '#!/usr/bin/env node\nconsole.error("mock");\n',
      'utf8',
    );
    if (!opts?.omitUi) {
      await fs.writeFile(
        path.join(mockPkgRoot, 'dist', 'ui', 'app.html'),
        '<!doctype html><html><body>mock</body></html>',
        'utf8',
      );
    }
    await fs.writeFile(
      path.join(mockPkgRoot, 'skills', 'blackboard', 'SKILL.md'),
      '---\nname: blackboard\n---\n',
      'utf8',
    );
    await fs.writeFile(path.join(mockPkgRoot, 'assets', 'logo.svg'), '<svg></svg>', 'utf8');
    await fs.writeFile(path.join(mockPkgRoot, 'README.md'), '# Mock\n', 'utf8');

    if (opts?.includeOverlayExe) {
      await fs.mkdir(path.join(mockPkgRoot, 'dist', 'desktop'), { recursive: true });
      await fs.writeFile(
        path.join(mockPkgRoot, 'dist', 'desktop', 'AgentBlackboardOverlay.exe'),
        Buffer.from('MZ-mock-overlay-binary'),
      );
    }
  }

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-installer-'));
    mockPkgRoot = path.join(tmpRoot, 'pkg');
    targetPluginDir = path.join(tmpRoot, 'plugins', 'agent-blackboard');
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('parses CLI commands and flags accurately', () => {
    expect(parseCliArgs([])).toEqual({
      command: 'serve',
      companion: false,
      json: false,
      openOverlay: false,
      noAutoOverlay: false,
      showVersion: false,
      showHelp: false,
    });

    expect(
      parseCliArgs([
        'install-antigravity',
        '--dir',
        '/custom/plugins/agent-blackboard',
        '--no-auto-overlay',
      ]),
    ).toEqual({
      command: 'install-antigravity',
      installDir: '/custom/plugins/agent-blackboard',
      companion: false,
      json: false,
      openOverlay: false,
      noAutoOverlay: true,
      showVersion: false,
      showHelp: false,
    });

    expect(parseCliArgs(['uninstall-antigravity', '--dir=/tmp/bb'])).toMatchObject({
      command: 'uninstall-antigravity',
      installDir: '/tmp/bb',
    });

    expect(
      parseCliArgs(['--open-overlay', '--data-dir=/d', '--default-project', '/p']),
    ).toMatchObject({
      command: 'serve',
      openOverlay: true,
      dataDir: '/d',
      defaultProject: '/p',
    });

    expect(
      parseCliArgs([
        'toggle',
        '--companion',
        '--anchor-x',
        '1280',
        '--anchor-y=640',
        '--project',
        '/repo',
        '--sub-board=auth',
        '--json',
      ]),
    ).toMatchObject({
      command: 'toggle',
      companion: true,
      anchorX: 1280,
      anchorY: 640,
      projectPath: '/repo',
      subBoard: 'auth',
      json: true,
    });

    expect(parseCliArgs(['serve-bridge', '--port=18420'])).toMatchObject({
      command: 'serve-bridge',
      port: 18420,
    });

    expect(parseCliArgs(['status', '--json'])).toMatchObject({
      command: 'status',
      json: true,
    });
  });

  it('computes default Antigravity plugin path under home directory', () => {
    const dir = getDefaultAntigravityPluginDir('/mock/home');
    expect(dir).toBe(path.join('/mock/home', '.gemini', 'config', 'plugins', 'agent-blackboard'));
  });

  it('installs plugin files including Windows overlay binary and docs', async () => {
    await seedMockPackage({ includeOverlayExe: true });

    const res = await installAntigravityPlugin({
      sourceRoot: mockPkgRoot,
      targetDir: targetPluginDir,
    });

    expect(res.version).toBe('0.2.0');
    expect(res.includesWindowsOverlay).toBe(true);
    expect(res.noAutoOverlay).toBe(false);
    expect(res.copiedFiles).toContain('dist/desktop/AgentBlackboardOverlay.exe');

    const installedMcp = JSON.parse(
      await fs.readFile(path.join(targetPluginDir, 'mcp_config.json'), 'utf8'),
    ) as { mcpServers: { blackboard: { args: string[] } } };
    expect(installedMcp.mcpServers.blackboard.args).not.toContain('--no-auto-overlay');

    const overlayBuf = await fs.readFile(
      path.join(targetPluginDir, 'dist', 'desktop', 'AgentBlackboardOverlay.exe'),
    );
    expect(overlayBuf.toString()).toBe('MZ-mock-overlay-binary');
  });

  it('injects --no-auto-overlay into mcp_config.json when requested', async () => {
    await seedMockPackage({ includeOverlayExe: false });

    const res = await installAntigravityPlugin({
      sourceRoot: mockPkgRoot,
      targetDir: targetPluginDir,
      noAutoOverlay: true,
    });

    expect(res.includesWindowsOverlay).toBe(false);
    expect(res.noAutoOverlay).toBe(true);

    const installedMcp = JSON.parse(
      await fs.readFile(path.join(targetPluginDir, 'mcp_config.json'), 'utf8'),
    ) as { mcpServers: { blackboard: { args: string[] } } };
    expect(installedMcp.mcpServers.blackboard.args).toContain('--no-auto-overlay');
  });

  it('fails clearly when required build artifacts are missing', async () => {
    await seedMockPackage({ omitUi: true });

    await expect(
      installAntigravityPlugin({
        sourceRoot: mockPkgRoot,
        targetDir: targetPluginDir,
      }),
    ).rejects.toThrow(/dist\/ui\/app\.html/);
  });

  it('cleans up stale .old overlay backups during upgrade', async () => {
    await seedMockPackage({ includeOverlayExe: true });
    const desktopDir = path.join(targetPluginDir, 'dist', 'desktop');
    await fs.mkdir(desktopDir, { recursive: true });
    const staleBackup = path.join(desktopDir, 'AgentBlackboardOverlay.exe.old.9999');
    await fs.writeFile(staleBackup, 'stale');

    await installAntigravityPlugin({
      sourceRoot: mockPkgRoot,
      targetDir: targetPluginDir,
    });

    await expect(fs.access(staleBackup)).rejects.toThrow();
  });

  it('uninstalls a valid plugin directory and refuses to delete unrelated folders', async () => {
    await seedMockPackage();
    await installAntigravityPlugin({
      sourceRoot: mockPkgRoot,
      targetDir: targetPluginDir,
    });

    const removed = await uninstallAntigravityPlugin({ targetDir: targetPluginDir });
    expect(removed.removed).toBe(true);

    const removedAgain = await uninstallAntigravityPlugin({ targetDir: targetPluginDir });
    expect(removedAgain.removed).toBe(false);

    // Create an unrelated folder and ensure uninstall refuses to delete it
    const unrelatedDir = path.join(tmpRoot, 'other-plugin');
    await fs.mkdir(unrelatedDir, { recursive: true });
    await fs.writeFile(
      path.join(unrelatedDir, 'plugin.json'),
      JSON.stringify({ name: 'some-other-plugin' }),
      'utf8',
    );

    await expect(uninstallAntigravityPlugin({ targetDir: unrelatedDir })).rejects.toThrow(
      /Refusing to remove/,
    );
  });
});
