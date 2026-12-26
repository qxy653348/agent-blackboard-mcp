import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { launchOrFocusOverlay } from './bridge/overlay-launcher.js';
import { parseCliArgs } from './cli/args.js';
import {
  installAntigravityPlugin,
  uninstallAntigravityPlugin,
} from './cli/installer.js';
import { createBlackboardMcpServer } from './mcp-server.js';

export { parseCliArgs, type CliCommand, type CliOptions } from './cli/args.js';

declare const __APP_VERSION__: string;

const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.2.0';

function printHelp(): void {
  process.stdout.write(
    [
      `@qxy653348/agent-blackboard-mcp v${VERSION}`,
      '',
      'Usage:',
      '  agent-blackboard-mcp [options]',
      '  npx @qxy653348/agent-blackboard-mcp install-antigravity [--dir <path>] [--no-auto-overlay]',
      '  npx @qxy653348/agent-blackboard-mcp uninstall-antigravity [--dir <path>]',
      '',
      'Commands:',
      '  install-antigravity       Install or update the Antigravity plugin (default: ~/.gemini/config/plugins/agent-blackboard)',
      '  uninstall-antigravity     Remove the installed Antigravity plugin (preserves your blackboard data)',
      '',
      'Options:',
      '  --dir <path>              Custom plugin directory for install/uninstall-antigravity',
      '  --data-dir <path>         Global data directory for metadata and proposals',
      '  --default-project <path>  Default workspace directory when roots/list is unavailable',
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
    const lines = [
      `Installed Agent Blackboard v${result.version} for Antigravity`,
      `  Location : ${result.targetDir}`,
      `  Overlay  : ${
        result.includesWindowsOverlay
          ? result.overlayReplacedWhileRunning
            ? 'Windows Desktop Pet included (replaced live; quit & reopen overlay or reload Antigravity to activate)'
            : 'Windows Desktop Pet included (Ctrl+Alt+Shift+B global hotkey ready)'
          : 'Not bundled on this package (MCP + UI ready)'
      }`,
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

  const bundle = createBlackboardMcpServer({
    version: VERSION,
    dataDir: opts.dataDir,
    defaultProjectPath: opts.defaultProject,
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

  // Standalone desktop-pet launcher mode (no stdio MCP host needed)
  if (opts.openOverlay) {
    if (opts.defaultProject) {
      await bundle.store.ensureProject(opts.defaultProject, { setActive: true });
    }
    const res = await launchOrFocusOverlay({
      bridge: bundle.bridge,
      dataDir: bundle.store.globalStore.dataDir,
    });
    process.stderr.write(
      `[agent-blackboard] Floating overlay bridge running at ${res.url} (launched=${res.launched})\n`,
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
