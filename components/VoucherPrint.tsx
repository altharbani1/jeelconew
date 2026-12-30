import React from 'react';
import { CompanyConfig } from '../types';
import { formatInvoiceMoney } from '../lib/invoiceCalculations.mjs';

export const voucherInputClass = 'min-h-11 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none transition focus:border-[#087474] focus:ring-2 focus:ring-[#087474]/20 disabled:bg-slate-100 disabled:text-slate-500';
export const voucherLabelClass = 'mb-1.5 block text-xs font-extrabold text-slate-600';
export const voucherSectionClass = 'rounded-lg border border-slate-200 bg-white p-4 shadow-sm';

export const VoucherSaveNotice: React.FC<{ dirty: boolean; saving: boolean; readOnly?: boolean }> = ({ dirty, saving, readOnly }) => (
    <p role="status" className={`rounded-md border px-3 py-2 text-xs font-bold ${readOnly ? 'border-slate-200 bg-slate-50 text-slate-600' : dirty ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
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

const paymentLabels = { cash: 'نقدًا', transfer: 'تحويل بنكي', check: 'شيك' };

export const VoucherPrint: React.FC<VoucherPrintProps> = ({
    config, kind, number, date, party, amount, amountInWords, reason,
    paymentMethod, bankName, reference, referenceLabel = 'رقم المرجع', details = [],
    signatures, showStamp, draft,
}) => {
    const isReceipt = kind === 'receipt';
    const title = isReceipt ? 'سند قبض' : 'سند صرف';
    const englishTitle = isReceipt ? 'Receipt Voucher' : 'Payment Voucher';
    const partyLabel = isReceipt ? 'استلمنا من' : 'يصرف إلى';
    const reasonLabel = isReceipt ? 'وذلك عن' : 'وذلك مقابل';
    const visibleDetails = details.filter(item => item.value?.trim());

    return (
        <div id="printable-area" lang="ar" dir="rtl" className="relative mx-auto flex min-h-[190mm] w-[210mm] shrink-0 flex-col bg-white p-[14mm] text-[#1b2b5b] shadow-2xl print:min-h-0 print:w-full print:shadow-none">
            {draft && <div className="mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900 print:hidden">مسودة غير محفوظة</div>}
            <header className="flex items-start justify-between gap-6 pb-3">
                {config.logo
                    ? <img src={config.logo} alt="جيلكو للمصاعد" className="h-16 max-w-[55mm] object-contain" />
                    : <div dir="ltr" className="leading-none"><div className="text-[34px] font-black tracking-[0.18em] text-[#1b2b5b]">JEELCO</div><div className="mt-1.5 text-[10px] font-bold tracking-[0.55em] text-[#087474]">ELEVATORS</div></div>}
                <div className="text-left text-[11px] leading-5 text-slate-700">
                    <div className="text-[13px] font-black text-[#1b2b5b]">{config.headerTitle || 'جيلكو للمصاعد'}</div>
                    {config.headerSubtitle && <div dir="ltr" className="text-slate-600">{config.headerSubtitle}</div>}
                    {config.footerText && <div>{config.footerText}</div>}
                    {(config.taxNumber || config.commercialRegistration) && <div>{config.taxNumber && <>الرقم الضريبي: <span dir="ltr">{config.taxNumber}</span></>}{config.taxNumber && config.commercialRegistration && ' | '}{config.commercialRegistration && <>السجل التجاري: <span dir="ltr">{config.commercialRegistration}</span></>}</div>}
                    {(config.contactPhone || config.contactEmail) && <div>{config.contactPhone && <span dir="ltr">{config.contactPhone}</span>}{config.contactPhone && config.contactEmail && ' · '}{config.contactEmail && <span dir="ltr">{config.contactEmail}</span>}</div>}
                    {config.website && <div dir="ltr">{config.website}</div>}
                </div>
            </header>
            <div className="relative border-b-[2.5px] border-[#087474]"><span className="absolute -bottom-px right-0 h-3.5 w-3.5 bg-[#087474]" /></div>

            <div className="mt-4 flex items-center justify-between gap-4">
                <div>
                    <h1 className="text-[22px] font-black text-[#1b2b5b]">{title}</h1>
                    <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">{englishTitle}</p>
                </div>
                <div className="grid grid-cols-2 overflow-hidden rounded-md border border-slate-300 text-center text-[12px]">
                    <div className="border-l border-slate-300 px-4 py-2"><div className="text-[10px] font-bold text-slate-500">رقم السند</div><div dir="ltr" className="font-black text-[#087474]">{number || '—'}</div></div>
                    <div className="px-4 py-2"><div className="text-[10px] font-bold text-slate-500">التاريخ</div><div dir="ltr" className="font-black">{date || '—'}</div></div>
                </div>
            </div>

            <div className="mt-5 grid grid-cols-[1fr_52mm] gap-3">
                <div className="rounded-md border border-slate-300 p-3">
                    <div className="mb-1 text-[11px] font-extrabold text-[#087474]">{partyLabel}</div>
                    <div className="min-h-7 text-[16px] font-black text-slate-900">{party || '—'}</div>
                </div>
                <div className="rounded-md bg-[#1b2b5b] p-3 text-white">
                    <div className="text-[11px] font-bold text-white/75">المبلغ</div>
                    <div className="mt-1 flex items-baseline justify-between gap-2"><span dir="ltr" className="text-[24px] font-black leading-none">{formatInvoiceMoney(amount)}</span><span className="text-[11px] font-bold">ر.س</span></div>
                </div>
            </div>

            <div className="mt-3 rounded-md border border-slate-300 p-3 text-[13px] leading-7">
                <span className="font-extrabold text-[#087474]">المبلغ كتابة: </span>
                <span className="font-bold text-slate-900">{amountInWords || '—'}</span>
            </div>

            <div className="mt-3 min-h-[24mm] rounded-md border border-slate-300 p-3 text-[13px] leading-7">
                <div className="mb-1 font-extrabold text-[#087474]">{reasonLabel}</div>
                <div className="whitespace-pre-line font-bold text-slate-900">{reason || '—'}</div>
            </div>

            <table className="mt-3 w-full border-collapse text-[12px]">
                <tbody>
                    <tr>
                        <th className="w-[38mm] border border-slate-300 bg-slate-50 px-3 py-2 text-right font-extrabold text-[#1b2b5b]">طريقة الدفع</th>
                        <td className="border border-slate-300 px-3 py-2 font-bold">{paymentLabels[paymentMethod]}</td>
                        <th className="w-[38mm] border border-slate-300 bg-slate-50 px-3 py-2 text-right font-extrabold text-[#1b2b5b]">البنك</th>
                        <td className="border border-slate-300 px-3 py-2 font-bold">{paymentMethod === 'cash' ? '—' : bankName || '—'}</td>
                    </tr>
                    <tr>
                        <th className="border border-slate-300 bg-slate-50 px-3 py-2 text-right font-extrabold text-[#1b2b5b]">{referenceLabel}</th>
                        <td className="border border-slate-300 px-3 py-2 font-bold" dir="ltr">{reference || '—'}</td>
                        <th className="border border-slate-300 bg-slate-50 px-3 py-2 text-right font-extrabold text-[#1b2b5b]">نوع السند</th>
                        <td className="border border-slate-300 px-3 py-2 font-bold">{title}</td>
                    </tr>
                    {visibleDetails.map(item => (
                        <tr key={item.label}>
                            <th className="border border-slate-300 bg-slate-50 px-3 py-2 text-right font-extrabold text-[#1b2b5b]">{item.label}</th>
                            <td colSpan={3} className="border border-slate-300 px-3 py-2 font-bold">{item.value}</td>
                        </tr>
                    ))}
                </tbody>
            </table>

            <div className="relative mt-8 grid grid-cols-3 gap-8 px-2 text-center">
                {signatures.map((signature, index) => (
                    <div key={signature} className="relative pt-10">
                        {index === 1 && showStamp && config.stamp && <img src={config.stamp} alt="ختم الشركة" className="absolute bottom-5 left-1/2 h-[34mm] w-[34mm] -translate-x-1/2 object-contain opacity-90 mix-blend-multiply" style={{ transform: 'translateX(-50%) rotate(-4deg)' }} />}
                        <div className="border-t-2 border-slate-300 pt-2 text-[11px] font-extrabold text-slate-600">{signature}</div>
                    </div>
                ))}
            </div>

            <footer className="mt-auto flex items-center justify-between gap-4 border-t-2 border-[#087474] pt-2 text-[10px] text-slate-600">
                <div><b className="text-[#1b2b5b]">جيلكو المالية | JEELCO Finance</b>{config.footerText ? ` — ${config.footerText}` : ''}</div>
                <div className="font-extrabold text-[#087474]">حلول هندسية للمصاعد مصممة لمشروعك</div>
                <div dir="ltr">{config.contactPhone}{config.website ? ` · ${config.website}` : ''}</div>
            </footer>
        </div>
    );
};
