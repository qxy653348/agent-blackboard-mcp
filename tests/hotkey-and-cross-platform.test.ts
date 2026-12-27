import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  OVERLAY_BINARIES,
  getOverlayBinaryCandidatesForPlatform,
  resolveOverlayExecutablePath,
} from '../src/server/bridge/overlay-launcher.js';
import { installAntigravityPlugin } from '../src/server/cli/installer.js';
import {
  extractMainHotkeyToken,
  normalizeHotkeySpec,
  recordHotkeyFromKeyEvent,
} from '../src/ui/utils/hotkey-helpers.js';

describe('Global hotkey recorder & normalizer', () => {
  it('records valid multi-modifier and special-key combinations', () => {
    expect(
      recordHotkeyFromKeyEvent({
        key: 'b',
        code: 'KeyB',
        ctrlKey: true,
        altKey: true,
        shiftKey: true,
      }),
    ).toEqual({ status: 'recorded', hotkey: 'Ctrl+Alt+Shift+B' });

    expect(
      recordHotkeyFromKeyEvent({
        key: ' ',
        code: 'Space',
        altKey: true,
      }),
    ).toEqual({ status: 'recorded', hotkey: 'Alt+Space' });

    expect(
      recordHotkeyFromKeyEvent({
        key: '`',
        code: 'Backquote',
        ctrlKey: true,
      }),
    ).toEqual({ status: 'recorded', hotkey: 'Ctrl+Backquote' });

    expect(
      recordHotkeyFromKeyEvent({
        key: 'F12',
        code: 'F12',
        shiftKey: true,
      }),
    ).toEqual({ status: 'recorded', hotkey: 'Shift+F12' });
  });

  it('normalizes macOS Option dead-keys and Shift+Digit symbols via physical code', () => {
    // On macOS, Option+B produces key="∫" while code="KeyB"
    expect(
      recordHotkeyFromKeyEvent({
        key: '∫',
        code: 'KeyB',
        altKey: true,
        metaKey: true,
      }),
    ).toEqual({ status: 'recorded', hotkey: 'Alt+Meta+B' });

    // On all platforms, Shift+Digit1 produces key="!" while code="Digit1"
    expect(
      recordHotkeyFromKeyEvent({
        key: '!',
        code: 'Digit1',
        ctrlKey: true,
        shiftKey: true,
      }),
    ).toEqual({ status: 'recorded', hotkey: 'Ctrl+Shift+1' });
  });

  it('handles Escape cancel, unmodified Backspace clear, and modifier-only pending preview', () => {
    expect(recordHotkeyFromKeyEvent({ key: 'Escape', code: 'Escape' })).toEqual({
      status: 'cancel',
    });

    expect(recordHotkeyFromKeyEvent({ key: 'Backspace', code: 'Backspace' })).toEqual({
      status: 'clear',
    });

    expect(recordHotkeyFromKeyEvent({ key: 'Delete', code: 'Delete' })).toEqual({
      status: 'clear',
    });

    // Modified Backspace is recorded instead of clearing
    expect(
      recordHotkeyFromKeyEvent({
        key: 'Backspace',
        code: 'Backspace',
        ctrlKey: true,
        altKey: true,
      }),
    ).toEqual({
      status: 'recorded',
      hotkey: 'Ctrl+Alt+Backspace',
    });

    expect(
      recordHotkeyFromKeyEvent({
        key: 'Shift',
        code: 'ShiftLeft',
        ctrlKey: true,
        shiftKey: true,
      }),
    ).toEqual({
      status: 'pending',
      preview: 'Ctrl+Shift+…',
    });
  });

  it('rejects bare keys and Shift+Letter combos that would break everyday typing', () => {
    const bare = recordHotkeyFromKeyEvent({ key: 'b', code: 'KeyB' });
    expect(bare.status).toBe('invalid');

    const shiftOnly = recordHotkeyFromKeyEvent({
      key: 'A',
      code: 'KeyA',
      shiftKey: true,
    });
    expect(shiftOnly.status).toBe('invalid');
  });

  it('normalizes cross-platform hotkey spec strings and rejects unsafe specs', () => {
    expect(normalizeHotkeySpec('cmd + opt + shift + k')).toBe('Alt+Shift+Meta+K');
    expect(normalizeHotkeySpec('win+ctrl+`')).toBe('Ctrl+Meta+Backquote');
    expect(normalizeHotkeySpec('Shift+F5')).toBe('Shift+F5');
    expect(normalizeHotkeySpec('Shift+A')).toBeNull();
    expect(normalizeHotkeySpec('Ctrl+Shift')).toBeNull();
    expect(extractMainHotkeyToken('ArrowUp', 'ArrowUp')).toBe('Up');
  });
});

