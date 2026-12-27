import { useCallback, useEffect, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod/v4';
import type { BlackboardStatePayload } from '../../shared/types.js';
import {
  copyTextToClipboard,
  createStandaloneDemoState,
  pathToFileUriClient,
} from '../utils/client-helpers.js';
import {
  type DesktopWindowState,
  getDesktopBridgeConfig,
  hasNativeWebViewHost,
  postEmbedHostEvent,
  postNativeMessage,
  subscribeNativeMessages,
} from '../utils/desktop-host.js';

declare const __APP_VERSION__: string | undefined;
const UI_APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.4.0';

const ToggleAuxPaneResultSchema = z
  .object({
    isError: z.boolean().optional(),
  })
  .passthrough();

export interface HostCapabilityFlags {
  canUpdateModelContext: boolean;
  canSendMessage: boolean;
  canCallServerTools: boolean;
}

export interface UseMcpAppResult {
  connected: boolean;
  desktopMode: boolean;
  embedMode: boolean;
  transparentEmbed: boolean;
  embedUrl: string | null;
  nativeOverlayHost: boolean;
  standalonePreview: boolean;
  loading: boolean;
  error: string | null;
  state: BlackboardStatePayload | null;
  setState: React.Dispatch<React.SetStateAction<BlackboardStatePayload | null>>;
  desktopWindow: DesktopWindowState;
  setDesktopTopmost: (value: boolean) => void;
  setDesktopOpacity: (value: number) => void;
  setDesktopCollapsed: (value: boolean) => void;
  setDesktopTheme: (theme: 'light' | 'dark') => void;
  setDesktopHotkeyEnabled: (value: boolean) => void;
  setDesktopHotkey: (hotkey: string) => void;
  setDesktopHotkeyRecording: (recording: boolean) => void;
  startDesktopDrag: () => void;
  startDesktopResize: (edge: 'se' | 'e' | 's' | 'w' | 'n' | 'nw' | 'ne' | 'sw') => void;
  resetDesktopPosition: () => void;
  quitDesktopOverlay: () => void;
  capabilities: HostCapabilityFlags;
  contextAttached: boolean;
  callAppTool: <T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown>,
  ) => Promise<T | null>;
  refreshState: (opts?: {
    projectId?: string;
    subBoardSlug?: string;
  }) => Promise<BlackboardStatePayload | null>;
  toggleAttachContext: (
    text: string,
    label: string,
    description: string,
  ) => Promise<{ mode: 'attached' | 'detached' | 'copied' | 'failed' }>;
  dispatchMessage: (
    text: string,
    embedMeta?: { projectName: string; boardTitle: string; todoId: string; todoText: string },
  ) => Promise<{ mode: 'sent' | 'copied' | 'failed' }>;
  openSourceFile: (filePath: string) => Promise<{ mode: 'opened' | 'copied' | 'failed' }>;
}

function extractStatePayload(raw: unknown): BlackboardStatePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if ('activeProject' in obj && 'masterBoard' in obj) {
    return obj as unknown as BlackboardStatePayload;
  }
  if ('state' in obj && obj.state && typeof obj.state === 'object') {
    const inner = obj.state as Record<string, unknown>;
    if ('activeProject' in inner && 'masterBoard' in inner) {
      return inner as unknown as BlackboardStatePayload;
    }
  }
  return null;
}

function detectInitialTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

/**
 * Dual-transport hook powering both:
 * 1. Native Windows WebView2 Desktop-Pet Floating Overlay (HTTP + SSE loopback bridge)
 * 2. Standard SEP-1865 MCP Apps iframe hosts (postMessage JSON-RPC)
 */
