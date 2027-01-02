import { BookOpen, ChevronDown, ChevronRight, Target } from 'lucide-react';

export interface MasterGoalBannerProps {
  masterGoal: string;
  isLearning?: boolean;
  fuzzyCount?: number;
  expanded: boolean;
  onToggle: () => void;
  onJumpToMaster?: () => void;
}

export function MasterGoalBanner({
  masterGoal,
  isLearning = false,
  fuzzyCount = 0,
  expanded,
  onToggle,
  onJumpToMaster,
}: MasterGoalBannerProps) {
  const cleanGoal = masterGoal.trim();
  if (!cleanGoal) return null;

  return (
    <div className="bb-master-banner">
      {isLearning ? (
        <BookOpen size={14} style={{ flexShrink: 0, marginTop: 2, color: 'var(--bb-info-text)' }} />
      ) : (
        <Target size={14} style={{ flexShrink: 0, marginTop: 2, color: 'var(--bb-info-text)' }} />
      )}
      <div
        className={`bb-master-banner-text ${expanded ? '' : 'clamped'}`}
        title={cleanGoal}
        onClick={onToggle}
        style={{ cursor: 'pointer' }}
      >
        <strong style={{ color: 'var(--bb-text)', fontWeight: 600 }}>
          {isLearning ? '学习主线：' : '项目目标：'}
        </strong>
        {cleanGoal}
      </div>
      {isLearning && fuzzyCount > 0 && (
        <span className="bb-badge bb-badge-warning" title={`全局共有 ${fuzzyCount} 项模糊概念待强化`}>
          ◐ {fuzzyCount}
        </span>
      )}
      {onJumpToMaster && (
        <button
          type="button"
          className="bb-btn bb-btn-ghost"
          style={{ padding: '1px 5px', fontSize: 11 }}
          onClick={onJumpToMaster}
        >
          主黑板
        </button>
      )}
      <button
        type="button"
        className="bb-icon-btn bb-icon-btn-sm"
        title={expanded ? '收起项目主目标' : '展开项目主目标'}
        aria-label={expanded ? '收起' : '展开'}
        onClick={onToggle}
      >
        {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
    </div>
  );
}
