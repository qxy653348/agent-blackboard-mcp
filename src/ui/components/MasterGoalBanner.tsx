import { ChevronDown, ChevronRight, Target } from 'lucide-react';

export interface MasterGoalBannerProps {
  masterGoal: string;
  expanded: boolean;
  onToggle: () => void;
  onJumpToMaster?: () => void;
}

export function MasterGoalBanner({
  masterGoal,
  expanded,
  onToggle,
  onJumpToMaster,
}: MasterGoalBannerProps) {
  const cleanGoal = masterGoal.trim();
  if (!cleanGoal) return null;

  return (
    <div className="bb-master-banner">
      <Target size={14} style={{ flexShrink: 0, marginTop: 2, color: 'var(--bb-info-text)' }} />
      <div
        className={`bb-master-banner-text ${expanded ? '' : 'clamped'}`}
        title={cleanGoal}
        onClick={onToggle}
        style={{ cursor: 'pointer' }}
      >
        <strong style={{ color: 'var(--bb-text)', fontWeight: 600 }}>项目目标：</strong>
        {cleanGoal}
      </div>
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
