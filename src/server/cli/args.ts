export type CliCommand =
  | 'serve'
  | 'install-antigravity'
  | 'uninstall-antigravity'
  | 'status'
  | 'badge'
  | 'open'
  | 'toggle'
  | 'hide'
  | 'serve-bridge';

export interface CliOptions {
  command: CliCommand;
  installDir?: string;
  dataDir?: string;
  defaultProject?: string;
  projectPath?: string;
  subBoard?: string;
  port?: number;
  anchorX?: number;
  anchorY?: number;
  companion: boolean;
  json: boolean;
  openOverlay: boolean;
  noAutoOverlay: boolean;
  showVersion: boolean;
  showHelp: boolean;
}

const SUBCOMMANDS = new Set<CliCommand>([
  'install-antigravity',
  'uninstall-antigravity',
  'status',
  'badge',
  'open',
  'toggle',
  'hide',
  'serve-bridge',
]);

function parseFiniteNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

export function parseCliArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    command: 'serve',
    companion: false,
    json: false,
    openOverlay: false,
    noAutoOverlay: false,
    showVersion: false,
    showHelp: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;

    if (opts.command === 'serve' && SUBCOMMANDS.has(arg as CliCommand)) {
      opts.command = arg as CliCommand;
    } else if (arg === '--version' || arg === '-v') {
      opts.showVersion = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.showHelp = true;
    } else if (arg === '--open-overlay') {
      opts.openOverlay = true;
    } else if (arg === '--no-auto-overlay') {
      opts.noAutoOverlay = true;
    } else if (arg === '--companion' || arg === '--hide-orb') {
      opts.companion = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--dir' && argv[i + 1]) {
      opts.installDir = argv[++i];
    } else if (arg.startsWith('--dir=')) {
      opts.installDir = arg.slice('--dir='.length);
    } else if (arg === '--data-dir' && argv[i + 1]) {
      opts.dataDir = argv[++i];
    } else if (arg.startsWith('--data-dir=')) {
      opts.dataDir = arg.slice('--data-dir='.length);
    } else if (arg === '--default-project' && argv[i + 1]) {
      opts.defaultProject = argv[++i];
    } else if (arg.startsWith('--default-project=')) {
      opts.defaultProject = arg.slice('--default-project='.length);
    } else if (arg === '--project' && argv[i + 1]) {
      opts.projectPath = argv[++i];
    } else if (arg.startsWith('--project=')) {
      opts.projectPath = arg.slice('--project='.length);
    } else if (arg === '--sub-board' && argv[i + 1]) {
      opts.subBoard = argv[++i];
    } else if (arg.startsWith('--sub-board=')) {
      opts.subBoard = arg.slice('--sub-board='.length);
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = parseFiniteNumber(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      opts.port = parseFiniteNumber(arg.slice('--port='.length));
    } else if (arg === '--anchor-x' && argv[i + 1]) {
      opts.anchorX = parseFiniteNumber(argv[++i]);
    } else if (arg.startsWith('--anchor-x=')) {
      opts.anchorX = parseFiniteNumber(arg.slice('--anchor-x='.length));
    } else if (arg === '--anchor-y' && argv[i + 1]) {
      opts.anchorY = parseFiniteNumber(argv[++i]);
    } else if (arg.startsWith('--anchor-y=')) {
      opts.anchorY = parseFiniteNumber(arg.slice('--anchor-y='.length));
    }
  }

  return opts;
}
