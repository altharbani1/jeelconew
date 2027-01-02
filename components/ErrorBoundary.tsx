import React from 'react';

interface Props {
  children: React.ReactNode;
  /** Changing the reset key clears a caught error (e.g. switching screens). */
  resetKey?: string;
  label?: string;
}

interface State { error: Error | null }

/**
 * Contains a render crash to one screen: a single legacy/imported record
 * with an unexpected shape must never white-screen the whole system.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  // Declared explicitly: this repo has no @types/react, so the base class
  // is untyped and tsc cannot see props/setState otherwise.
  declare props: Props;
  declare setState: (partial: Partial<State>) => void;
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Screen error contained by ErrorBoundary:', error, info.componentStack);
  }

  componentDidUpdate(previous: Props) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div dir="rtl" role="alert" className="m-4 rounded-md border border-red-200 bg-red-50 p-6 text-center">
        <p className="m-0 text-base font-black text-red-800">
          حدث خطأ في عرض {this.props.label || 'هذا القسم'}.
        </p>
        <p className="mt-2 text-sm font-bold text-red-700">
          لم تُفقد أي بيانات محفوظة. قد يكون السبب سجلًا قديمًا أو مستوردًا بقيمة غير متوقعة.
          جرّب إعادة العرض، وإن تكرر الخطأ أبلغ المسؤول مع اسم القسم.
        </p>
        <button
          type="button"
          onClick={() => this.setState({ error: null })}
          className="mt-4 inline-flex min-h-10 items-center justify-center rounded bg-[#1b2b5b] px-4 py-2 text-sm font-extrabold text-white"
        >
          إعادة عرض القسم
        </button>
      </div>
    );
  }
}