describe('Cross-platform native overlay resolution & multi-OS installer', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-cross-overlay-'));
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('resolves platform-specific overlay binaries for Windows, macOS, and Linux (x64 & arm64)', async () => {
    const desktopDir = path.join(tmpRoot, 'desktop');
    await fs.mkdir(desktopDir, { recursive: true });

    const winBin = path.join(desktopDir, OVERLAY_BINARIES.win32);
    const macBin = path.join(desktopDir, OVERLAY_BINARIES.darwin);
    const linuxX64Bin = path.join(desktopDir, OVERLAY_BINARIES.linuxX64);
    const linuxArmBin = path.join(desktopDir, OVERLAY_BINARIES.linuxArm64);

    await Promise.all([
      fs.writeFile(winBin, 'MZ-win'),
      fs.writeFile(macBin, 'MachO-universal'),
      fs.writeFile(linuxX64Bin, 'ELF-x64'),
      fs.writeFile(linuxArmBin, 'ELF-arm64'),
    ]);

    expect(getOverlayBinaryCandidatesForPlatform('freebsd' as NodeJS.Platform)).toEqual([]);

    expect(
      await resolveOverlayExecutablePath(undefined, {
        platform: 'win32',
        arch: 'x64',
        searchDirs: [desktopDir],
        envOverride: '',
      }),
    ).toBe(winBin);

    expect(
      await resolveOverlayExecutablePath(undefined, {
        platform: 'darwin',
        arch: 'arm64',
        searchDirs: [desktopDir],
        envOverride: '',
      }),
    ).toBe(macBin);

    expect(
      await resolveOverlayExecutablePath(undefined, {
        platform: 'linux',
        arch: 'x64',
        searchDirs: [desktopDir],
        envOverride: '',
      }),
    ).toBe(linuxX64Bin);

    expect(
      await resolveOverlayExecutablePath(undefined, {
        platform: 'linux',
        arch: 'arm64',
        searchDirs: [desktopDir],
        envOverride: '',
      }),
    ).toBe(linuxArmBin);
  });

  it('installs Windows, macOS, and Linux overlay binaries together in a unified plugin package', async () => {
    const pkgRoot = path.join(tmpRoot, 'pkg');
    const targetDir = path.join(tmpRoot, 'installed');

    await fs.mkdir(path.join(pkgRoot, 'dist', 'server'), { recursive: true });
    await fs.mkdir(path.join(pkgRoot, 'dist', 'ui'), { recursive: true });
    await fs.mkdir(path.join(pkgRoot, 'dist', 'desktop'), { recursive: true });
    await fs.mkdir(path.join(pkgRoot, 'skills', 'blackboard'), { recursive: true });
    await fs.mkdir(path.join(pkgRoot, 'assets'), { recursive: true });

    await Promise.all([
      fs.writeFile(
        path.join(pkgRoot, 'plugin.json'),
        JSON.stringify({ name: 'agent-blackboard', version: '0.4.0' }),
      ),
      fs.writeFile(
        path.join(pkgRoot, 'mcp_config.json'),
        JSON.stringify({ mcpServers: { blackboard: { command: 'node', args: [] } } }),
      ),
      fs.writeFile(path.join(pkgRoot, 'dist', 'server', 'index.js'), '#!/usr/bin/env node\n'),
      fs.writeFile(path.join(pkgRoot, 'dist', 'ui', 'app.html'), '<html></html>'),
      fs.writeFile(path.join(pkgRoot, 'skills', 'blackboard', 'SKILL.md'), '# skill\n'),
      fs.writeFile(path.join(pkgRoot, 'assets', 'logo.svg'), '<svg></svg>'),
      fs.writeFile(path.join(pkgRoot, 'dist', 'desktop', OVERLAY_BINARIES.win32), 'win'),
      fs.writeFile(path.join(pkgRoot, 'dist', 'desktop', OVERLAY_BINARIES.darwin), 'mac'),
      fs.writeFile(path.join(pkgRoot, 'dist', 'desktop', OVERLAY_BINARIES.linuxX64), 'linux'),
    ]);

    const res = await installAntigravityPlugin({ sourceRoot: pkgRoot, targetDir });

    expect(res.version).toBe('0.4.0');
    expect(res.includesWindowsOverlay).toBe(true);
    expect(res.bundledOverlays).toEqual(['win32', 'darwin', 'linux']);
    expect(res.copiedFiles).toContain(`dist/desktop/${OVERLAY_BINARIES.win32}`);
    expect(res.copiedFiles).toContain(`dist/desktop/${OVERLAY_BINARIES.darwin}`);
    expect(res.copiedFiles).toContain(`dist/desktop/${OVERLAY_BINARIES.linuxX64}`);
  });
});