export function useMcpApp(): UseMcpAppResult {
  const bridgeConfig = getDesktopBridgeConfig();
  const isDesktopMode = bridgeConfig !== null;
  const embedMode = Boolean(bridgeConfig?.embed);
  const transparentEmbed = Boolean(bridgeConfig?.transparent);
  const embedUrl = bridgeConfig?.embedUrl ?? null;
  const nativeOverlayHost = hasNativeWebViewHost() && !embedMode;

  const appRef = useRef<McpApp | null>(null);
  const receivedInitialResultRef = useRef(false);

  const [connected, setConnected] = useState(false);
  const [standalonePreview, setStandalonePreview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<BlackboardStatePayload | null>(null);
  const [contextAttached, setContextAttached] = useState(false);
  const [capabilities, setCapabilities] = useState<HostCapabilityFlags>({
    canUpdateModelContext: false,
    canSendMessage: embedMode && typeof window !== 'undefined' && (window.parent !== window || hasNativeWebViewHost()),
    canCallServerTools: isDesktopMode,
  });

  const [desktopWindow, setDesktopWindow] = useState<DesktopWindowState>(() => ({
    alwaysOnTop: false,
    opacity: 0.96,
    collapsed: false,
    theme: bridgeConfig?.theme ?? detectInitialTheme(),
    hotkey: 'Ctrl+Alt+Shift+B',
    hotkeyEnabled: true,
    hotkeyRegistered: false,
  }));

  const applyTheme = useCallback((theme: 'light' | 'dark') => {
    applyDocumentTheme(theme);
    setDesktopWindow((prev) => (prev.theme === theme ? prev : { ...prev, theme }));
  }, []);

  const applyHostThemeContext = useCallback(
    (ctx: ReturnType<McpApp['getHostContext']>) => {
      if (!ctx) return;
      if (ctx.theme) {
        applyTheme(ctx.theme);
      }
      if (ctx.styles?.variables) {
        applyHostStyleVariables(ctx.styles.variables);
      }
      if (ctx.styles?.css?.fonts) {
        applyHostFonts(ctx.styles.css.fonts);
      }
    },
    [applyTheme],
  );

  // Desktop window control actions
  const setDesktopTopmost = useCallback((value: boolean) => {
    setDesktopWindow((prev) => ({ ...prev, alwaysOnTop: value }));
    postNativeMessage({ type: 'set-topmost', value });
  }, []);

  const setDesktopOpacity = useCallback((value: number) => {
    setDesktopWindow((prev) => ({ ...prev, opacity: value }));
    postNativeMessage({ type: 'set-opacity', value });
  }, []);

  const setDesktopCollapsed = useCallback((value: boolean) => {
    setDesktopWindow((prev) => ({ ...prev, collapsed: value }));
    postNativeMessage({ type: 'set-collapsed', value });
  }, []);

  const setDesktopTheme = useCallback(
    (theme: 'light' | 'dark') => {
      applyTheme(theme);
      postNativeMessage({ type: 'set-theme', value: theme });
    },
    [applyTheme],
  );

  const setDesktopHotkeyEnabled = useCallback((value: boolean) => {
    setDesktopWindow((prev) => ({ ...prev, hotkeyEnabled: value }));
    postNativeMessage({ type: 'set-hotkey-enabled', value });
  }, []);

  const setDesktopHotkey = useCallback((hotkey: string) => {
    const clean = hotkey.trim();
    setDesktopWindow((prev) => ({
      ...prev,
      hotkey: clean || prev.hotkey,
      hotkeyEnabled: clean.length > 0,
    }));
    postNativeMessage({ type: 'set-hotkey', value: clean });
  }, []);

  const setDesktopHotkeyRecording = useCallback((recording: boolean) => {
    postNativeMessage({ type: 'set-hotkey-recording', value: recording });
  }, []);

  const startDesktopDrag = useCallback(() => {
    postNativeMessage({ type: 'start-drag' });
  }, []);

  const startDesktopResize = useCallback(
    (edge: 'se' | 'e' | 's' | 'w' | 'n' | 'nw' | 'ne' | 'sw') => {
      postNativeMessage({ type: 'start-resize', edge });
    },
    [],
  );

  const resetDesktopPosition = useCallback(() => {
    postNativeMessage({ type: 'reset-position' });
  }, []);

  const quitDesktopOverlay = useCallback(() => {
    postNativeMessage({ type: 'quit-overlay' });
  }, []);

  const callAppTool = useCallback(
    async <T = Record<string, unknown>>(
      name: string,
      args: Record<string, unknown>,
    ): Promise<T | null> => {
      if (bridgeConfig) {
        const res = await fetch(
          `${bridgeConfig.apiBase}/api/tool/${encodeURIComponent(name)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Blackboard-Token': bridgeConfig.token,
            },
            body: JSON.stringify(args ?? {}),
          },
        );
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          structuredContent?: T;
        };
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || `Tool "${name}" failed (HTTP ${res.status})`);
        }
        const structured = (data.structuredContent ?? null) as T | null;
        const nextState = extractStatePayload(structured);
        if (nextState) {
          setState(nextState);
        }
        return structured;
      }

      const app = appRef.current;
      if (!app || !connected) return null;

      const result = await app.callServerTool({
        name,
        arguments: args,
      });

      if (result.isError) {
        const text = result.content
          ?.map((block) => (block.type === 'text' ? block.text : ''))
          .filter(Boolean)
          .join('\n');
        throw new Error(text || `Tool "${name}" failed`);
      }

      const structured = (result.structuredContent ?? null) as T | null;
      const nextState = extractStatePayload(structured);
      if (nextState) {
        setState(nextState);
      }
      return structured;
    },
    [bridgeConfig, connected],
  );

  const refreshState = useCallback(
    async (opts?: { projectId?: string; subBoardSlug?: string }) => {
      const res = await callAppTool<BlackboardStatePayload>('app_get_state', {
        projectId: opts?.projectId,
        subBoardSlug: opts?.subBoardSlug,
        includeArchived: true,
      });
      return extractStatePayload(res);
    },
    [callAppTool],
  );

  // Desktop HTTP + SSE + Native WebView2 / Embed Host Lifecycle
  useEffect(() => {
    if (!bridgeConfig) return;
    let cancelled = false;

    const initialTheme = bridgeConfig.theme ?? detectInitialTheme();
    applyDocumentTheme(initialTheme);
    if (embedMode) {
      document.documentElement.dataset.embed = 'true';
      if (transparentEmbed) {
        document.documentElement.dataset.transparent = 'true';
      }
      postEmbedHostEvent({ type: 'blackboard:ready', version: UI_APP_VERSION });
    }

    const unsubscribeNative = embedMode
      ? () => {}
      : subscribeNativeMessages((ev) => {
          if (cancelled) return;
          if (ev.type === 'host-state') {
            setDesktopWindow((prev) => ({
              alwaysOnTop: ev.alwaysOnTop ?? prev.alwaysOnTop,
              opacity: typeof ev.opacity === 'number' ? ev.opacity : prev.opacity,
              collapsed: ev.collapsed ?? prev.collapsed,
              theme: ev.theme ?? prev.theme,
              hotkey: ev.hotkey ?? prev.hotkey,
              hotkeyEnabled: ev.hotkeyEnabled ?? prev.hotkeyEnabled,
              hotkeyRegistered: ev.hotkeyRegistered ?? prev.hotkeyRegistered,
            }));
            if (ev.theme) applyDocumentTheme(ev.theme);
          } else if (ev.type === 'system-theme') {
            applyTheme(ev.theme);
          }
        });

    if (!embedMode) {
      postNativeMessage({ type: 'ready' });
    }

    // Inbound postMessage control channel for third-party desktop pet embeds (?embed=1)
    const onEmbedWindowMessage = (ev: MessageEvent) => {
      if (!embedMode || cancelled) return;
      const msg = ev.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
      if (msg.type === 'blackboard:set-theme' && (msg.theme === 'dark' || msg.theme === 'light')) {
        applyTheme(msg.theme);
      } else if (msg.type === 'blackboard:refresh' || msg.type === 'blackboard:select-board') {
        void fetch(`${bridgeConfig.apiBase}/api/tool/app_get_state`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Blackboard-Token': bridgeConfig.token,
          },
          body: JSON.stringify({
            projectPath: typeof msg.projectPath === 'string' ? msg.projectPath : undefined,
            projectId: typeof msg.projectId === 'string' ? msg.projectId : undefined,
            subBoardSlug: typeof msg.subBoardSlug === 'string' ? msg.subBoardSlug : undefined,
            includeArchived: true,
          }),
        })
          .then((r) => r.json())
          .then((data: { structuredContent?: unknown }) => {
            if (cancelled) return;
            const payload = extractStatePayload(data.structuredContent);
            if (payload) setState(payload);
          })
          .catch(() => {});
      }
    };
    if (embedMode) {
      window.addEventListener('message', onEmbedWindowMessage);
    }

    // Initial state load
    void fetch(`${bridgeConfig.apiBase}/api/tool/app_get_state`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Blackboard-Token': bridgeConfig.token,
      },
      body: JSON.stringify({ includeArchived: true }),
    })
      .then((r) => r.json())
      .then((data: { ok?: boolean; error?: string; structuredContent?: unknown }) => {
        if (cancelled) return;
        const payload = extractStatePayload(data.structuredContent);
        if (payload) {
          setState(payload);
          setConnected(true);
          setError(null);
        } else {
          setError(data.error || 'Failed to load blackboard state');
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    // Real-time SSE connection for AI proposals, file-watcher sync & companion window commands
    const es = new EventSource(
      `${bridgeConfig.apiBase}/events?token=${encodeURIComponent(bridgeConfig.token)}`,
    );

    es.addEventListener('state', (ev) => {
      if (cancelled) return;
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as unknown;
        const payload = extractStatePayload(parsed);
        if (payload) setState(payload);
      } catch {
        // ignore malformed frame
      }
    });

    es.addEventListener('focus', (ev) => {
      if (cancelled) return;
      try {
        const focusData = JSON.parse((ev as MessageEvent).data) as {
          projectId?: string;
          subBoardSlug?: string | null;
          expand?: boolean;
          anchorX?: number;
          anchorY?: number;
        };
        if (!embedMode) {
          if (focusData.expand) {
            setDesktopWindow((prev) => ({ ...prev, collapsed: false }));
          }
          postNativeMessage({
            type: 'focus-window',
            expand: focusData.expand ?? true,
            anchorX: focusData.anchorX,
            anchorY: focusData.anchorY,
          });
        }
        void fetch(`${bridgeConfig.apiBase}/api/tool/app_get_state`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Blackboard-Token': bridgeConfig.token,
          },
          body: JSON.stringify({
            projectId: focusData.projectId,
            subBoardSlug: focusData.subBoardSlug ?? undefined,
            includeArchived: true,
          }),
        })
          .then((r) => r.json())
          .then((data: { structuredContent?: unknown }) => {
            if (cancelled) return;
            const payload = extractStatePayload(data.structuredContent);
            if (payload) setState(payload);
          })
          .catch(() => {});
      } catch {
        // ignore
      }
    });

    es.addEventListener('window', (ev) => {
      if (cancelled || embedMode) return;
      try {
        const cmd = JSON.parse((ev as MessageEvent).data) as {
          action?: 'open' | 'toggle' | 'hide';
          anchorX?: number;
          anchorY?: number;
          companion?: boolean;
        };
        if (cmd.action === 'toggle') {
          postNativeMessage({
            type: 'toggle-window',
            anchorX: cmd.anchorX,
            anchorY: cmd.anchorY,
            companion: cmd.companion,
          });
        } else if (cmd.action === 'hide') {
          postNativeMessage({ type: 'hide-window' });
        } else if (cmd.action === 'open') {
          setDesktopWindow((prev) => ({ ...prev, collapsed: false }));
          postNativeMessage({
            type: 'focus-window',
            expand: true,
            anchorX: cmd.anchorX,
            anchorY: cmd.anchorY,
          });
        }
      } catch {
        // ignore
      }
    });

    return () => {
      cancelled = true;
      es.close();
      unsubscribeNative();
      if (embedMode) {
        window.removeEventListener('message', onEmbedWindowMessage);
      }
    };
  }, [applyTheme, bridgeConfig, embedMode, transparentEmbed]);

  // Push live badge summary to embedding desktop pet hosts whenever state changes
  useEffect(() => {
    if (!embedMode || !state) return;
    const activeBoard = state.activeSubBoard ?? state.masterBoard;
    postEmbedHostEvent({
      type: 'blackboard:badge',
      projectId: state.activeProject.projectId,
      projectName: state.activeProject.name,
      activeSubBoardSlug: state.activeSubBoard?.subBoardSlug ?? null,
      activeSubBoardTitle: state.activeSubBoard?.title ?? null,
      openTodoCount: activeBoard.todos.filter((t) => !t.done).length,
      doneTodoCount: activeBoard.todos.filter((t) => t.done).length,
      pendingProposalCount: state.pendingProposals.length,
    });
  }, [embedMode, state]);

  // MCP App iframe lifecycle (when not in desktop HTTP bridge mode)
  useEffect(() => {
    if (bridgeConfig) return;
    let cancelled = false;

    if (typeof window !== 'undefined' && window.parent === window) {
      applyDocumentTheme(detectInitialTheme());
      setStandalonePreview(true);
      setState(createStandaloneDemoState());
      setLoading(false);
      return;
    }

    const app = new McpApp(
      { name: 'Agent Blackboard', version: UI_APP_VERSION },
      {},
      { autoResize: true },
    );
    appRef.current = app;

    app.ontoolinput = () => {
      if (!cancelled && !receivedInitialResultRef.current) {
        setLoading(true);
      }
    };

    app.ontoolresult = (result) => {
      if (cancelled) return;
      receivedInitialResultRef.current = true;
      const payload = extractStatePayload(result.structuredContent);
      if (payload) {
        setState(payload);
        setError(null);
      }
      setLoading(false);
    };

    app.ontoolcancelled = () => {
      if (!cancelled) setLoading(false);
    };

    app.onhostcontextchanged = (ctx) => {
      if (!cancelled) applyHostThemeContext(ctx);
    };

    void app
      .connect()
      .then(async () => {
        if (cancelled) return;
        applyHostThemeContext(app.getHostContext());

        const caps = app.getHostCapabilities();
        setCapabilities({
          canUpdateModelContext: Boolean(caps?.updateModelContext),
          canSendMessage: Boolean(caps?.message),
          canCallServerTools: Boolean(caps?.serverTools),
        });
        setConnected(true);

        if (!receivedInitialResultRef.current && caps?.serverTools) {
          try {
            const res = await app.callServerTool({
              name: 'app_get_state',
              arguments: { includeArchived: true },
            });
            if (!cancelled) {
              const payload = extractStatePayload(res.structuredContent);
              if (payload) setState(payload);
            }
          } catch (err) {
            if (!cancelled) {
              setError(err instanceof Error ? err.message : String(err));
            }
          } finally {
            if (!cancelled) setLoading(false);
          }
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setStandalonePreview(true);
        setState((prev) => prev ?? createStandaloneDemoState());
        setLoading(false);
      });

    return () => {
      cancelled = true;
      void app.close().catch(() => {});
    };
  }, [applyHostThemeContext, bridgeConfig]);

  const toggleAttachContext = useCallback(
    async (
      text: string,
      label: string,
      description: string,
    ): Promise<{ mode: 'attached' | 'detached' | 'copied' | 'failed' }> => {
      const app = appRef.current;
      if (!bridgeConfig && app && connected && capabilities.canUpdateModelContext) {
        if (contextAttached) {
          await app.updateModelContext({ content: [] });
          setContextAttached(false);
          return { mode: 'detached' };
        }

        await app.updateModelContext({
          content: [
            {
              type: 'text',
              text,
              _meta: {
                'com.google.antigravity/ui': {
                  label,
                  description,
                },
              },
            } as unknown as { type: 'text'; text: string },
          ],
        });
        setContextAttached(true);
        return { mode: 'attached' };
      }

      const copied = await copyTextToClipboard(text);
      return { mode: copied ? 'copied' : 'failed' };
    },
    [bridgeConfig, capabilities.canUpdateModelContext, connected, contextAttached],
  );

  const dispatchMessage = useCallback(
    async (
      text: string,
      embedMeta?: { projectName: string; boardTitle: string; todoId: string; todoText: string },
    ): Promise<{ mode: 'sent' | 'copied' | 'failed' }> => {
      if (embedMode && embedMeta) {
        const posted = postEmbedHostEvent({
          type: 'blackboard:dispatch-todo',
          projectName: embedMeta.projectName,
          boardTitle: embedMeta.boardTitle,
          todoId: embedMeta.todoId,
          todoText: embedMeta.todoText,
          prompt: text,
        });
        if (posted) return { mode: 'sent' };
      }
      const app = appRef.current;
      if (!bridgeConfig && app && connected && capabilities.canSendMessage) {
        const res = await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text }],
        });
        if (!res?.isError) return { mode: 'sent' };
      }
      const copied = await copyTextToClipboard(text);
      return { mode: copied ? 'copied' : 'failed' };
    },
    [bridgeConfig, capabilities.canSendMessage, connected, embedMode],
  );

  const openSourceFile = useCallback(
    async (filePath: string): Promise<{ mode: 'opened' | 'copied' | 'failed' }> => {
      if (bridgeConfig) {
        try {
          const res = await fetch(`${bridgeConfig.apiBase}/api/open-file`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Blackboard-Token': bridgeConfig.token,
            },
            body: JSON.stringify({ filePath }),
          });
          if (res.ok) return { mode: 'opened' };
        } catch {
          // fall through to clipboard
        }
        const copied = await copyTextToClipboard(filePath);
        return { mode: copied ? 'copied' : 'failed' };
      }

      const app = appRef.current;
      if (app && connected) {
        try {
          const res = await app.request(
            {
              method: 'com.google.antigravity/toggle-aux-pane',
              params: {
                tabType: 'fileView',
                uri: pathToFileUriClient(filePath),
              },
            } as unknown as Parameters<McpApp['request']>[0],
            ToggleAuxPaneResultSchema,
          );
          if (!res?.isError) return { mode: 'opened' };
        } catch {
          // Host does not support toggle-aux-pane
        }
      }

      const copied = await copyTextToClipboard(filePath);
      return { mode: copied ? 'copied' : 'failed' };
    },
    [bridgeConfig, connected],
  );

  return {
    connected,
    desktopMode: isDesktopMode,
    embedMode,
    transparentEmbed,
    embedUrl,
    nativeOverlayHost,
    standalonePreview,
    loading,
    error,
    state,
    setState,
    desktopWindow,
    setDesktopTopmost,
    setDesktopOpacity,
    setDesktopCollapsed,
    setDesktopTheme,
    setDesktopHotkeyEnabled,
    setDesktopHotkey,
    setDesktopHotkeyRecording,
    startDesktopDrag,
    startDesktopResize,
    resetDesktopPosition,
    quitDesktopOverlay,
    capabilities,
    contextAttached,
    callAppTool,
    refreshState,
    toggleAttachContext,
    dispatchMessage,
    openSourceFile,
  };
}
