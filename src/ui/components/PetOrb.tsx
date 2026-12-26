import { useRef } from 'react';
import { Sparkles } from 'lucide-react';

export interface PetOrbProps {
  openTodoCount: number;
  pendingProposalCount: number;
  projectName: string;
  hotkeyHint?: string;
  onStartDrag: () => void;
  onExpand: () => void;
}

/**
 * Compact 44x44 floating icon embedded cleanly in the corner of the conversation view.
 * Drag (>4px move) repositions freely anywhere; single click opens the full blackboard.
 */
export function PetOrb({
  openTodoCount,
  pendingProposalCount,
  projectName,
  hotkeyHint,
  onStartDrag,
  onExpand,
}: PetOrbProps) {
  const dragOriginRef = useRef<{ x: number; y: number; dragged: boolean } | null>(null);

  return (
    <div
      className={`bb-pet-orb ${pendingProposalCount > 0 ? 'has-proposal' : ''}`}
      role="button"
      tabIndex={0}
      aria-label="打开小黑板"
      title={`Agent Blackboard (${projectName})\n待办 ${openTodoCount}${
        pendingProposalCount > 0 ? ` · ${pendingProposalCount} 条 AI 提案待审` : ''
      }\n点击展开 · 按住可拖到任意位置${hotkeyHint ? ` · 快捷键 ${hotkeyHint}` : ''}`}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        dragOriginRef.current = { x: e.clientX, y: e.clientY, dragged: false };
      }}
      onMouseMove={(e) => {
        const origin = dragOriginRef.current;
        if (!origin || origin.dragged) return;
        const dx = Math.abs(e.clientX - origin.x);
        const dy = Math.abs(e.clientY - origin.y);
        if (dx > 4 || dy > 4) {
          origin.dragged = true;
          onStartDrag();
        }
      }}
      onMouseUp={() => {
        const origin = dragOriginRef.current;
        dragOriginRef.current = null;
        if (origin && !origin.dragged) {
          onExpand();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onExpand();
        }
      }}
    >
      <svg
        width="26"
        height="26"
        viewBox="0 0 128 128"
        fill="none"
        aria-hidden="true"
        style={{ pointerEvents: 'none' }}
      >
        <rect x="14" y="18" width="100" height="84" rx="12" fill="#18222F" stroke="#94A3B8" strokeWidth="6" />
        <rect x="21" y="25" width="86" height="70" rx="7" fill="#0F172A" />
        <rect x="26" y="102" width="76" height="8" rx="4" fill="#94A3B8" />
        <rect x="31" y="35" width="44" height="8" rx="4" fill="#F59E0B" />
        <rect x="31" y="52" width="14" height="14" rx="3" fill="#10B981" />
        <rect x="51" y="56" width="45" height="6" rx="3" fill="#CBD5E1" />
        <rect x="31" y="73" width="14" height="14" rx="3" stroke="#38BDF8" strokeWidth="3.5" />
        <rect x="51" y="77" width="36" height="6" rx="3" fill="#F8FAFC" />
      </svg>

      {pendingProposalCount > 0 ? (
        <span className="bb-pet-badge bb-pet-badge-warn">
          <Sparkles size={8} />
          {pendingProposalCount}
        </span>
      ) : openTodoCount > 0 ? (
        <span className="bb-pet-badge">{openTodoCount > 99 ? '99+' : openTodoCount}</span>
      ) : null}
    </div>
  );
}
