import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const SERVER_BUNDLE = path.join(rootDir, 'dist', 'server', 'index.js');
const UI_BUNDLE = path.join(rootDir, 'dist', 'ui', 'app.html');
// React 19 + @modelcontextprotocol/ext-apps + zod baseline is ~580 KB uncompressed (~160 KB gzip),
// well below the 10 MiB MCP Apps resource limit and keeping combined dist under 1.2 MB.
const MAX_UI_BYTES = 700 * 1024;
const MAX_TOTAL_BYTES = 1200 * 1024;

function fail(message) {
  process.stderr.write(`[verify:dist] ERROR: ${message}\n`);
  process.exit(1);
}

function walkTsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx|mts|js|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

// 1. Ensure zero console.log in server and shared source files
for (const sub of ['src/server', 'src/shared']) {
  for (const file of walkTsFiles(path.join(rootDir, sub))) {
    const raw = fs.readFileSync(file, 'utf8');
    const lines = raw.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const stripped = line.replace(/\/\/.*$/, '');
      if (/\bconsole\.log\s*\(/.test(stripped)) {
        fail(`Forbidden console.log found in ${path.relative(rootDir, file)}:${idx + 1}`);
      }
    });
  }
}

// 2. Check server bundle exists, shebang, LF, and size
if (!fs.existsSync(SERVER_BUNDLE)) {
  fail(`Missing server bundle: ${SERVER_BUNDLE}`);
}
const serverBuf = fs.readFileSync(SERVER_BUNDLE);
const firstLineEnd = serverBuf.indexOf(0x0a);
const firstLine = firstLineEnd === -1 ? serverBuf.toString('utf8') : serverBuf.subarray(0, firstLineEnd).toString('utf8');
if (firstLine !== '#!/usr/bin/env node') {
  fail(`Server bundle must begin with LF shebang "#!/usr/bin/env node", got: ${JSON.stringify(firstLine)}`);
}

// 3. Check UI single-file HTML exists, size, and strict CSP self-containment
if (!fs.existsSync(UI_BUNDLE)) {
  fail(`Missing UI bundle: ${UI_BUNDLE}`);
}
const uiStat = fs.statSync(UI_BUNDLE);
const serverStat = fs.statSync(SERVER_BUNDLE);
const uiHtml = fs.readFileSync(UI_BUNDLE, 'utf8');

if (uiStat.size === 0) {
  fail('UI bundle dist/ui/app.html is empty');
}
if (uiStat.size > MAX_UI_BYTES) {
  fail(`UI bundle exceeds ${(MAX_UI_BYTES / 1024).toFixed(0)} KB limit: ${(uiStat.size / 1024).toFixed(1)} KB`);
}
if (serverStat.size + uiStat.size > MAX_TOTAL_BYTES) {
  fail(
    `Combined dist size exceeds ${(MAX_TOTAL_BYTES / 1024).toFixed(0)} KB limit: ${((serverStat.size + uiStat.size) / 1024).toFixed(1)} KB`,
  );
}
if (/<(?:script|link)\b[^>]*(?:src|href)\s*=\s*["']https?:\/\//i.test(uiHtml)) {
  fail('UI bundle references external HTTP/HTTPS script or stylesheet (violates default CSP)');
}

// 4. Verify zero-node_modules isolated execution in temp directory
const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-blackboard-verify-'));
try {
  const isoServerDir = path.join(tmpBase, 'dist', 'server');
  const isoUiDir = path.join(tmpBase, 'dist', 'ui');
  const isoSkillsDir = path.join(tmpBase, 'skills', 'blackboard');
  const isoAssetsDir = path.join(tmpBase, 'assets');
  const isoInstallTarget = path.join(tmpBase, 'installed-plugin');
  fs.mkdirSync(isoServerDir, { recursive: true });
  fs.mkdirSync(isoUiDir, { recursive: true });
  fs.mkdirSync(isoSkillsDir, { recursive: true });
  fs.mkdirSync(isoAssetsDir, { recursive: true });

  const isoServerPath = path.join(isoServerDir, 'index.js');
  const isoUiPath = path.join(isoUiDir, 'app.html');
  fs.copyFileSync(SERVER_BUNDLE, isoServerPath);
  fs.copyFileSync(UI_BUNDLE, isoUiPath);
  fs.copyFileSync(path.join(rootDir, 'plugin.json'), path.join(tmpBase, 'plugin.json'));
  fs.copyFileSync(path.join(rootDir, 'mcp_config.json'), path.join(tmpBase, 'mcp_config.json'));
  fs.copyFileSync(
    path.join(rootDir, 'skills', 'blackboard', 'SKILL.md'),
    path.join(isoSkillsDir, 'SKILL.md'),
  );
  fs.copyFileSync(
    path.join(rootDir, 'assets', 'logo.svg'),
    path.join(isoAssetsDir, 'logo.svg'),
  );

  const versionOut = execFileSync(process.execPath, [isoServerPath, '--version'], {
    cwd: tmpBase,
    encoding: 'utf8',
    timeout: 15000,
  }).trim();

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const pluginMeta = JSON.parse(fs.readFileSync(path.join(rootDir, 'plugin.json'), 'utf8'));
  if (pkg.version !== pluginMeta.version) {
    fail(
      `Version mismatch between package.json (${pkg.version}) and plugin.json (${pluginMeta.version})`,
    );
  }
  if (!versionOut.includes(pkg.version)) {
    fail(`Unexpected --version output: ${JSON.stringify(versionOut)} (expected ${pkg.version})`);
  }

  // Verify isolated zero-node_modules install-antigravity command works cleanly
  execFileSync(
    process.execPath,
    [isoServerPath, 'install-antigravity', '--dir', isoInstallTarget],
    {
      cwd: tmpBase,
      encoding: 'utf8',
      timeout: 15000,
    },
  );
  for (const rel of [
    'plugin.json',
    'mcp_config.json',
    'dist/server/index.js',
    'dist/ui/app.html',
    'skills/blackboard/SKILL.md',
    'assets/logo.svg',
  ]) {
    if (!fs.existsSync(path.join(isoInstallTarget, rel))) {
      fail(`Isolated install-antigravity did not copy expected file: ${rel}`);
    }
  }

  process.stdout.write(
    `[verify:dist] OK — server: ${(serverStat.size / 1024).toFixed(1)} KB, ui: ${(uiStat.size / 1024).toFixed(1)} KB, total: ${((serverStat.size + uiStat.size) / 1024).toFixed(1)} KB, isolated --version: ${versionOut}, install-antigravity: OK\n`,
  );
} finally {
  fs.rmSync(tmpBase, { recursive: true, force: true });
}
