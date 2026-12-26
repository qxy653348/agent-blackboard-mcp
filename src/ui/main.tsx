import { Component, type ErrorInfo, type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';

interface ErrorBoundaryState {
  error: Error | null;
}

class BlackboardErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error captured in state for visible recovery UI
  }

  override render() {
    if (this.state.error) {
      return (
        <div
          className="bb-shell"
          style={{
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            gap: 10,
            textAlign: 'center',
          }}
        >
          <div style={{ color: 'var(--bb-danger-text)', fontWeight: 600 }}>
            Agent Blackboard UI 渲染异常
          </div>
          <div
            style={{
              color: 'var(--bb-text-muted)',
              fontSize: 12,
              maxWidth: '100%',
              wordBreak: 'break-word',
            }}
          >
            {this.state.error.message}
          </div>
          <button
            type="button"
            className="bb-btn bb-btn-primary"
            onClick={() => window.location.reload()}
          >
            重新加载界面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <BlackboardErrorBoundary>
        <App />
      </BlackboardErrorBoundary>
    </StrictMode>,
  );
}
