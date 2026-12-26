export type CliCommand = 'serve' | 'install-antigravity' | 'uninstall-antigravity';

export interface CliOptions {
  command: CliCommand;
  installDir?: string;
  dataDir?: string;
  defaultProject?: string;
  openOverlay: boolean;
  noAutoOverlay: boolean;
  showVersion: boolean;
  showHelp: boolean;
}

export function parseCliArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    command: 'serve',
    openOverlay: false,
    noAutoOverlay: false,
    showVersion: false,
    showHelp: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === 'install-antigravity') {
      opts.command = 'install-antigravity';
    } else if (arg === 'uninstall-antigravity') {
      opts.command = 'uninstall-antigravity';
    } else if (arg === '--version' || arg === '-v') {
      opts.showVersion = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.showHelp = true;
    } else if (arg === '--open-overlay') {
      opts.openOverlay = true;
    } else if (arg === '--no-auto-overlay') {
      opts.noAutoOverlay = true;
    } else if (arg === '--dir' && argv[i + 1]) {
      opts.installDir = argv[++i];
    } else if (arg?.startsWith('--dir=')) {
      opts.installDir = arg.slice('--dir='.length);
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
