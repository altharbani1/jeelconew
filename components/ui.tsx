import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { voucherBtnClass, voucherBtnPrimaryClass, voucherInputClass, voucherLabelClass } from './VoucherPrint.tsx';

/**
 * Shared UI primitives (C-09/C-10): one modal with focus trap + Escape +
 * focus return, one labelled field, and the two button styles. New and
 * touched screens use these instead of rebuilding dialog/field markup.
 */
export const PrimaryButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> =
  ({ className = '', type = 'button', ...props }) =>
    <button type={type} className={`${voucherBtnPrimaryClass} ${className}`} {...props} />;

export const SecondaryButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> =
  ({ className = '', type = 'button', ...props }) =>
    <button type={type} className={`${voucherBtnClass} ${className}`} {...props} />;

export const StatusBadge: React.FC<{ tone?: 'navy' | 'teal' | 'amber' | 'red' | 'slate'; children: React.ReactNode }> =
  ({ tone = 'slate', children }) => {
    const tones = {
      navy: 'bg-brand-navy text-white',
      teal: 'bg-brand-teal-soft text-brand-teal-dark border border-brand-teal/40',
      amber: 'bg-amber-50 text-amber-800 border border-amber-300',
      red: 'bg-red-50 text-red-800 border border-red-300',
      slate: 'bg-slate-100 text-slate-700 border border-slate-300',
    } as const;
    return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-extrabold ${tones[tone]}`}>{children}</span>;
  };

/** Label programmatically linked to its control (htmlFor/id), unlike a
 *  bare <label> next to an input. Children receive the generated id. */
export const Field: React.FC<{
  label: string;
  className?: string;
  children: (id: string) => React.ReactNode;
}> = ({ label, className = '', children }) => {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className={voucherLabelClass}>{label}</label>
      {children(id)}
    </div>
  );
};

export const TextField: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  className?: string;
}> = ({ label, value, onChange, type = 'text', placeholder, className }) => (
  <Field label={label} className={className}>
    {id => <input id={id} type={type} value={value} placeholder={placeholder}
      onChange={event => onChange(event.target.value)} className={voucherInputClass} />}
  </Field>
);

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const Modal: React.FC<{
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}> = ({ title, onClose, children, wide }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Callers pass an inline onClose; depending on its identity would re-run
  // the focus effect on every parent render and steal focus from inputs
  // inside the dialog after each keystroke. Keep the latest in a ref.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first || panel)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); onCloseRef.current(); return; }
      if (event.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const firstItem = items[0]; const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); lastItem.focus(); }
      else if (!event.shiftKey && document.activeElement === lastItem) { event.preventDefault(); firstItem.focus(); }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      previouslyFocused?.focus?.();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4 print:hidden"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className={`flex max-h-[95dvh] w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white outline-none sm:rounded-md`}>
        <div className="flex items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2">
          <h2 id={titleId} className="m-0 text-[15px] font-black text-brand-navy">{title}</h2>
          <button type="button" aria-label="إغلاق" title="إغلاق" onClick={onClose} className={voucherBtnClass}><X size={16} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
      </div>
    </div>
  );
};
