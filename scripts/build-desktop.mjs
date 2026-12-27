import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

if (process.platform === 'win32') {
  execFileSync(
    'dotnet',
    [
      'publish',
      'desktop/win-overlay/AgentBlackboardOverlay.csproj',
      '-c',
      'Release',
      '-r',
      'win-x64',
      '-o',
      'dist/desktop',
    ],
    { cwd: rootDir, stdio: 'inherit' },
  );
} else if (process.platform === 'darwin') {
  execFileSync('bash', ['desktop/macos-overlay/build.sh'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
} else if (process.platform === 'linux') {
  execFileSync('bash', ['desktop/linux-overlay/build.sh'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
} else {
  process.stderr.write(
    `[build:desktop] Unsupported native overlay build platform: ${process.platform}\n`,
  );
  process.exit(1);
}
