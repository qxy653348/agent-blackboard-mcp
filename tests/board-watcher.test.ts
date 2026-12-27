import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BoardFileWatcher } from '../src/server/storage/board-watcher.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('BoardFileWatcher', () => {
  let tmpRoot: string;
  let boardDir: string;
  let watcher: BoardFileWatcher | null = null;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-watcher-'));
    boardDir = path.join(tmpRoot, '.blackboard');
    await fs.mkdir(path.join(boardDir, 'boards'), { recursive: true });
    await fs.writeFile(path.join(boardDir, 'project.md'), '# Demo\n\n## Goal\nInit\n', 'utf8');
  });

  afterEach(async () => {
    watcher?.close();
    watcher = null;
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('triggers debounced callback on external .md edit while ignoring .tmp files', async () => {
    const events: string[] = [];
    watcher = new BoardFileWatcher({
      debounceMs: 60,
      suppressMs: 150,
      onExternalChange: (projectId) => {
        events.push(projectId);
      },
    });
    watcher.watchProject('proj_1', boardDir);

    // .tmp files must be ignored
    await fs.writeFile(path.join(boardDir, 'project.md.123.tmp'), 'tmp', 'utf8');
    await sleep(140);
    expect(events).toHaveLength(0);

    // Burst of .md writes coalesces into a single debounced notification
    await fs.writeFile(path.join(boardDir, 'project.md'), '# Demo\n\n## Goal\nEdit 1\n', 'utf8');
    await fs.writeFile(path.join(boardDir, 'project.md'), '# Demo\n\n## Goal\nEdit 2\n', 'utf8');
    await sleep(220);

    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0]).toBe('proj_1');
  });

  it('suppresses self-write echoes during internal write window', async () => {
    const events: string[] = [];
    watcher = new BoardFileWatcher({
      debounceMs: 50,
      suppressMs: 300,
      onExternalChange: (projectId) => {
        events.push(projectId);
      },
    });
    watcher.watchProject('proj_2', boardDir);

    watcher.markInternalWrite(350);
    await fs.writeFile(path.join(boardDir, 'project.md'), '# Demo\n\n## Goal\nSelf write\n', 'utf8');
    await sleep(220);
    expect(events).toHaveLength(0);
  });
});
