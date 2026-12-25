import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { launchOrFocusOverlay } from './bridge/overlay-launcher.js';
import { createBlackboardMcpServer } from './mcp-server.js';

declare const __APP_VERSION__: string;

const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.1.0';

export interface CliOptions {
  dataDir?: string;
  defaultProject?: string;
  openOverlay: boolean;
  noAutoOverlay: boolean;
  showVersion: boolean;
  showHelp: boolean;
}

export function parseCliArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    openOverlay: false,
    noAutoOverlay: false,
    showVersion: false,
    showHelp: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--version' || arg === '-v') {
      opts.showVersion = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.showHelp = true;
    } else if (arg === '--open-overlay') {
      opts.openOverlay = true;
    } else if (arg === '--no-auto-overlay') {
      opts.noAutoOverlay = true;
    } else if (arg === '--data-dir' && argv[i + 1]) {
      opts.dataDir = argv[++i];
    } else if (arg?.startsWith('--data-dir=')) {
      opts.dataDir = arg.slice('--data-dir='.length);
    } else if (arg === '--default-project' && argv[i + 1]) {
      opts.defaultProject = argv[++i];
    } else if (arg?.startsWith('--default-project=')) {
      opts.defaultProject = arg.slice('--default-project='.length);
    }
  }

  return opts;
}

function printHelp(): void {
  process.stdout.write(
    [
      `agent-blackboard-mcp v${VERSION}`,
      '',
      'Usage: agent-blackboard-mcp [options]',
      '',
      'Options:',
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
