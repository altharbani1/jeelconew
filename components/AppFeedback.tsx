import React, { useCallback, useRef, useState } from 'react';
import { friendlyError } from '../lib/governance.mjs';

// A-24: one confirm/notice surface instead of scattered alert/confirm.
// Usage: const { confirm, notify, feedback } = useAppFeedback();
// render {feedback}; await confirm({title, message, danger}) -> boolean.
export interface ConfirmOptions { title: string; message: string; confirmLabel?: string; danger?: boolean }
export function useAppFeedback() {
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const confirm = useCallback((options: ConfirmOptions) =>
    new Promise<boolean>(resolve => setPending({ ...options, resolve })), []);
  const notify = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    setNotice({ text, tone });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(null), 6000);
  }, []);
  const notifyError = useCallback((error: unknown, fallback?: string) =>
    notify(friendlyError(error, fallback), 'error'), [notify]);
  const close = (value: boolean) => { pending?.resolve(value); setPending(null); };
  const feedback = (
    <>
      {notice && (
        <p role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`no-print fixed inset-x-3 top-3 z-[10001] mx-auto max-w-lg rounded border px-3 py-2 text-[13px] font-bold shadow ${notice.tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
          {notice.text}
        </p>
      )}
      {pending && (
        <div className="no-print fixed inset-0 z-[10002] flex items-center justify-center bg-black/50 p-3" dir="rtl">
          <div role="alertdialog" aria-modal="true" aria-label={pending.title}
            className="w-full max-w-md rounded-md border border-slate-300 bg-white p-4">
            <h3 className="m-0 text-[15px] font-black text-[#1b2b5b]">{pending.title}</h3>
            <p className="mt-2 whitespace-pre-line text-[13px] font-bold text-slate-600">{pending.message}</p>
            <div className="mt-4 flex flex-wrap justify-end gap-1.5">
              <button type="button" autoFocus onClick={() => close(false)}
                className="min-h-10 rounded border border-slate-300 bg-white px-3.5 py-1.5 text-[13px] font-extrabold text-slate-700">إلغاء</button>
              <button type="button" onClick={() => close(true)}
                className={`min-h-10 rounded px-3.5 py-1.5 text-[13px] font-extrabold text-white ${pending.danger ? 'bg-red-700' : 'bg-[#065f5b]'}`}>
                {pending.confirmLabel || 'تأكيد'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
  return { confirm, notify, notifyError, feedback };
}
export { friendlyError };
