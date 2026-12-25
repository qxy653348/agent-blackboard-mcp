import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, isDirectory, readTextFileIfExists } from './atomic-fs.js';

const COMMENT_HEADER = '# Agent Blackboard local ignore';
const EXCLUDE_ENTRY = '.blackboard/';

/**
 * Resolves the actual .git directory for a repository root,
 * supporting both standard .git directories and git worktrees (.git file pointing to gitdir).
 */
export async function resolveGitDir(projectRoot: string): Promise<string | null> {
  const dotGitPath = path.join(projectRoot, '.git');
  if (await isDirectory(dotGitPath)) {
    return dotGitPath;
  }

  const raw = await readTextFileIfExists(dotGitPath);
  if (raw === null) return null;

  const match = /^gitdir:\s*(.+)$/im.exec(raw);
  if (!match?.[1]) return null;

  const target = match[1].trim();
  const resolved = path.isAbsolute(target) ? target : path.resolve(projectRoot, target);
  if (await isDirectory(resolved)) {
    return resolved;
  }
  return null;
}

export async function isGitRepository(projectRoot: string): Promise<boolean> {
  return (await resolveGitDir(projectRoot)) !== null;
}

export async function isBlackboardGitExcluded(projectRoot: string): Promise<boolean> {
  const gitDir = await resolveGitDir(projectRoot);
  if (!gitDir) return false;

  const excludePath = path.join(gitDir, 'info', 'exclude');
  const raw = await readTextFileIfExists(excludePath);
  if (raw === null) return false;

  return raw
    .split(/\r?\n/)
    .some((line) => {
      const trimmed = line.trim();
      return trimmed === '.blackboard/' || trimmed === '.blackboard' || trimmed === '/.blackboard/';
    });
}

/**
 * Adds or removes `.blackboard/` inside `.git/info/exclude` so the user can ignore
 * local blackboard files without modifying the team's `.gitignore`.
 */
export async function setBlackboardGitExcluded(
  projectRoot: string,
  excluded: boolean,
): Promise<{ gitRepo: boolean; excluded: boolean }> {
  const gitDir = await resolveGitDir(projectRoot);
  if (!gitDir) {
    return { gitRepo: false, excluded: false };
  }

  const infoDir = path.join(gitDir, 'info');
  await fs.mkdir(infoDir, { recursive: true });
  const excludePath = path.join(infoDir, 'exclude');

  const raw = (await readTextFileIfExists(excludePath)) ?? '';
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.length > 0 ? raw.replace(/\r\n/g, '\n').split('\n') : [];

  // Remove trailing empty element produced by final newline for clean manipulation
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const hasEntry = lines.some((l) => {
    const t = l.trim();
    return t === '.blackboard/' || t === '.blackboard' || t === '/.blackboard/';
  });

  if (excluded) {
    if (!hasEntry) {
      if (lines.length > 0 && lines[lines.length - 1]?.trim() !== '') {
        lines.push('');
      }
      lines.push(COMMENT_HEADER, EXCLUDE_ENTRY);
      await atomicWriteFile(excludePath, `${lines.join(eol)}${eol}`);
    }
    return { gitRepo: true, excluded: true };
  }

  if (hasEntry) {
    const filtered: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const current = lines[i]!;
      const trimmed = current.trim();
      if (trimmed === '.blackboard/' || trimmed === '.blackboard' || trimmed === '/.blackboard/') {
        if (filtered.length > 0 && filtered[filtered.length - 1]?.trim() === COMMENT_HEADER) {
          filtered.pop();
        }
        continue;
      }
      filtered.push(current);
    }
    while (filtered.length > 0 && filtered[filtered.length - 1]?.trim() === '') {
      filtered.pop();
    }
    const nextContent = filtered.length > 0 ? `${filtered.join(eol)}${eol}` : '';
    await atomicWriteFile(excludePath, nextContent);
  }

  return { gitRepo: true, excluded: false };
}
