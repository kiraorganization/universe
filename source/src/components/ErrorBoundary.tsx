import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** A plain sentence to show instead of a blank screen. */
  fallback?: ReactNode;
}

interface State {
  failed: boolean;
}

/**
 * A screen that throws must still say something. Without this, one bad render
 * leaves a white page and the reader has no way back.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // The screen stays calm; the detail goes to the console for diagnosis.
    console.error('screen failed:', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-md py-16 text-center" data-testid="screen-error">
        <p className="text-sm text-ink">{this.props.fallback ?? 'حصل خطأ في الصفحة دي. جرّب تحدّث أو ترجع للرئيسية.'}</p>
        <div className="mt-4 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => this.setState({ failed: false })}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink"
          >
            جرّب تاني
          </button>
          <a href="./" className="rounded-lg bg-primary px-3 py-1.5 text-[12px] text-white">
            الرئيسية
          </a>
        </div>
      </div>
    );
  }
}
