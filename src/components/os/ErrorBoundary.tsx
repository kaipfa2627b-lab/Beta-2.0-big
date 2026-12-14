import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unbekannter Anwendungsfehler',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('LernOS ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      let friendly = 'Es ist ein unerwarteter Fehler aufgetreten.';
      if (
        this.state.message.includes('Missing or insufficient permissions') ||
        this.state.message.includes('permission-denied')
      ) {
        friendly =
          'Cloud-Zugriff verweigert. Bitte melde dich mit deinem verifizierten Google-Konto erneut an.';
      }

      return (
        <div className="min-h-screen w-full bg-slate-950 text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4 text-center shadow-xl">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-semibold text-white">LernOS Hinweis</h1>
            <p className="text-sm text-slate-300 leading-relaxed">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
              <span>App neu laden</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
