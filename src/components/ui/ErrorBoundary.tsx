import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './Button';

interface Props {
  children: ReactNode;
  resetKey?: string;
  onError?: (error: Error) => void;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
      this.props.onReset?.();
    }
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    // Keep error handling quiet; notify recovery hooks without leaking stack traces into UI.
    this.props.onError?.(error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-[560px] mx-auto px-5 py-24 text-center">
          <p className="font-mono text-xs text-ink-muted">Unexpected error</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
            Something interrupted this view
          </h1>
          <p className="mt-3 text-sm text-ink-secondary">
            Any changes confirmed as saved remain in your account. Edits that were still in progress may need to be retried. Reload this page or return home to continue.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Button onClick={() => window.location.reload()}>Reload page</Button>
            <Button
              variant="secondary"
              onClick={() => {
                this.setState({ hasError: false });
                if (this.props.onReset) {
                  this.props.onReset();
                } else {
                  window.location.href = '/';
                }
              }}
            >
              Return home
            </Button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
