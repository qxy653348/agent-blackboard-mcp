import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { launchOrFocusOverlay } from './bridge/overlay-launcher.js';
import { parseCliArgs } from './cli/args.js';
import {
  discoverRunningBridge,
  fetchBridgeBadge,
  sendBridgeWindowCommand,
} from './cli/control.js';
import {
  installAntigravityPlugin,
  uninstallAntigravityPlugin,
} from './cli/installer.js';
import { createBlackboardMcpServer } from './mcp-server.js';

export { parseCliArgs, type CliCommand, type CliOptions } from './cli/args.js';

declare const __APP_VERSION__: string;

const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.4.0';

function printHelp(): void {
  process.stdout.write(
    [
      `@qxy653348/agent-blackboard-mcp v${VERSION}`,
      '',
      'Usage:',
      '  agent-blackboard-mcp [options]',
      '  npx @qxy653348/agent-blackboard-mcp install-antigravity [--dir <path>] [--no-auto-overlay]',
      '  npx @qxy653348/agent-blackboard-mcp uninstall-antigravity [--dir <path>]',
      '  agent-blackboard-mcp <status|badge|open|toggle|hide|serve-bridge> [options]',
      '',
      'Commands:',
      '  install-antigravity       Install or update the Antigravity plugin (default: ~/.gemini/config/plugins/agent-blackboard)',
      '  uninstall-antigravity     Remove the installed Antigravity plugin (preserves your blackboard data)',
      '  status                    Inspect running loopback bridge & URLs (add --json for desktop pet discovery)',
      '  badge                     Print open TODO & pending proposal counts for the active board',
      '  open / toggle / hide      Open, toggle, or hide the floating blackboard (companion pet trigger)',
      '  serve-bridge              Run headless local HTTP+SSE bridge for embedding into another desktop pet (?embed=1)',
      '',
      'Options:',
      '  --dir <path>              Custom plugin directory for install/uninstall-antigravity',
      '  --data-dir <path>         Global data directory for metadata and proposals',
      '  --default-project <path>  Default workspace directory when roots/list is unavailable',
      '  --project <path>          Target project path for open / toggle',
      '  --sub-board <slug>        Target sub-board slug/title for open / toggle',
      '  --port <number>           Optional fixed loopback port for serve-bridge (default: random)',
      '  --anchor-x <px>           Desktop pet anchor X coordinate (px) for companion popup placement',
      '  --anchor-y <px>           Desktop pet anchor Y coordinate (px) for companion popup placement',
      '  --companion               Companion mode: hide built-in 44x44 corner orb when collapsed',
      '  --json                    Machine-readable JSON output for status / badge / open / toggle / hide',
      '  --open-overlay            Start local bridge and launch the floating Desktop Pet overlay directly',
      '  --no-auto-overlay         Disable auto-spawning the collapsed floating icon on stdio startup',
      '  -v, --version             Print version and exit',
      '  -h, --help                Print help and exit',
      '',
    ].join('\n'),
  );
}

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));

  if (opts.showVersion) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  if (opts.showHelp) {
    printHelp();
    return;
  }

  if (opts.command === 'install-antigravity') {
    const result = await installAntigravityPlugin({
      targetDir: opts.installDir,
      noAutoOverlay: opts.noAutoOverlay,
    });
    const platformLabels: Record<'win32' | 'darwin' | 'linux', string> = {
      win32: 'Windows',
      darwin: 'macOS',
      linux: 'Linux',
    };
    const bundledSummary =
      result.bundledOverlays.length > 0
        ? result.bundledOverlays.map((p) => platformLabels[p]).join(' / ')
        : '';
    const overlayLine =
      result.bundledOverlays.length > 0
        ? result.overlayReplacedWhileRunning
          ? `${bundledSummary} Desktop Pet included (replaced live; quit & reopen overlay or reload Antigravity to activate)`
          : `${bundledSummary} Desktop Pet included (Ctrl+Alt+Shift+B global hotkey ready${result.includesCurrentPlatformOverlay ? '' : '; current OS uses MCP UI'})`
        : 'Not bundled on this package (MCP + UI ready)';

    const lines = [
      `Installed Agent Blackboard v${result.version} for Antigravity`,
      `  Location : ${result.targetDir}`,
      `  Overlay  : ${overlayLine}`,
      `  Auto-icon: ${result.noAutoOverlay ? 'Disabled (--no-auto-overlay)' : 'Enabled (collapsed 44x44 corner icon)'}`,
      '',
      'Next step: Reload or restart Antigravity to activate Agent Blackboard.',
      '',
    ];
    process.stdout.write(lines.join('\n'));
    return;
  }

  if (opts.command === 'uninstall-antigravity') {
    const result = await uninstallAntigravityPlugin({ targetDir: opts.installDir });
    if (result.removed) {
      process.stdout.write(
        `Removed Agent Blackboard Antigravity plugin from ${result.targetDir}\nYour project .blackboard/*.md files and global metadata were preserved.\n`,
      );
    } else {
      process.stdout.write(`Agent Blackboard plugin was not found at ${result.targetDir}\n`);
    }
    return;
  }

  // Third-party desktop pet discovery & lightweight status/badge commands
  if (opts.command === 'status' || opts.command === 'badge') {
    const running = await discoverRunningBridge(opts.dataDir);
    if (!running) {
      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ running: false })}\n`);
      } else {
        process.stdout.write('Agent Blackboard bridge is not running.\n');
      }
      return;
    }

    const badge = await fetchBridgeBadge(running);
    if (opts.command === 'badge') {
      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ running: true, ...(badge ?? {}) })}\n`);
      } else if (badge) {
        process.stdout.write(
          `${badge.projectName}${badge.activeSubBoardTitle ? ` / ${badge.activeSubBoardTitle}` : ''} — open=${badge.openTodoCount}, done=${badge.doneTodoCount}, proposals=${badge.pendingProposalCount}\n`,
        );
      } else {
        process.stdout.write('Unable to read badge from running bridge.\n');
      }
      return;
    }

    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ running: true, ...running, badge })}\n`);
    } else {
      const lines = [
        `Agent Blackboard bridge is running (v${running.version ?? VERSION})`,
        `  PID      : ${running.pid}`,
        `  Port     : ${running.port}`,
        `  Clients  : ${running.clients}`,
        `  URL      : ${running.url}`,
        `  Embed URL: ${running.embedUrl}`,
        `  Data Dir : ${running.dataDir}`,
      ];
      if (badge) {
        lines.push(
          `  Active   : ${badge.projectName}${badge.activeSubBoardTitle ? ` / ${badge.activeSubBoardTitle}` : ''} (open=${badge.openTodoCount}, proposals=${badge.pendingProposalCount})`,
        );
      }
      process.stdout.write(`${lines.join('\n')}\n`);
    }
    return;
  }

  // Companion trigger commands: forward to live bridge if running
  if (opts.command === 'open' || opts.command === 'toggle' || opts.command === 'hide') {
    const running = await discoverRunningBridge(opts.dataDir);
    if (running) {
      const res = await sendBridgeWindowCommand(running, opts.command, {
        projectPath: opts.projectPath ?? opts.defaultProject,
        subBoard: opts.subBoard,
        anchorX: opts.anchorX,
        anchorY: opts.anchorY,
        companion: opts.companion ? true : undefined,
      });
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(res)}\n`);
      } else {
        process.stdout.write(`Sent "${opts.command}" to running Agent Blackboard bridge (${running.baseUrl}).\n`);
      }
      return;
    }

    if (opts.command === 'hide') {
      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ ok: true, running: false })}\n`);
      } else {
        process.stdout.write('Agent Blackboard is not running.\n');
      }
      return;
    }
    // Fall through to launch standalone overlay for open / toggle when no bridge is running
    opts.openOverlay = true;
  }

  const bundle = createBlackboardMcpServer({
    version: VERSION,
    dataDir: opts.dataDir,
    defaultProjectPath: opts.projectPath ?? opts.defaultProject,
  });

  const cleanup = async () => {
    await bundle.close().catch(() => {});
  };

  process.once('SIGINT', () => {
    void cleanup().finally(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void cleanup().finally(() => process.exit(0));
  });

  // Headless loopback bridge mode for embedding inside third-party Electron / Tauri / WebView pets
  if (opts.command === 'serve-bridge') {
    if (opts.projectPath ?? opts.defaultProject) {
      await bundle.store.ensureProject((opts.projectPath ?? opts.defaultProject)!, {
        setActive: true,
      });
    }
    const url = await bundle.bridge.ensureStarted({ port: opts.port });
    const info = {
      ok: true,
      version: VERSION,
      url,
      embedUrl: bundle.bridge.getEmbedUrl(),
      baseUrl: bundle.bridge.getBaseUrl(),
      token: bundle.bridge.getToken(),
      port: bundle.bridge.getPort(),
      pid: process.pid,
      dataDir: bundle.store.globalStore.dataDir,
    };
    process.stdout.write(`${JSON.stringify(info)}\n`);
    // Keep alive until SIGINT / SIGTERM
    await new Promise<void>(() => {});
    return;
  }

  // Standalone desktop-pet launcher mode (no stdio MCP host needed)
  if (opts.openOverlay) {
    if (opts.projectPath ?? opts.defaultProject) {
      await bundle.store.ensureProject((opts.projectPath ?? opts.defaultProject)!, {
        setActive: true,
      });
    }
    const res = await launchOrFocusOverlay({
      bridge: bundle.bridge,
      dataDir: bundle.store.globalStore.dataDir,
      companion: opts.companion,
      anchorX: opts.anchorX,
      anchorY: opts.anchorY,
      startCollapsed: false,
    });
    process.stderr.write(
      `[agent-blackboard] Floating overlay bridge running at ${res.url} (launched=${res.launched}, companion=${opts.companion})\n`,
    );

    // Keep alive while overlay SSE is active; shut down cleanly once overlay closes after connecting
    let sawClient = false;
    const monitor = setInterval(() => {
      const count = bundle.bridge.getConnectedClientCount();
      if (count > 0) {
        sawClient = true;
      } else if (sawClient) {
        clearInterval(monitor);
        void cleanup().finally(() => process.exit(0));
      }
    }, 1500);
    return;
  }

  const transport = new StdioServerTransport();
  await bundle.server.connect(transport);

  // Auto-spawn the unobtrusive 44x44 floating icon in the upper-left corner of Antigravity
  const disableAuto =
    opts.noAutoOverlay || process.env.AGENT_BLACKBOARD_NO_AUTO_OVERLAY === '1';
  if (!disableAuto) {
    void launchOrFocusOverlay({
      bridge: bundle.bridge,
      dataDir: bundle.store.globalStore.dataDir,
      startCollapsed: true,
      companion: opts.companion,
    }).catch(() => {
      // Non-fatal if running on a headless environment or non-Windows OS
    });
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.stack ?? err.message : String(err);
  process.stderr.write(`[agent-blackboard] Fatal error: ${message}\n`);
  process.exit(1);
});
