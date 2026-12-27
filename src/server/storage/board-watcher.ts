import fs, { type FSWatcher } from 'node:fs';
import path from 'node:path';
import { SUB_BOARDS_DIR_NAME } from '../../shared/constants.js';

export interface BoardFileWatcherOptions {
  debounceMs?: number;
  suppressMs?: number;
  onExternalChange: (projectId: string) => void | Promise<void>;
}

/**
 * Lightweight zero-dependency fs.watch coordinator for a single active project's
 * blackboard Markdown directory (`.blackboard/` and `.blackboard/boards/`).
 * Coalesces bursts, ignores `.tmp` atomic-write artifacts, and suppresses echoes
 * from internal server writes.
 */
export class BoardFileWatcher {
  private readonly debounceMs: number;
  private readonly suppressMs: number;
  private readonly onExternalChange: (projectId: string) => void | Promise<void>;

  private watchers: FSWatcher[] = [];
  private watchedProjectId: string | null = null;
  private watchedBaseDir: string | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private suppressUntilMs = 0;
  private closed = false;

  constructor(options: BoardFileWatcherOptions) {
    this.debounceMs = options.debounceMs ?? 250;
    this.suppressMs = options.suppressMs ?? 500;
    this.onExternalChange = options.onExternalChange;
  }

  markInternalWrite(durationMs?: number): void {
    const until = Date.now() + (durationMs ?? this.suppressMs);
    if (until > this.suppressUntilMs) {
      this.suppressUntilMs = until;
    }
  }

  getWatchedProjectId(): string | null {
    return this.watchedProjectId;
  }

  watchProject(projectId: string, baseDir: string): void {
    if (this.closed) return;
    const resolvedBase = path.resolve(baseDir);
    if (
      this.watchedProjectId === projectId &&
      this.watchedBaseDir === resolvedBase &&
      this.watchers.length > 0
    ) {
      return;
    }

    this.stopWatchers();
    this.watchedProjectId = projectId;
    this.watchedBaseDir = resolvedBase;

    this.attachWatcher(resolvedBase, true);
    const boardsDir = path.join(resolvedBase, SUB_BOARDS_DIR_NAME);
    if (fs.existsSync(boardsDir)) {
      this.attachWatcher(boardsDir, false);
    }
  }

  private attachWatcher(dirPath: string, isBaseDir: boolean): void {
    if (!fs.existsSync(dirPath)) return;
    try {
      const watcher = fs.watch(dirPath, { persistent: false }, (_eventType, filename) => {
        if (this.closed) return;
        const name = typeof filename === 'string' ? filename : '';
        if (name.endsWith('.tmp')) return;

        // If `boards/` was newly created inside `.blackboard/`, attach a watcher to it too
        if (isBaseDir && name === SUB_BOARDS_DIR_NAME) {
          const boardsDir = path.join(dirPath, SUB_BOARDS_DIR_NAME);
          if (fs.existsSync(boardsDir) && this.watchers.length < 2) {
            this.attachWatcher(boardsDir, false);
          }
        }

        if (name && !name.toLowerCase().endsWith('.md') && name !== SUB_BOARDS_DIR_NAME) {
          return;
        }

        if (Date.now() < this.suppressUntilMs) {
          return;
        }

        this.scheduleTrigger();
      });

      watcher.on('error', () => {
        // Non-fatal if watched folder is deleted or renamed externally
      });
      this.watchers.push(watcher);
    } catch {
      // Ignore permission or missing-dir watch errors gracefully
    }
  }

  private scheduleTrigger(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    const targetProjectId = this.watchedProjectId;
    if (!targetProjectId) return;

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.closed || Date.now() < this.suppressUntilMs) return;
      if (this.watchedProjectId !== targetProjectId) return;
      void Promise.resolve(this.onExternalChange(targetProjectId)).catch(() => {});
    }, this.debounceMs);
    this.debounceTimer.unref?.();
  }

  private stopWatchers(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    for (const watcher of this.watchers) {
      try {
        watcher.close();
      } catch {
        // ignore
      }
    }
    this.watchers = [];
  }

  close(): void {
    this.closed = true;
    this.stopWatchers();
    this.watchedProjectId = null;
    this.watchedBaseDir = null;
  }
}
