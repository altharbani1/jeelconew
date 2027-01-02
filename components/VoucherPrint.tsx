import React from 'react';
import { CompanyConfig } from '../types';
import { formatInvoiceMoney } from '../lib/invoiceCalculations.mjs';

/* Approved JEELCO Finance voucher design (same layout language as Al Amana):
   Tajawal, 13px text, white cards with slate borders and 6px corners,
   small 4px-radius buttons, teal primary #087474, navy secondary #1b2b5b. */
export const voucherFontStyle: React.CSSProperties = {
    fontFamily: "'Cairo Variable','Noto Kufi Arabic',system-ui,sans-serif",
};
export const voucherInputClass = 'min-h-10 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px] font-bold text-slate-900 outline-none transition focus:border-brand-teal focus:ring-2 focus:ring-brand-teal/20 disabled:bg-slate-100 disabled:text-slate-500 sm:min-h-8';
export const voucherLabelClass = 'mb-1 block text-xs font-extrabold text-slate-600';
export const voucherSectionClass = 'rounded-md border border-slate-300 bg-white p-3';
export const voucherSectionTitleClass = 'mb-2.5 inline-block border-b-2 border-brand-teal pb-2 text-sm font-black text-brand-navy';
export const voucherBtnClass = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-extrabold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-8';
export const voucherBtnPrimaryClass = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-brand-teal bg-brand-teal px-3 py-1.5 text-[13px] font-extrabold text-white transition hover:bg-[#065f5f] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-8';
export const voucherBtnNavyClass = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-brand-navy bg-brand-navy px-3 py-1.5 text-[13px] font-extrabold text-white transition hover:bg-[#142146] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-8';
export const voucherIconBtnClass = 'grid h-[30px] w-[30px] place-items-center rounded border border-slate-300 bg-white text-slate-700 transition hover:bg-slate-50';
export const voucherThClass = 'whitespace-nowrap border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-right text-xs font-black text-slate-600 print:whitespace-normal print:break-words';
export const voucherTdClass = 'whitespace-nowrap border-b border-slate-200 px-2 py-[7px] print:whitespace-normal print:break-words';

export const paymentMethodLabels: Record<string, string> = {
    cash: 'نقدًا',
    transfer: 'تحويل بنكي',
    check: 'شيك',
};

export const VoucherBadge: React.FC<{ tone: 'in' | 'out' | 'ok' | 'draft' | 'neutral'; children: React.ReactNode }> = ({ tone, children }) => {
    const tones = {
        in: 'bg-[#e0f2f1] text-brand-teal-dark',
        out: 'bg-red-100 text-red-800',
        ok: 'bg-green-100 text-green-800',
        draft: 'bg-amber-100 text-amber-800',
        neutral: 'bg-slate-100 text-slate-700',
    } as const;
    return <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ${tones[tone]}`}>{children}</span>;
};

/** Voucher page shell: grey background, white sticky header with search, mobile bottom nav. */
export const VoucherPage: React.FC<{
    title: string;
    searchTerm?: string;
    onSearch?: (value: string) => void;
    userName?: string;
    activeKind: 'receipt' | 'payment';
    onSwitchKind?: (kind: 'receipt' | 'payment') => void;
    children: React.ReactNode;
}> = ({ title, searchTerm, onSearch, userName, activeKind, onSwitchKind, children }) => (
    <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
        <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
            <h1 className="m-0 text-[15px] font-black text-brand-navy">{title}</h1>
            {onSearch && (
                <div className="hidden max-w-[420px] flex-1 sm:block">
                    <input title="بحث السندات" type="text" placeholder="بحث برقم السند أو الطرف أو المرجع…" value={searchTerm ?? ''} onChange={e => onSearch(e.target.value)} className={voucherInputClass} />
                </div>
            )}
            {userName && (
                <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
                    <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-teal font-black text-white">{userName.trim().charAt(0) || 'م'}</span>
                    <span className="hidden sm:inline">{userName}</span>
                </div>
            )}
        </header>
        <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3 print:max-w-none print:gap-0 print:p-0">{children}</div>
        {onSwitchKind && (
            <nav aria-label="تنقل السندات" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                <button onClick={() => onSwitchKind('receipt')} className={`flex-1 px-1 py-3 text-xs font-extrabold ${activeKind === 'receipt' ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>سندات قبض</button>
                <button onClick={() => onSwitchKind('payment')} className={`flex-1 px-1 py-3 text-xs font-extrabold ${activeKind === 'payment' ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>سندات صرف</button>
            </nav>
        )}
    </div>
);

export const VoucherTabs: React.FC<{
    activeKind: 'receipt' | 'payment';
    onSwitchKind?: (kind: 'receipt' | 'payment') => void;
}> = ({ activeKind, onSwitchKind }) => {
    const tab = (kind: 'receipt' | 'payment', label: string) => (
        <button key={kind} onClick={() => kind !== activeKind && onSwitchKind?.(kind)} className={`min-h-10 rounded border px-3.5 py-1.5 font-extrabold transition sm:min-h-8 ${kind === activeKind ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>{label}</button>
    );
    return <div className="flex flex-wrap gap-1.5">{tab('receipt', 'سندات قبض')}{tab('payment', 'سندات صرف')}</div>;
};

export const VoucherStats: React.FC<{ items: Array<{ label: string; value: string; tone?: 'teal' | 'red' | 'navy' }> }> = ({ items }) => (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {items.map(item => (
            <div key={item.label} className="rounded-md border border-slate-300 bg-white px-3 py-2.5 print:py-1.5">
                <small className="break-words text-xs font-extrabold text-slate-500">{item.label}</small>
                <b dir="ltr" className={`mt-0.5 block text-right text-xl font-black tabular-nums print:text-base ${item.tone === 'teal' ? 'text-brand-teal' : item.tone === 'red' ? 'text-red-700' : 'text-brand-navy'}`}>{item.value}</b>
            </div>
        ))}
    </div>
);

export const VoucherSaveNotice: React.FC<{ dirty: boolean; saving: boolean; readOnly?: boolean }> = ({ dirty, saving, readOnly }) => (
    <p role="status" className={`rounded border px-2.5 py-1.5 text-xs font-bold ${readOnly ? 'border-slate-300 bg-slate-50 text-slate-600' : dirty ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
        {readOnly ? 'سند مولّد تلقائيًا للقراءة والطباعة فقط.' : saving ? 'جارٍ حفظ السند…' : dirty ? 'احفظ السند أولًا لتفعيل الطباعة والمشاركة.' : 'السند محفوظ. الطباعة والمشاركة متاحتان.'}
    </p>
);

interface VoucherPrintProps {
    config: CompanyConfig;
    kind: 'receipt' | 'payment';
    number: string;
    date: string;
    party: string;
    amount: number;
    amountInWords: string;
    reason: string;
    paymentMethod: 'cash' | 'transfer' | 'check';
    bankName?: string;
    reference?: string;
    referenceLabel?: string;
    details?: Array<{ label: string; value?: string }>;
    signatures: [string, string, string];
    showStamp: boolean;
    draft: boolean;
}

export const VoucherPrint: React.FC<VoucherPrintProps> = ({
    config, kind, number, date, party, amount, amountInWords, reason,
    paymentMethod, bankName, reference, referenceLabel = 'رقم المرجع', details = [],
    signatures, showStamp, draft,
}) => {
    const isReceipt = kind === 'receipt';
    const title = isReceipt ? 'سند قبض' : 'سند صرف';
    const partyLabel = isReceipt ? 'استلمنا من' : 'يصرف إلى';
    const reasonLabel = isReceipt ? 'وذلك عن' : 'وذلك مقابل';
    const visibleDetails = details.filter(item => item.value?.trim());
    const rows: Array<[string, React.ReactNode]> = [
        [partyLabel, party || '—'],
        [reasonLabel, <span className="whitespace-pre-line">{reason || '—'}</span>],
        ['طريقة الدفع', [paymentMethodLabels[paymentMethod], paymentMethod !== 'cash' ? bankName : '', reference ? `${referenceLabel}: ${reference}` : ''].filter(Boolean).join(' — ')],
        ...visibleDetails.map(item => [item.label, item.value] as [string, React.ReactNode]),
        ['المبلغ كتابة', amountInWords || '—'],
    ];

    return (
        <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-voucher relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
            {draft && <div className="jf-draft-banner mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">مسودة غير محفوظة — لا تُعتمد للصرف أو القبض</div>}
            <header className="flex flex-wrap items-center justify-between gap-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
                <div className="flex min-w-0 items-center gap-3">
                    {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1 print:h-8" />}
                    <div>
                        <b className="break-words text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
                        <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div>
                    </div>
                </div>
                {(config.commercialRegistration || config.taxNumber) && (
                    <div className="shrink-0 text-left text-[11px] font-bold text-brand-navy-soft">
                        {config.commercialRegistration && <div>سجل تجاري<br /><b dir="ltr" className="text-[13px] text-white">{config.commercialRegistration}</b></div>}
                        {config.taxNumber && <div>الرقم الضريبي<br /><b dir="ltr" className="text-[13px] text-white">{config.taxNumber}</b></div>}
                    </div>
                )}
            </header>

            <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy print:text-[19px]">{title}</h2></div>
            <div className="mb-3.5 flex flex-wrap justify-center gap-x-6 gap-y-1 font-extrabold text-slate-600">
                <span>رقم السند: <b dir="ltr" className="text-brand-navy">{number || '—'}</b></span>
                <span>التاريخ: <b dir="ltr" className="text-brand-navy">{date || '—'}</b></span>
            </div>

            <dl className="m-0 overflow-hidden rounded border border-slate-300">
                {rows.map(([label, value]) => (
                    <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr]">
                        <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                        <dd className="m-0 break-words px-3 py-2 font-bold">{value}</dd>
                    </div>
                ))}
            </dl>

            <div className={`jf-keep my-3.5 flex flex-wrap items-center justify-between gap-3 rounded border px-3.5 py-3 ${isReceipt ? 'border-brand-teal bg-brand-teal-soft' : 'border-red-300 bg-red-50'}`}>
                <span className="font-black">{isReceipt ? 'المبلغ المستلم' : 'المبلغ المصروف'}</span>
                <b dir="ltr" className={`text-2xl font-black tabular-nums ${isReceipt ? 'text-brand-teal-dark' : 'text-red-800'}`}>{formatInvoiceMoney(amount)} ر.س</b>
            </div>

            <div className="jf-voucher-end pt-2 jf-keep">
            {showStamp && config.stamp && (
                <img src={config.stamp} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-[64px] print:w-[64px]" />
            )}

            <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 sm:gap-5 print:mt-6">
                {signatures.map(signature => (
                    <div key={signature} className="border-t border-slate-400 pt-1.5">{signature}</div>
                ))}
            </div>

            {(config.contactPhone || config.contactEmail || config.website || config.footerText) && (
                <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500">
                    <span className="break-words">{config.footerText}</span>
                    <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
                </footer>
            )}
            </div>
        </div>
    );
};
