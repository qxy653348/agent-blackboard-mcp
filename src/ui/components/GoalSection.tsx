import { useCallback, useEffect, useRef } from 'react';
import type { SaveStatus } from '../hooks/useDebouncedSave.js';

export interface GoalSectionProps {
  goal: string;
  saveStatus: SaveStatus;
  onChange: (nextGoal: string) => void;
  placeholder?: string;
}

const STATUS_LABELS: Record<SaveStatus, string> = {
  idle: '',
  saving: '保存中...',
  saved: '已保存',
  conflict: '存在外部冲突',
  error: '保存失败',
};

export function GoalSection({
  goal,
  saveStatus,
  onChange,
  placeholder = '写下核心目标（支持多行，无字数限制）...',
}: GoalSectionProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const syncHeight = useCallback(() => {
    const el = textareaRef.current;
    // Skip measurement while collapsed or before layout settles
    if (!el || el.clientWidth < 80) return;
    el.style.height = '0px';
    const nextHeight = Math.max(32, el.scrollHeight + 2);
    el.style.height = `${nextHeight}px`;
  }, []);

  useEffect(() => {
    syncHeight();
    const rafId = requestAnimationFrame(syncHeight);
    return () => cancelAnimationFrame(rafId);
  }, [goal, syncHeight]);

  // Recompute height whenever the floating window expands or gets resized wider/narrower
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth;
      if (Math.abs(width - lastWidth) >= 1) {
        lastWidth = width;
        syncHeight();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [syncHeight]);

  const statusText = STATUS_LABELS[saveStatus];

  return (
    <section className="bb-section">
      <div className="bb-section-header">
        <span className="bb-section-label">Goal</span>
        {statusText && (
          <span
            className="bb-status-pill"
            style={
              saveStatus === 'error' || saveStatus === 'conflict'
                ? { color: 'var(--bb-danger-text)' }
                : undefined
            }
          >
            {statusText}
          </span>
        )}
      </div>

      <textarea
        ref={textareaRef}
        className="bb-goal-input"
        rows={1}
        value={goal}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </section>
  );
}
