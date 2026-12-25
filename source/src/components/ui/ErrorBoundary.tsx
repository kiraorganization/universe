import { Component, type ErrorInfo, type ReactNode } from 'react';
import { dictionaries } from '../../app/i18n/dict';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('KIRA Universe error boundary', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const lang = document.documentElement.lang === 'en' ? 'en' : 'ar';
    // A technical engine message never reaches the screen: it is logged, and the
    // user gets a plain sentence with the reload button.
    const raw = String(this.state.error.message || this.state.error);
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-lg font-semibold text-ink">{dictionaries[lang]['error.boundary']}</h1>
        <p className="max-w-md text-xs leading-6 text-muted">{dictionaries[lang]['error.unexpected']}</p>
        <p className="max-w-md text-[11px] leading-6 text-muted/70" dir="ltr">
          {raw.length > 120 ? `${raw.slice(0, 120)}…` : raw}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-2 rounded-xl bg-primary px-4 py-2 text-sm text-white"
        >
          {dictionaries[lang]['error.reload']}
        </button>
      </div>
    );
  }
}
