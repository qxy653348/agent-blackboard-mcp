import { Copy, Dices, FileText, Lock, Paperclip, Undo2, Zap } from 'lucide-react';
import type { BoardMode, SnapshotRecord, WriteMode } from '../../shared/types.js';

export interface FooterBarProps {
  boardMode?: BoardMode;
  canUpdateModelContext: boolean;
  contextAttached: boolean;
  writeMode: WriteMode;
  undoSnapshot: SnapshotRecord | null;
  hasQuizCandidates?: boolean;
  onToggleAttachContext: () => void;
  onRandomQuiz?: () => void;
  onOpenSourceFile: () => void;
  onToggleWriteMode: () => void;
  onUndoDirectWrite: () => void;
}

export function FooterBar({
  boardMode = 'task',
  canUpdateModelContext,
  contextAttached,
  writeMode,
  undoSnapshot,
  hasQuizCandidates = false,
  onToggleAttachContext,
  onRandomQuiz,
  onOpenSourceFile,
  onToggleWriteMode,
  onUndoDirectWrite,
}: FooterBarProps) {
  const isLearning = boardMode === 'learning';

  return (
    <footer className="bb-footer">
      <div className="bb-footer-group">
        <button
          type="button"
          className={`bb-btn ${contextAttached ? 'bb-btn-primary' : ''}`}
          title={
            canUpdateModelContext
              ? isLearning
                ? '将当前学习主线、费曼理解、未解疑问与掌握度挂给 AI，让 AI 因材施教 (Ctrl/Cmd+Shift+A)'
                : '将当前黑板挂载为下一条消息的上下文胶囊 (Ctrl/Cmd+Shift+A)'
              : isLearning
                ? '复制当前学情画像 Markdown'
                : '复制当前黑板的精简上下文 Markdown'
          }
          onClick={onToggleAttachContext}
        >
          {canUpdateModelContext ? <Paperclip size={13} /> : <Copy size={13} />}
          <span>
            {canUpdateModelContext
              ? contextAttached
                ? isLearning
                  ? '已带学情 ✓'
                  : '已附带 ✓'
                : isLearning
                  ? '带学情给 AI'
                  : '附带给 AI'
              : isLearning
                ? '复制学情'
                : '复制上下文'}
          </span>
        </button>

        {isLearning && onRandomQuiz && (
          <button
            type="button"
            className="bb-btn"
            disabled={!hasQuizCandidates}
            title="优先从 ◐ 模糊项或未学概念中随机抽 1 题让 AI 考你"
            onClick={onRandomQuiz}
          >
            <Dices size={13} />
            <span>抽查 1 题</span>
          </button>
        )}

        <button
          type="button"
          className="bb-btn"
          title="在侧边栏打开 .md 源文件（不支持时复制文件路径）"
          onClick={onOpenSourceFile}
        >
          <FileText size={13} />
          <span>源文件</span>
        </button>
      </div>

      <div className="bb-footer-group">
        {undoSnapshot && (
          <button
            type="button"
            className="bb-btn bb-btn-warn"
            title={`撤销最近一次 AI 直写：${undoSnapshot.summary}`}
            onClick={onUndoDirectWrite}
          >
            <Undo2 size={13} />
            <span>撤销</span>
          </button>
        )}

        <button
          type="button"
          className={`bb-btn ${writeMode === 'direct' ? 'bb-btn-warn' : ''}`}
          title={
            writeMode === 'proposal'
              ? '当前为提案审批模式：AI 更新需你确认后才写入 .md（点击切换为允许直写）'
              : '当前允许 AI 直写（保留一键撤销，点击切回提案审批）'
          }
          onClick={onToggleWriteMode}
        >
          {writeMode === 'proposal' ? <Lock size={12} /> : <Zap size={12} />}
          <span>{writeMode === 'proposal' ? '提案审批' : '允许直写'}</span>
        </button>
      </div>
    </footer>
  );
}
