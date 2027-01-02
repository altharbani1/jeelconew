import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { friendlyError } from '../lib/governance.mjs';

// A-24: one confirm/notice surface instead of scattered native dialogs.
// Mount <ConfirmProvider> once around the whole app (every branch), then:
//   const confirmAction = useConfirm();
//   if (!(await confirmAction({ title, message, confirmLabel, danger }))) return;
// Requests queue FIFO: a second request waits for the first instead of
// replacing it and leaving its promise pending forever. Escape and a
// backdrop click cancel (resolve false). Focus is trapped in the dialog
// (same pattern as Modal in ./ui.tsx) and returned to the element that
// opened the first dialog once the queue drains. Unmounting the provider
// resolves every outstanding request false so no caller hangs.
export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

interface AppFeedbackValue {
  confirm: ConfirmFn;
  notify: (text: string, tone?: 'ok' | 'error') => void;
  notifyError: (error: unknown, fallback?: string) => void;
}

const AppFeedbackContext = createContext<AppFeedbackValue | null>(null);

type PendingConfirm = ConfirmOptions & { id: number; resolve: (value: boolean) => void };

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const ConfirmProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const queueRef = useRef<PendingConfirm[]>([]);
  const pendingRef = useRef<PendingConfirm | null>(null);
  const nextIdRef = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const confirm = useCallback<ConfirmFn>(options => new Promise<boolean>(resolve => {
    const item: PendingConfirm = { ...options, id: ++nextIdRef.current, resolve };
    queueRef.current.push(item);
    if (!pendingRef.current) {
      pendingRef.current = item;
      setPending(item);
    }
  }), []);

  const close = useCallback((value: boolean) => {
    const current = pendingRef.current;
    if (!current) return;
    queueRef.current = queueRef.current.filter(item => item !== current);
    const next = queueRef.current[0] ?? null;
    pendingRef.current = next;
    setPending(next);
    current.resolve(value);
  }, []);

  const notify = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    setNotice({ text, tone });
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setNotice(null), 6000);
  }, []);

  const notifyError = useCallback((error: unknown, fallback?: string) =>
    notify(friendlyError(error, fallback), 'error'), [notify]);

  // Never leave a caller awaiting a dialog that will not be answered.
  useEffect(() => () => {
    window.clearTimeout(timerRef.current);
    const outstanding = queueRef.current;
    queueRef.current = [];
    pendingRef.current = null;
    outstanding.forEach(item => item.resolve(false));
  }, []);

  // Focus trap + Escape, mirroring Modal in ./ui.tsx. Runs per dialog so a
  // queued dialog re-traps; the return target is captured only for the
  // first dialog and restored when the queue empties.
  const pendingId = pending?.id ?? null;
  useEffect(() => {
    if (pendingId === null) {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target && document.contains(target)) target.focus?.();
      return;
    }
    if (!returnFocusRef.current) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
    }
    // Cancel is the safe default focus, especially for danger actions.
    (cancelRef.current || panelRef.current)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(false);
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [pendingId, close]);

  const value = useMemo<AppFeedbackValue>(
    () => ({ confirm, notify, notifyError }),
    [confirm, notify, notifyError]);

  return (
    <AppFeedbackContext.Provider value={value}>
      {children}
      {notice && (
        <p role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`no-print fixed inset-x-3 top-3 z-[10001] mx-auto max-w-lg rounded border px-3 py-2 text-[13px] font-bold shadow ${notice.tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
          {notice.text}
        </p>
      )}
      {pending && (
        <div className="no-print fixed inset-0 z-[10002] flex items-center justify-center bg-black/50 p-3" dir="rtl"
          onMouseDown={event => { if (event.target === event.currentTarget) close(false); }}>
          <div ref={panelRef} tabIndex={-1} role="alertdialog" aria-modal="true"
            aria-labelledby="app-confirm-title" aria-describedby="app-confirm-message"
            className="w-full max-w-md rounded-md border border-slate-300 bg-white p-4 outline-none">
            <h3 id="app-confirm-title" className="m-0 text-[15px] font-black text-[#1b2b5b]">{pending.title}</h3>
            <p id="app-confirm-message" className="mt-2 whitespace-pre-line text-[13px] font-bold text-slate-600">{pending.message}</p>
            <div className="mt-4 flex flex-wrap justify-end gap-1.5">
              <button ref={cancelRef} type="button" onClick={() => close(false)}
                className="min-h-10 rounded border border-slate-300 bg-white px-3.5 py-1.5 text-[13px] font-extrabold text-slate-700">
                {pending.cancelLabel || 'إلغاء'}
              </button>
              <button type="button" onClick={() => close(true)}
                className={`min-h-10 rounded px-3.5 py-1.5 text-[13px] font-extrabold text-white ${pending.danger ? 'bg-red-700' : 'bg-[#065f5b]'}`}>
                {pending.confirmLabel || 'تأكيد'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppFeedbackContext.Provider>
  );
};

export function useAppFeedback(): AppFeedbackValue {
  const value = useContext(AppFeedbackContext);
  if (!value) throw new Error('useAppFeedback must be used inside <ConfirmProvider>');
  return value;
}

export function useConfirm(): ConfirmFn {
  return useAppFeedback().confirm;
}

export { friendlyError };
