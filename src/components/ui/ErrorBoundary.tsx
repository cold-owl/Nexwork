import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './Button';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Keep error handling quiet; do not emit stack traces into UI or leak client state.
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
            Your saved data was not affected. Reload this page or return home to continue working.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Button onClick={() => window.location.reload()}>Reload page</Button>
            <Button
              variant="secondary"
              onClick={() => {
                this.setState({ hasError: false });
                window.location.href = '/';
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
