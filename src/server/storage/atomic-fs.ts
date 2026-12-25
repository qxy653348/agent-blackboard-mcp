import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isValidSubBoardSlug } from '../../shared/schemas.js';

export class PathSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathSecurityError';
  }
}

export const EMPTY_FILE_REVISION = computeRevision('');

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/;
const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRY_DELAYS_MS = [20, 50, 100];

/**
 * Computes a stable 16-char SHA-256 hex revision token for UTF-8 text or raw bytes.
 */
export function computeRevision(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
}

/**
 * Generates a compact random hex identifier with a human-readable prefix.
 */
export function generateId(prefix: string, byteLength = 6): string {
  return `${prefix}_${crypto.randomBytes(byteLength).toString('hex')}`;
}

/**
 * Validates a sub-board slug against path traversal, invalid characters, and Windows device names.
 */
export function assertValidSlug(slug: string): string {
  if (!isValidSubBoardSlug(slug)) {
    throw new PathSecurityError(`Unsafe or invalid sub-board slug: "${slug}"`);
  }
  return slug;
}

/**
 * Converts a file:// URI (including Windows file:///C:/... and percent-encoded paths)
 * into a local filesystem path. Returns null for non-file URIs.
 */
export function fileUriToPath(uri: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'file:') {
    return null;
  }
  const afterScheme = uri.slice('file:'.length);
  if (afterScheme === '//' || afterScheme === '') {
    return null;
  }

  // Handle Windows-style file:///C:/... URIs consistently on any host OS (including Linux CI)
  const decodedPathname = decodeURIComponent(parsed.pathname);
  if (/^\/[a-zA-Z]:(?:\/|$)/.test(decodedPathname)) {
    const winPath = decodedPathname.slice(1).replace(/\//g, '\\');
    return stripTrailingSeparators(winPath);
  }

  try {
    return stripTrailingSeparators(fileURLToPath(parsed));
  } catch {
    return stripTrailingSeparators(decodedPathname);
  }
}

/**
 * Converts a local filesystem path into a file:// URI.
 */
export function pathToFileUri(fsPath: string): string {
  if (WINDOWS_DRIVE_RE.test(fsPath)) {
    const normalized = fsPath.replace(/\\/g, '/');
    const encoded = normalized
      .split('/')
      .map((seg, idx) => (idx === 0 ? seg : encodeURIComponent(seg)))
      .join('/');
    return `file:///${encoded}`;
  }
  return pathToFileURL(path.resolve(fsPath)).href;
}

function stripTrailingSeparators(input: string): string {
  if (/^[a-zA-Z]:[\\/]?$/.test(input)) {
    const drive = input[0]!.toUpperCase();
    return `${drive}:\\`;
  }
  if (input === '/' || input === '\\') {
    return input;
  }
  return input.replace(/[\\/]+$/, '');
}

/**
 * Normalizes a filesystem path or file:// URI into a canonical display path.
 * Preserves Windows drive-letter semantics cleanly across platforms.
 */
export function normalizeFsPath(rawPath: string): string {
  if (!rawPath || rawPath.includes('\0')) {
    throw new PathSecurityError('Invalid filesystem path');
  }

  const trimmed = rawPath.trim();
  const unwrapped = trimmed.startsWith('file://') ? fileUriToPath(trimmed) : trimmed;
  if (!unwrapped) {
    throw new PathSecurityError(`Invalid file URI: "${rawPath}"`);
  }

  if (WINDOWS_DRIVE_RE.test(unwrapped)) {
    // Normalize Windows paths consistently even when tested on POSIX
    const normalizedWin = path.win32.normalize(unwrapped);
    const upperDrive = normalizedWin[0]!.toUpperCase() + normalizedWin.slice(1);
    return stripTrailingSeparators(upperDrive);
  }

  return stripTrailingSeparators(path.resolve(unwrapped));
}

/**
 * Produces a case-normalized canonical key for deterministic projectId hashing.
 * On Windows paths (drive-letter or win32 runtime), lowercases so F:\Proj and f:/proj/ collide cleanly.
 */
export function canonicalPathKey(rawPath: string): string {
  const normalized = normalizeFsPath(rawPath);
  if (WINDOWS_DRIVE_RE.test(normalized) || process.platform === 'win32') {
    return normalized.replace(/\\/g, '/').toLowerCase();
  }
  return normalized;
}

/**
 * Computes deterministic 16-char projectId from a normalized root path.
 */
export function computeProjectId(rootPath: string): string {
  return crypto.createHash('sha256').update(canonicalPathKey(rootPath)).digest('hex').slice(0, 16);
}

/**
 * Ensures targetPath resolves strictly inside allowedParentDir (preventing ../ and prefix spoofing).
 */
export function assertPathInsideDir(targetPath: string, allowedParentDir: string): string {
  const resolvedParent = path.resolve(allowedParentDir);
  const resolvedTarget = path.resolve(targetPath);

  const cmpParent = process.platform === 'win32' ? resolvedParent.toLowerCase() : resolvedParent;
  const cmpTarget = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;

  const rel = path.relative(cmpParent, cmpTarget);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new PathSecurityError(
      `Path "${resolvedTarget}" escapes allowed directory "${resolvedParent}"`,
    );
  }

  return resolvedTarget;
}

export async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(targetPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

export async function readTextFileIfExists(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  const raw = await readTextFileIfExists(filePath);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Corrupt JSON in "${filePath}": ${message}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface AtomicWriteOptions {
  renameFn?: (oldPath: string, newPath: string) => Promise<void>;
  retryDelaysMs?: number[];
}

/**
 * Writes UTF-8 content atomically using a unique temporary file + rename,
 * with short retry backoff for transient Windows file locks (EPERM / EBUSY / EACCES).
 */
export async function atomicWriteFile(
  filePath: string,
  content: string,
  options?: AtomicWriteOptions,
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const suffix = `${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = `${filePath}.${suffix}`;
  const renameFn = options?.renameFn ?? fs.rename;
  const delays = options?.retryDelaysMs ?? RETRY_DELAYS_MS;

  try {
    await fs.writeFile(tmpPath, content, 'utf8');

    let lastErr: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        await renameFn(tmpPath, filePath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code && TRANSIENT_RENAME_CODES.has(code) && attempt < delays.length) {
          await sleep(delays[attempt]!);
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export async function atomicWriteJson(filePath: string, value: unknown): Promise<void> {
  await atomicWriteFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export async function removeFileIfExists(filePath: string): Promise<boolean> {
  try {
    await fs.unlink(filePath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

/**
 * Lightweight in-process async mutex keyed by arbitrary string (e.g. canonical file path).
 * Serializes concurrent read-modify-write cycles on the same resource without blocking unrelated keys.
 */
export class KeyedAsyncLock {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const normalizedKey = process.platform === 'win32' ? key.toLowerCase() : key;
    const prev = this.tails.get(normalizedKey) ?? Promise.resolve();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const nextTail = prev.then(() => gate);
    this.tails.set(normalizedKey, nextTail);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(normalizedKey) === nextTail) {
        this.tails.delete(normalizedKey);
      }
    }
  }
}
