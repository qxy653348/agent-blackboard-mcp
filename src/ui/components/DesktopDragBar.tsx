import { Eye, GripHorizontal, Moon, Pin, Sun, X } from 'lucide-react';
import type { DesktopWindowState } from '../utils/desktop-host.js';

export interface DesktopDragBarProps {
  projectName: string;
  pendingCount: number;
  windowState: DesktopWindowState;
  onStartDrag: () => void;
  onToggleTopmost: () => void;
  onCycleOpacity: () => void;
  onToggleTheme: () => void;
  onCollapseToPet: () => void;
}

export function DesktopDragBar({
  projectName,
  pendingCount,
  windowState,
  onStartDrag,
  onToggleTopmost,
  onCycleOpacity,
  onToggleTheme,
  onCollapseToPet,
}: DesktopDragBarProps) {
  const opacityPct = Math.round(windowState.opacity * 100);

  return (
    <div
      className="bb-dragbar"
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        if (e.button === 0) onStartDrag();
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        onCollapseToPet();
      }}
      title={`按住拖动到任意位置 · 双击或点 × 变回悬浮图标${
        windowState.hotkeyEnabled && windowState.hotkeyRegistered
          ? ` · 全局快捷键 ${windowState.hotkey}`
          : ''
      }`}
    >
      <div className="bb-dragbar-left">
        <GripHorizontal size={13} style={{ flexShrink: 0, opacity: 0.65 }} />
        <span className="bb-dragbar-title">Blackboard</span>
        <span className="bb-dragbar-sub bb-truncate">{projectName}</span>
        {pendingCount > 0 && (
          <span className="bb-dot-warn" title={`${pendingCount} 条待审批 AI 提案`} />
        )}
      </div>

      <div className="bb-dragbar-actions">
        <button
          type="button"
          className={`bb-icon-btn bb-icon-btn-sm ${windowState.alwaysOnTop ? 'active' : ''}`}
          title={
            windowState.alwaysOnTop
              ? '当前跨软件全局置顶（点击切回仅在 Antigravity 中显示）'
              : '当前跟随 Antigravity 显示（点击切换为跨软件全局置顶）'
          }
          aria-label="切换全局置顶"
          onClick={onToggleTopmost}
        >
          <Pin size={12} />
        </button>

        <button
          type="button"
          className="bb-icon-btn bb-icon-btn-sm"
          title={`透明度 ${opacityPct}%（点击循环切换 100% / 92% / 82% / 72%）`}
          aria-label="切换透明度"
          onClick={onCycleOpacity}
        >
          <Eye size={12} />
        </button>

        <button
          type="button"
          className="bb-icon-btn bb-icon-btn-sm"
          title={windowState.theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          aria-label="切换主题"
          onClick={onToggleTheme}
        >
          {windowState.theme === 'dark' ? <Sun size={12} /> : <Moon size={12} />}
        </button>

        <button
          type="button"
          className="bb-icon-btn bb-icon-btn-sm"
          title="收起变回悬浮图标"
          aria-label="收起为图标"
          onClick={onCollapseToPet}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
