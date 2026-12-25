import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ProposeBlackboardUpdateInputSchema,
  SafeSlugSchema,
  isValidSubBoardSlug,
  slugifySubBoardTitle,
} from '../src/shared/schemas.js';
import {
  KeyedAsyncLock,
  PathSecurityError,
  assertPathInsideDir,
  assertValidSlug,
  atomicWriteFile,
  canonicalPathKey,
  computeProjectId,
  fileUriToPath,
  normalizeFsPath,
  pathToFileUri,
  readJsonFile,
  removeFileIfExists,
} from '../src/server/storage/atomic-fs.js';
import {
  isBlackboardGitExcluded,
  isGitRepository,
  setBlackboardGitExcluded,
} from '../src/server/storage/git-exclude.js';

describe('schemas & slug security', () => {
  it('accepts safe ASCII and CJK slugs and rejects traversal or Windows device names', () => {
    expect(isValidSubBoardSlug('auth-refactor')).toBe(true);
    expect(isValidSubBoardSlug('重构-登录鉴权_v2')).toBe(true);
    expect(SafeSlugSchema.safeParse('dark-mode-fix').success).toBe(true);

    const unsafe = [
      '',
      '..',
      '../secret',
      'a/b',
      'a\\b',
      'CON',
      'con',
      'PRN',
      'AUX',
      'nul',
      'COM1',
      'lpt9',
      'a'.repeat(65),
      'hello world',
      'foo.bar',
    ];
    for (const bad of unsafe) {
      expect(isValidSubBoardSlug(bad)).toBe(false);
      expect(() => assertValidSlug(bad)).toThrow(PathSecurityError);
    }
  });

  it('slugifies English, CJK, punctuation-only, and Windows reserved titles safely', () => {
    expect(slugifySubBoardTitle('Auth Refactor / OAuth2')).toBe('auth-refactor-oauth2');
    expect(slugifySubBoardTitle('重构 登录鉴权')).toBe('重构-登录鉴权');
    expect(slugifySubBoardTitle('CON')).toBe('board-con');
    const emojiSlug = slugifySubBoardTitle('🚀✨!!!');
    expect(emojiSlug.startsWith('board-')).toBe(true);
    expect(isValidSubBoardSlug(emojiSlug)).toBe(true);
  });

  it('imposes no artificial character limits on goal, TODO, note, or summary text', () => {
    const longText = '超长文本无字数上限_'.repeat(2500); // > 20,000 chars
    const parsed = ProposeBlackboardUpdateInputSchema.safeParse({
      scope: 'project',
      summary: longText,
      operations: [
        { op: 'set_goal', goal: longText },
        { op: 'add_todo', text: longText },
        { op: 'add_note', text: longText },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('atomic-fs path handling & concurrency', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-atomic-fs-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('normalizes Windows paths and file:/// URIs deterministically to the same projectId', () => {
    const p1 = 'f:\\Projects\\Agent-Blackboard\\';
    const p2 = 'F:/projects/agent-blackboard';
    const p3 = 'file:///F:/Projects/Agent-Blackboard/';
    const p4 = 'file:///f%3A/projects/agent-blackboard';

    expect(normalizeFsPath(p1)).toBe('F:\\Projects\\Agent-Blackboard');
    expect(fileUriToPath(p3)).toBe('F:\\Projects\\Agent-Blackboard');
    expect(fileUriToPath(p4)).toBe('f:\\projects\\agent-blackboard');
    expect(fileUriToPath('https://example.com/repo')).toBeNull();
    expect(fileUriToPath('not a uri')).toBeNull();

    expect(canonicalPathKey(p1)).toBe(canonicalPathKey(p2));
    expect(computeProjectId(p1)).toBe(computeProjectId(p2));
    expect(computeProjectId(p1)).toBe(computeProjectId(p3));
    expect(computeProjectId(p1)).toBe(computeProjectId(p4));

    const winUri = pathToFileUri('C:\\Users\\Alice\\My Repo');
    expect(winUri).toBe('file:///C:/Users/Alice/My%20Repo');
    expect(fileUriToPath(winUri)).toBe('C:\\Users\\Alice\\My Repo');
  });

  it('blocks path traversal and sibling directory prefix spoofing', () => {
    const parent = path.join(tmpDir, '.blackboard');
    const valid = path.join(parent, 'boards', 'task-1.md');
    expect(assertPathInsideDir(valid, parent)).toBe(path.resolve(valid));

    expect(() => assertPathInsideDir(path.join(parent, '..', 'secret.md'), parent)).toThrow(
      PathSecurityError,
    );
    expect(() =>
      assertPathInsideDir(path.join(tmpDir, '.blackboard-evil', 'pwn.md'), parent),
    ).toThrow(PathSecurityError);
    expect(() => assertPathInsideDir(parent, parent)).toThrow(PathSecurityError);
  });

  it('retries transient Windows rename locks (EPERM / EBUSY) and cleans up tmp on hard failure', async () => {
    const target = path.join(tmpDir, 'nested', 'board.md');
    let attempts = 0;

    await atomicWriteFile(target, '# Hello\n', {
      retryDelaysMs: [1, 1, 1],
      renameFn: async (oldPath, newPath) => {
        attempts += 1;
        if (attempts <= 2) {
          const err = new Error('transient lock') as NodeJS.ErrnoException;
          err.code = attempts === 1 ? 'EPERM' : 'EBUSY';
          throw err;
        }
        await fs.rename(oldPath, newPath);
      },
    });

    expect(attempts).toBe(3);
    expect(await fs.readFile(target, 'utf8')).toBe('# Hello\n');

    // Hard failure must unlink the temporary file
    const failTarget = path.join(tmpDir, 'nested', 'fail.md');
    await expect(
      atomicWriteFile(failTarget, '# Fail\n', {
        retryDelaysMs: [1, 1],
        renameFn: async () => {
          const err = new Error('persistent lock') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        },
      }),
    ).rejects.toThrow('persistent lock');

    const files = await fs.readdir(path.join(tmpDir, 'nested'));
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('serializes overlapping tasks on the same key with KeyedAsyncLock', async () => {
    const lock = new KeyedAsyncLock();
    const events: string[] = [];

    await Promise.all([
      lock.run('same', async () => {
        events.push('a-start');
        await new Promise((r) => setTimeout(r, 20));
        events.push('a-end');
      }),
      lock.run('same', async () => {
        events.push('b-start');
        events.push('b-end');
      }),
    ]);

    expect(events).toEqual(['a-start', 'a-end', 'b-start', 'b-end']);
  });

  it('handles corrupt JSON, missing file removal, and invalid path inputs cleanly', async () => {
    const badJson = path.join(tmpDir, 'corrupt.json');
    await fs.writeFile(badJson, '{not valid json', 'utf8');
    await expect(readJsonFile(badJson)).rejects.toThrow(/Corrupt JSON/);

    expect(await removeFileIfExists(path.join(tmpDir, 'does-not-exist.md'))).toBe(false);
    expect(() => normalizeFsPath('')).toThrow(PathSecurityError);
    expect(() => normalizeFsPath('bad\0path')).toThrow(PathSecurityError);
    expect(() => normalizeFsPath('file://')).toThrow(PathSecurityError);
    expect(normalizeFsPath('c:\\')).toBe('C:\\');
    expect(pathToFileUri(tmpDir).startsWith('file:///')).toBe(true);
  });
});

describe('git-exclude helper', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-git-exclude-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('manages .blackboard/ inside .git/info/exclude without altering existing entries', async () => {
    expect(await isGitRepository(tmpDir)).toBe(false);
    expect(await setBlackboardGitExcluded(tmpDir, true)).toEqual({
      gitRepo: false,
      excluded: false,
    });

    const infoDir = path.join(tmpDir, '.git', 'info');
    await fs.mkdir(infoDir, { recursive: true });
    await fs.writeFile(path.join(infoDir, 'exclude'), '*.local\n', 'utf8');

    expect(await isGitRepository(tmpDir)).toBe(true);
    expect(await isBlackboardGitExcluded(tmpDir)).toBe(false);

    const added = await setBlackboardGitExcluded(tmpDir, true);
    expect(added).toEqual({ gitRepo: true, excluded: true });
    expect(await isBlackboardGitExcluded(tmpDir)).toBe(true);

    const excludeContent = await fs.readFile(path.join(infoDir, 'exclude'), 'utf8');
    expect(excludeContent).toContain('*.local');
    expect(excludeContent).toContain('.blackboard/');

    const removed = await setBlackboardGitExcluded(tmpDir, false);
    expect(removed).toEqual({ gitRepo: true, excluded: false });
    const afterRemove = await fs.readFile(path.join(infoDir, 'exclude'), 'utf8');
    expect(afterRemove).toContain('*.local');
    expect(afterRemove).not.toContain('.blackboard/');
  });

  it('supports git worktrees where .git is a gitdir pointer file', async () => {
    const actualGitDir = path.join(tmpDir, 'real-git-dir');
    const worktreeRoot = path.join(tmpDir, 'worktree');
    await fs.mkdir(path.join(actualGitDir, 'info'), { recursive: true });
    await fs.mkdir(worktreeRoot, { recursive: true });
    await fs.writeFile(
      path.join(worktreeRoot, '.git'),
      `gitdir: ${actualGitDir}\n`,
      'utf8',
    );

    expect(await isGitRepository(worktreeRoot)).toBe(true);
    await setBlackboardGitExcluded(worktreeRoot, true);
    expect(await isBlackboardGitExcluded(worktreeRoot)).toBe(true);
  });
});
