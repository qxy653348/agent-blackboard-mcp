export interface DesktopBridgeConfig {
  apiBase: string;
  token: string;
  mode: 'desktop';
  embed?: boolean;
  transparent?: boolean;
  theme?: 'light' | 'dark';
  embedUrl?: string;
}

export interface DesktopWindowState {
  alwaysOnTop: boolean;
  opacity: number;
  collapsed: boolean;
  theme: 'light' | 'dark';
  hotkey: string;
  hotkeyEnabled: boolean;
  hotkeyRegistered: boolean;
}

export type NativeOverlayCommand =
  | { type: 'ready' }
  | { type: 'start-drag' }
  | { type: 'start-resize'; edge: 'se' | 'e' | 's' | 'w' | 'n' | 'nw' | 'ne' | 'sw' }
  | { type: 'set-topmost'; value: boolean }
  | { type: 'set-opacity'; value: number }
  | { type: 'set-collapsed'; value: boolean }
  | { type: 'set-theme'; value: 'light' | 'dark' }
  | { type: 'set-hotkey-enabled'; value: boolean }
  | { type: 'set-hotkey'; value: string }
  | { type: 'focus-window'; expand?: boolean; anchorX?: number; anchorY?: number }
  | { type: 'toggle-window'; anchorX?: number; anchorY?: number; companion?: boolean }
  | { type: 'hide-window' }
  | { type: 'reset-position' }
  | { type: 'close-window' }
  | { type: 'quit-overlay' };

export type EmbedHostOutboundEvent =
  | { type: 'blackboard:ready'; version: string }
  | {
      type: 'blackboard:badge';
      projectId: string;
      projectName: string;
      activeSubBoardSlug: string | null;
      activeSubBoardTitle: string | null;
      openTodoCount: number;
      doneTodoCount: number;
      pendingProposalCount: number;
    }
  | {
      type: 'blackboard:dispatch-todo';
      projectName: string;
      boardTitle: string;
      todoId: string;
      todoText: string;
      prompt: string;
    }
  | { type: 'blackboard:close' };

export type NativeOverlayEvent =
  | {
      type: 'host-state';
      alwaysOnTop?: boolean;
      opacity?: number;
      collapsed?: boolean;
      theme?: 'light' | 'dark';
      hotkey?: string;
      hotkeyEnabled?: boolean;
      hotkeyRegistered?: boolean;
    }
  | {
      type: 'system-theme';
      theme: 'light' | 'dark';
    };

interface ChromeWebViewApi {
  postMessage: (message: unknown) => void;
  addEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
  removeEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void;
}

declare global {
  interface Window {
    __BLACKBOARD_BRIDGE__?: DesktopBridgeConfig;
    chrome?: {
      webview?: ChromeWebViewApi;
    };
  }
}

export function getDesktopBridgeConfig(): DesktopBridgeConfig | null {
  if (typeof window === 'undefined') return null;
  const cfg = window.__BLACKBOARD_BRIDGE__;
  if (cfg && cfg.mode === 'desktop' && typeof cfg.token === 'string' && cfg.token.length > 0) {
    return cfg;
  }
  return null;
}

export function hasNativeWebViewHost(): boolean {
  return typeof window !== 'undefined' && Boolean(window.chrome?.webview?.postMessage);
}

export function postNativeMessage(cmd: NativeOverlayCommand): boolean {
  const webview = typeof window !== 'undefined' ? window.chrome?.webview : undefined;
  if (!webview?.postMessage) return false;
  webview.postMessage(cmd);
  return true;
}

export function subscribeNativeMessages(
  handler: (event: NativeOverlayEvent) => void,
): () => void {
  const webview = typeof window !== 'undefined' ? window.chrome?.webview : undefined;
  if (!webview?.addEventListener) return () => {};

  const listener = (ev: { data: unknown }) => {
    const raw = ev.data;
    const parsed =
      typeof raw === 'string'
        ? (() => {
            try {
              return JSON.parse(raw) as unknown;
            } catch {
              return null;
            }
          })()
        : raw;

    if (parsed && typeof parsed === 'object' && 'type' in parsed) {
      handler(parsed as NativeOverlayEvent);
    }
  };

  webview.addEventListener('message', listener);
  return () => webview.removeEventListener('message', listener);
}

/**
 * Emits a structured event to an embedding third-party desktop pet host
 * (Electron/Tauri iframe parent or WebView2 host) when running with `?embed=1`.
 */
export function postEmbedHostEvent(event: EmbedHostOutboundEvent): boolean {
  if (typeof window === 'undefined') return false;
  const payload = { source: 'agent-blackboard', ...event };
  let sent = false;

  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, '*');
      sent = true;
    }
  } catch {
    // ignore cross-origin postMessage restrictions
  }

  try {
    if (window.chrome?.webview?.postMessage) {
      window.chrome.webview.postMessage(payload);
      sent = true;
    }
  } catch {
    // ignore
  }

  return sent;
}
