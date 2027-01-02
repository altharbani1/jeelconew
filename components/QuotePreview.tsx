
import React from 'react';
import { QuoteItem, QuoteDetails, CompanyConfig, TechnicalSpecs } from '../types.ts';
import { Phone, Mail, MapPin, ShieldCheck, Zap, CreditCard, Award, FileText, CheckCircle2, Star, Briefcase, Clock, Scale, ImageIcon } from 'lucide-react';
import { roundMoney } from '../lib/money.mjs';
import { isDisplayableAssetUrl } from '../lib/companyAssets.mjs';

// A logo/stamp that fails to load (expired signed URL) hides itself
// instead of leaving a broken-image icon in the printout. key={src}
// on the <img> remounts it when a fresh URL arrives, undoing the hide.
const hideBrokenImage = (e: React.SyntheticEvent<HTMLImageElement>) => {
    e.currentTarget.style.display = 'none';
};

interface QuotePreviewProps {
    items: QuoteItem[];
    details: QuoteDetails;
    techSpecs: TechnicalSpecs;
    config: CompanyConfig;
}

const formatMoney = (amount: number) => roundMoney(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const warrantyPeriod = (years: string) => {
    const value = String(years || '').trim();
    return value === '1' ? 'سنة واحدة' : value === '2' ? 'سنتان' : value ? `${value} سنوات` : 'غير محدد';
};

// --- SHARED HEADER COMPONENT ---
const QuoteHeader: React.FC<{ config: CompanyConfig }> = ({ config }) => (
    <header className="px-10 py-4 border-b-2 border-jilco-100 flex justify-between items-center bg-white min-h-[160px] relative shrink-0 print:min-h-0 print:px-4 print:py-2">
        <div className="w-1/3 text-right">
            <h1 className="text-2xl font-black text-jilco-900 mb-0.5">{config.headerTitle || 'جيلكو للمصاعد'}</h1>
            {config.commercialRegistration?.trim() && <p className="text-[9px] text-gray-500 font-bold border-r-2 border-brand-teal pr-2 leading-tight">سجل تجاري: {config.commercialRegistration}</p>}
            {config.taxNumber?.trim() && <p className="text-[9px] text-gray-500 font-bold border-r-2 border-brand-teal pr-2 leading-tight">الرقم الضريبي: {config.taxNumber}</p>}
        </div>
        <div className="w-1/3 flex justify-center">
            {isDisplayableAssetUrl(config.logo) ? (
                <img key={config.logo as string} src={config.logo as string} alt="شعار جيلكو" className="max-h-28 max-w-full w-auto object-contain print:max-h-16" onError={hideBrokenImage} />
            ) : null}
        </div>
        <div className="w-1/3 text-left flex flex-col items-start" dir="ltr">
            <h2 className="text-lg font-black text-jilco-900">{config.headerSubtitle || 'JILCO ELEVATORS CO.'}</h2>
            <div className="mt-3 space-y-1">
                {config.contactPhone?.trim() && <div className="flex items-center gap-2 text-[10px] font-black text-gray-700 bg-gray-50 px-2 py-1 rounded-l-full border-r-2 border-jilco-600">
                    <span>{config.contactPhone}</span>
                    <Phone size={10} className="text-jilco-600" />
                </div>}
                {config.contactEmail?.trim() && <div className="flex items-center gap-2 text-[10px] font-black text-gray-700 bg-gray-50 px-2 py-1 rounded-l-full border-r-2 border-brand-teal">
                    <span>{config.contactEmail}</span>
                    <Mail size={10} className="text-brand-teal" />
                </div>}
            </div>
        </div>
    </header>
);

// --- SHARED FOOTER COMPONENT ---
const QuoteFooter: React.FC<{ config: CompanyConfig }> = ({ config }) => {
    if (!config.footerText?.trim() && !config.website?.trim()) return null;
    return (
        <footer className="w-full bg-white shrink-0 mt-auto">
            <div className={`bg-jilco-900 text-white py-3 px-10 flex items-center text-[10px] font-bold h-[45px] ${config.website?.trim() && config.footerText?.trim() ? 'justify-between' : 'justify-center'}`}>
                {config.footerText?.trim() && <div className="flex items-center gap-2"><MapPin size={12} className="text-[#2dd4bf]" /><span>{config.footerText}</span></div>}
                {config.website?.trim() && <div className="flex items-center gap-2" dir="ltr"><FileText size={12} className="text-[#2dd4bf]" /><span>{config.website}</span></div>}
            </div>
        </footer>
    );
};

export const QuotePreview: React.FC<QuotePreviewProps> = ({ items, details, techSpecs, config }) => {
    const grossSubtotal = roundMoney(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0));
    const discountTotal = roundMoney(items.reduce((sum, item) => sum + (item.discount || 0), 0));
    const subtotal = roundMoney(grossSubtotal - discountTotal);
    const taxAmount = roundMoney(subtotal * 0.15);
    const grandTotal = roundMoney(subtotal + taxAmount);
    const grandTotalHalalas = Math.round(grandTotal * 100);
    let allocatedHalalas = 0;
    const paymentAmounts = details.paymentTerms.map((term, index) => {
        const halalas = index === details.paymentTerms.length - 1
            ? grandTotalHalalas - allocatedHalalas
            : Math.round(grandTotalHalalas * term.percentage / 100);
        allocatedHalalas += halalas;
        return halalas / 100;
    });
    const galleryImages = ([
        { key: 'cabin', label: 'تشطيب الكبينة الداخلي (Cabin Design)', alt: 'Cabin Design' },
        { key: 'buttons', label: 'أزرار الطلبات (Buttons)', alt: 'Buttons' },
        { key: 'doors', label: 'الأبواب والديكور (Doors)', alt: 'Doors Design' },
    ] as const).filter(image => Boolean(details.galleryImages?.[image.key]));
    const verifiedBankAccounts = (config.bankAccounts || []).filter(bank => bank.bankName?.trim() && /^SA\d{2}[A-Z0-9]{20}$/.test((bank.iban || '').replace(/[\s-]/g, '').toUpperCase()));

    const featuresList = (details.features || []).filter(feature => feature.trim() !== '');
    // Shared table header columns
    const TableHead = () => (
        <thead>
            <tr className="bg-jilco-900 text-white text-[11px] font-black uppercase">
                <th className="p-3 text-center w-12 whitespace-nowrap border-l border-white/10 rounded-tr-lg">#</th>
                <th className="p-3 text-right border-l border-white/10">اسم البند / التفاصيل الفنية</th>
                <th className="p-3 text-center w-24 whitespace-nowrap border-l border-white/10">سعر الوحدة (SAR)</th>
                <th className="p-3 text-center w-16 whitespace-nowrap border-l border-white/10">الكمية</th>
                <th className="p-3 text-center w-28 whitespace-nowrap rounded-tl-lg">الإجمالي (SAR)</th>
            </tr>
        </thead>
    );

    return (
        <div className="flex-1 bg-gray-200 p-8 overflow-auto flex flex-col items-center print:bg-white print:p-0 print:block">

            <div id="printable-area" className="quote-print-document print:w-full">

                <div className="quote-flow a4-page bg-white shadow-2xl mb-10 print:mb-0 mx-auto flex flex-col relative">
                            {(!details.status || details.status === 'draft') && <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"><span className="-rotate-12 rounded border-4 border-red-600/50 px-6 py-2 text-3xl font-black text-red-600/50">مسودة غير مرسلة</span></div>}
                            <div className="absolute inset-3 border-[6px] border-jilco-900 pointer-events-none z-0 print:hidden"></div>
                            <div className="absolute inset-[18px] border border-brand-teal pointer-events-none z-0 print:hidden"></div>
                            <div className="absolute inset-[24px] border border-gray-100 pointer-events-none z-0 print:hidden"></div>

                            <div className="relative z-10 flex flex-col flex-1 m-[28px] bg-white print:m-0">
                                <QuoteHeader config={config} />

                                <div className="px-10 py-6 flex-1 flex flex-col print:px-4 print:py-3 relative">

                                    {/* Title - show on first page only */}
                                        <div className="text-center mb-6 print:mb-3">
                                            <h2 className="text-xl font-black text-white bg-jilco-900 py-2.5 px-12 rounded-lg inline-block shadow-md border-b-4 border-brand-teal uppercase">عرض سعر توريد وتركيب مصعد</h2>
                                        </div>


                                    {/* Client Section - first page only */}
                                        <div className="grid grid-cols-2 gap-6 print:gap-3 mb-6 print:mb-3 bg-gray-50/80 p-5 print:p-3 rounded-xl border border-gray-100">
                                            <div className="text-right">
                                                <p className="text-[9px] font-black text-gray-400 mb-1 uppercase">اسم العميل / Customer Name</p>
                                                <p className="font-black text-xl print:text-base text-black mb-1 underline decoration-brand-teal decoration-4 underline-offset-8">
                                                    السادة / {details.customerName || 'المحترمين'}
                                                </p>
                                                {details.customerAddress?.trim() && <p className="text-xs font-bold text-gray-600 flex items-center gap-2 mt-3"><MapPin size={14} className="text-brand-teal" /> {details.customerAddress}</p>}
                                                {details.projectName?.trim() && <p className="text-xs font-bold text-gray-600 mt-2">المشروع: {details.projectName}</p>}
                                                {details.validity?.trim() && <p className="text-[10px] font-bold text-gray-600 mt-2">صلاحية العرض: {details.validity}{details.expiryDate ? ` · ينتهي في ${details.expiryDate}` : ''}</p>}
                                                {details.customerVatNumber?.trim() && <p className="text-[10px] font-bold text-gray-600 mt-1">الرقم الضريبي للعميل: {details.customerVatNumber}</p>}
                                            </div>
                                            <div className="text-left font-mono text-xs flex flex-col items-end justify-center" dir="ltr">
                                                <div className="space-y-1.5 w-full flex flex-col items-start pr-12">
                                                    <p className="bg-white px-4 py-1.5 rounded-lg shadow-sm border border-gray-200 min-w-[160px] flex justify-between gap-4">
                                                        <span className="text-gray-400 font-sans font-black text-[9px] uppercase">Date:</span>
                                                        <span className="font-black text-jilco-900">{details.date}</span>
                                                    </p>
                                                    <p className="bg-white px-4 py-1.5 rounded-lg shadow-sm border border-gray-200 min-w-[160px] flex justify-between gap-4">
                                                        <span className="text-gray-400 font-sans font-black text-[9px] uppercase">Ref:</span>
                                                        <span className="font-black text-jilco-900">{details.number}</span>
                                                    </p>
                                                </div>
                                            </div>
                                        </div>

                                    {/* Items Table */}
                                    <div className="flex-1">
                                        <table className="w-full border-collapse">
                                            <TableHead />
                                            <tbody>
                                                {items.map((item, idx) => (
                                                    <tr key={item.id} className="border-b border-gray-100 group">
                                                        <td className="p-3 text-center font-black text-black align-top bg-gray-50/30 whitespace-nowrap">{idx + 1}</td>
                                                        <td className="p-3">
                                                            <p className="font-black text-black text-base mb-2 flex items-center gap-2">
                                                                <div className="w-1.5 h-1.5 bg-brand-teal rounded-full"></div>
                                                                {item.description}
                                                            </p>
                                                            <div className="bg-gray-100 p-4 print:p-2 rounded-xl text-[13px] font-black text-black whitespace-pre-line leading-relaxed shadow-inner border border-gray-200">
                                                                {item.details}
                                                            </div>
                                                        </td>
                                                        <td className="p-3 text-center font-black text-base text-black align-top bg-gray-50/30 whitespace-nowrap">{formatMoney(item.unitPrice ?? 0)}</td>
                                                        <td className="p-3 text-center font-black text-base text-black align-top bg-gray-50/30 whitespace-nowrap">{item.quantity}</td>
                                                        <td className="p-3 text-center font-black text-lg text-black align-top whitespace-nowrap">{formatMoney(item.total)}{(item.discount || 0) > 0 && <span className="block text-[10px] font-bold text-red-700">خصم {formatMoney(item.discount || 0)}</span>}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>

                                    {/* Totals + Signature - LAST page only */}
                                        <>
                                            {/* Financials Totals */}
                                            <div className="jf-keep flex justify-end mt-6 print:mt-3 mb-4 print:mb-2 print:break-inside-avoid">
                                                <div className="w-80 print:w-64 bg-white p-5 rounded-2xl print:p-2.5 border-4 border-jilco-900 shadow-xl space-y-3 print:space-y-1.5 relative overflow-hidden">
                                                    <div className="absolute top-0 right-0 w-full h-1.5 bg-brand-teal"></div>
                                                    <div className="flex justify-between text-[10px] font-black text-gray-500 uppercase">
                                                        <span>قبل الخصم:</span>
                                                        <span className="font-mono text-black font-black"><span className="whitespace-nowrap">{formatMoney(grossSubtotal)}</span></span>
                                                    </div>
                                                    {discountTotal > 0 && <div className="flex justify-between text-[10px] font-black text-red-700 uppercase">
                                                        <span>الخصم:</span>
                                                        <span className="font-mono font-black"><span className="whitespace-nowrap">-{formatMoney(discountTotal)}</span></span>
                                                    </div>}
                                                    <div className="flex justify-between text-[10px] font-black text-gray-500 uppercase">
                                                        <span>قبل الضريبة:</span>
                                                        <span className="font-mono text-black font-black"><span className="whitespace-nowrap">{formatMoney(subtotal)}</span></span>
                                                    </div>
                                                    <div className="flex justify-between text-[10px] font-black text-gray-500 uppercase">
                                                        <span>ضريبة القيمة المضافة 15%:</span>
                                                        <span className="font-mono text-red-600 font-black"><span className="whitespace-nowrap">{formatMoney(taxAmount)}</span></span>
                                                    </div>
                                                    <div className="border-t-2 border-gray-100 pt-3 flex justify-between items-center">
                                                        <span className="font-black text-jilco-900 text-xs uppercase">Grand Total:</span>
                                                        <div className="text-left">
                                                            <span className="font-black text-black text-2xl font-mono whitespace-nowrap print:text-xl">{formatMoney(grandTotal)}</span>
                                                            <p className="text-[8px] text-brand-teal font-black text-center">SAR ريال سعودي</p>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Signature & Stamp Section */}
                                            <div className="jf-keep grid grid-cols-2 gap-16 print:gap-8 px-6 print:px-2 mt-auto pb-6 print:pb-2 relative print:break-inside-avoid">
                                                <div className="text-center relative">
                                                    <p className="font-black text-[9px] mb-12 print:mb-4 text-gray-400 uppercase tracking-[0.2em]">Authorized Signature</p>
                                                    <div className="border-b-2 border-jilco-900 mx-auto w-48 mb-2"></div>
                                                    <p className="font-black text-jilco-900 text-xs uppercase">{config.headerTitle || 'الشركة'}</p>
                                                    {isDisplayableAssetUrl(config.stamp) && (details.status === 'sent' || details.status === 'accepted') && (
                                                        <div className="absolute left-1/2 -translate-x-1/2 bottom-[30px] z-50 pointer-events-none">
                                                            <img key={config.stamp as string} src={config.stamp as string} alt="stamp" className="h-32 mx-auto mix-blend-multiply opacity-95 brightness-90 print:h-24" onError={hideBrokenImage} />
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="text-center">
                                                    <p className="font-black text-[9px] mb-12 print:mb-4 text-gray-400 uppercase tracking-[0.2em]">Customer Approval</p>
                                                    <div className="border-b-2 border-gray-200 mx-auto w-48 mb-2"></div>
                                                    <p className="font-black text-gray-400 text-xs uppercase">موافقة وتوقيع العميل</p>
                                                </div>
                                            </div>
                                        </>

                                    <QuoteFooter config={config} />
                                </div>
                            </div>
                        </div>


                {/* PAGE 2: TECHNICAL SPECIFICATIONS WITH ROYAL FRAME */}
                {Object.values(techSpecs).some(value => typeof value === 'string' && value.trim()) && <div className="quote-flow a4-page bg-white shadow-2xl mb-10 print:mb-0 mx-auto flex flex-col relative">

                    <div className="absolute inset-3 border-[6px] border-jilco-900 pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[18px] border border-brand-teal pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[24px] border border-gray-100 pointer-events-none z-0 print:hidden"></div>

                    <div className="relative z-10 flex flex-col flex-1 m-[28px] bg-white print:m-0">
                        <QuoteHeader config={config} />

                        <div className="px-10 py-6 flex-1 flex flex-col print:px-4 print:py-3">
                            <div className="flex items-center justify-between border-b-2 border-jilco-900 pb-4 print:pb-2 mb-6 print:mb-3">
                                <h3 className="text-xl font-black text-jilco-900 flex items-center gap-3 uppercase">
                                    <div className="w-10 h-10 bg-jilco-900 text-brand-teal flex items-center justify-center rounded-xl shadow-lg"><Zap size={20} /></div>
                                    جدول المواصفات الفنية المعتمدة
                                </h3>
                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em]">Technical Data</span>
                            </div>

                            <div className="grid grid-cols-1 border border-gray-200 rounded-2xl overflow-hidden shadow-sm mb-8 print:mb-3">
                                {[
                                    { label: 'نوع المصعد (Elevator Type)', value: techSpecs.elevatorType },
                                    { label: 'الحمولة (Capacity)', value: techSpecs.capacity },
                                    { label: 'السرعة (Speed)', value: techSpecs.speed },
                                    { label: 'الوقفات / الفتحات (Stops)', value: techSpecs.stops },
                                    { label: 'نظام الحركة (Drive System)', value: techSpecs.driveType },
                                    { label: 'لوحة التحكم (Control System)', value: techSpecs.controlSystem },
                                    { label: 'مصدر الكهرباء (Power Supply)', value: techSpecs.powerSupply },
                                    { label: 'تشطيب الكابينة (Cabin Finish)', value: techSpecs.cabin },
                                    { label: 'نظام الأبواب الداخلية (Internal Door System)', value: techSpecs.doors },
                                    { label: 'نظام الأبواب الخارجية (External Door System)', value: techSpecs.externalDoors },
                                    { label: 'غرفة الماكينة (Machine Room)', value: techSpecs.machineRoom },
                                    { label: 'السكك والمسارات (Rails)', value: techSpecs.rails },
                                    { label: 'الحبال والأسلاك (Ropes)', value: techSpecs.ropes },
                                    { label: 'أنظمة الأمان (Safety)', value: techSpecs.safety },
                                    { label: 'جهاز الطوارئ (Emergency)', value: techSpecs.emergency },
                                ].filter(row => row.value?.trim()).map((row, i) => (
                                    <div key={i} className={`flex border-b border-gray-100 last:border-0 ${i % 2 === 0 ? 'bg-gray-50/50' : 'bg-white'}`}>
                                        <div className="w-1/3 p-3.5 print:p-2 font-black text-[11px] text-jilco-700 bg-gray-100/30 border-l border-gray-100 uppercase">{row.label}</div>
                                        <div className="w-2/3 p-3.5 print:p-2 text-[13px] font-black text-black uppercase">{row.value}</div>
                                    </div>
                                ))}
                            </div>

                            <QuoteFooter config={config} />
                        </div>
                    </div>
                </div>}

                {/* PAGE 3: FEATURES PAGE (DYNAMIC) */}
                {featuresList.length > 0 && <div className="quote-flow a4-page bg-white shadow-2xl mb-10 print:mb-0 mx-auto flex flex-col relative">

                    <div className="absolute inset-3 border-[6px] border-jilco-900 pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[18px] border border-brand-teal pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[24px] border border-gray-100 pointer-events-none z-0 print:hidden"></div>

                    <div className="relative z-10 flex flex-col flex-1 m-[28px] bg-white print:m-0">
                        <QuoteHeader config={config} />

                        <div className="px-10 py-6 flex-1 flex flex-col print:px-4 print:py-3">
                            <div className="flex items-center justify-between border-b-2 border-jilco-900 pb-4 print:pb-2 mb-6 print:mb-3">
                                <h3 className="text-xl font-black text-jilco-900 flex items-center gap-3 uppercase">
                                    <div className="w-10 h-10 bg-jilco-900 text-brand-teal flex items-center justify-center rounded-xl shadow-lg"><Star size={20} /></div>
                                    مزايا المصعد الإضافية
                                </h3>
                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em]">Other Features</span>
                            </div>

                            <div className="flex-1">
                                <div className="grid grid-cols-2 gap-x-8 gap-y-0 text-sm">
                                    {featuresList.map((feature, idx) => (
                                        <div key={idx} className="flex items-start gap-2 py-2 border-b border-gray-100 last:border-0 break-inside-avoid">
                                            <div className="mt-1 text-brand-teal shrink-0"><CheckCircle2 size={14} /></div>
                                            <span className="font-bold text-gray-700 text-[11px] leading-relaxed">{feature}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <QuoteFooter config={config} />
                        </div>
                    </div>
                </div>}

                {/* PAGE 4: OBLIGATIONS AND PAYMENT (OPTIMIZED SPACING) */}
                <div className="quote-flow a4-page bg-white shadow-2xl mb-10 print:mb-0 mx-auto flex flex-col relative">

                    <div className="absolute inset-3 border-[6px] border-jilco-900 pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[18px] border border-brand-teal pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[24px] border border-gray-100 pointer-events-none z-0 print:hidden"></div>

                    <div className="relative z-10 flex flex-col flex-1 m-[28px] bg-white print:m-0">
                        <QuoteHeader config={config} />

                        <div className="px-10 py-4 flex-1 flex flex-col space-y-4 print:px-8 print:py-3 print:space-y-2">

                            {/* Header */}
                            <div className="flex items-center justify-between border-b-2 border-jilco-900 pb-3">
                                <h3 className="text-xl font-black text-jilco-900 flex items-center gap-3 uppercase">
                                    <div className="w-10 h-10 bg-jilco-900 text-brand-teal flex items-center justify-center rounded-xl shadow-lg"><Scale size={20} /></div>
                                    الالتزامات وطريقة الدفع
                                </h3>
                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em]">Obligations & Payment</span>
                            </div>

                            {/* Section 1: Payment Schedule Table */}
                            <div>
                                <h4 className="text-sm font-black text-jilco-800 mb-2 flex items-center gap-2 border-b border-gray-100 pb-1">
                                    <CreditCard size={14} /> جدول الدفعات المالية (Payment Schedule)
                                </h4>
                                <table className="w-full text-sm border-collapse border border-gray-200">
                                    <thead>
                                        <tr className="bg-jilco-50 text-jilco-900">
                                            <th className="border border-gray-200 p-1.5 text-center w-12">#</th>
                                            <th className="border border-gray-200 p-1.5 text-right">البيان (المرحلة)</th>
                                            <th className="border border-gray-200 p-1.5 text-center w-20">النسبة</th>
                                            <th className="border border-gray-200 p-1.5 text-center w-32">المبلغ (ر.س)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {details.paymentTerms.map((term, idx) => (
                                            <tr key={idx}>
                                                <td className="border border-gray-200 p-1.5 text-center font-bold">{idx + 1}</td>
                                                <td className="border border-gray-200 p-1.5 font-bold text-gray-700">{term.name}</td>
                                                <td className="border border-gray-200 p-1.5 text-center font-mono whitespace-nowrap">{term.percentage}%</td>
                                                <td className="border border-gray-200 p-1.5 text-center font-mono font-bold text-jilco-900 whitespace-nowrap">
                                                    {formatMoney(paymentAmounts[idx])}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot className="bg-gray-50 font-bold">
                                        <tr>
                                            <td colSpan={2} className="border border-gray-200 p-1.5 text-left pl-4">الإجمالي (شامل الضريبة)</td>
                                            <td className="border border-gray-200 p-1.5 text-center dir-ltr">{details.paymentTerms.reduce((s, t) => s + t.percentage, 0)}%</td>
                                            <td className="border border-gray-200 p-1.5 text-center font-mono whitespace-nowrap">{formatMoney(grandTotal)}</td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>

                            {/* Section 2: First Party Obligations */}
                            <div>
                                <h4 className="text-sm font-black text-jilco-800 mb-1.5 flex items-center gap-2 border-b border-gray-100 pb-1">
                                    <Briefcase size={14} /> إلتزامات الطرف الأول (First Party Obligations)
                                </h4>
                                <div className="text-[11px] font-bold text-gray-600 leading-loose whitespace-pre-wrap pr-2">
                                    {details.firstPartyObligations}
                                </div>
                            </div>

                            {/* Section 3: Second Party Obligations */}
                            <div>
                                <h4 className="text-sm font-black text-jilco-800 mb-1.5 flex items-center gap-2 border-b border-gray-100 pb-1">
                                    <Award size={14} /> إلتزامات الطرف الثاني (Second Party Obligations)
                                </h4>
                                <div className="text-[11px] font-bold text-gray-600 leading-loose whitespace-pre-wrap pr-2">
                                    {details.secondPartyObligations}
                                </div>
                            </div>

                            {/* Section 4: Duration */}
                            <div className="mt-auto bg-gray-50 p-3 rounded-xl border border-gray-200">
                                <h4 className="text-sm font-black text-jilco-800 mb-1 flex items-center gap-2">
                                    <Clock size={14} /> مدة تنفيذ الأعمال (Works Duration)
                                </h4>
                                <div className="text-xs font-bold text-gray-700 leading-relaxed">
                                    {details.worksDuration}
                                </div>
                            </div>

                            <QuoteFooter config={config} />
                        </div>
                    </div>
                </div>

                {/* PAGE 5: HANDOVER AND WARRANTY PAGE */}
                <div className="quote-flow a4-page bg-white shadow-2xl mb-10 print:mb-0 mx-auto flex flex-col relative">

                    <div className="absolute inset-3 border-[6px] border-jilco-900 pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[18px] border border-brand-teal pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[24px] border border-gray-100 pointer-events-none z-0 print:hidden"></div>

                    <div className="relative z-10 flex flex-col flex-1 m-[28px] bg-white print:m-0">
                        <QuoteHeader config={config} />

                        <div className="px-10 py-6 flex-1 flex flex-col print:px-4 print:py-3">
                            <div className="flex items-center justify-between border-b-2 border-jilco-900 pb-4 print:pb-2 mb-6 print:mb-3">
                                <h3 className="text-xl font-black text-jilco-900 flex items-center gap-3 uppercase">
                                    <div className="w-10 h-10 bg-jilco-900 text-brand-teal flex items-center justify-center rounded-xl shadow-lg"><ShieldCheck size={20} /></div>
                                    التسليم والضمان
                                </h3>
                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em]">Warranty & Handover</span>
                            </div>

                            <div className="flex-1 text-sm leading-8 text-justify font-medium text-gray-700 whitespace-pre-wrap px-4">
                                {details.handoverAndWarranty}
                            </div>

                            <QuoteFooter config={config} />
                        </div>
                    </div>
                </div>

                {/* PAGE 6: TERMS AND CONDITIONS WITH ROYAL FRAME */}
                <div className="quote-flow a4-page bg-white shadow-2xl mb-10 print:mb-0 mx-auto flex flex-col relative">

                    <div className="absolute inset-3 border-[6px] border-jilco-900 pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[18px] border border-brand-teal pointer-events-none z-0 print:hidden"></div>
                    <div className="absolute inset-[24px] border border-gray-100 pointer-events-none z-0 print:hidden"></div>

                    <div className="relative z-10 flex flex-col flex-1 m-[28px] bg-white print:m-0">
                        <QuoteHeader config={config} />

                        <div className="px-10 py-6 flex-1 flex flex-col print:px-4 print:py-3">
                            <div className="flex items-center justify-between border-b-2 border-jilco-900 pb-4 print:pb-2 mb-6 print:mb-3">
                                <h3 className="text-xl font-black text-jilco-900 flex items-center gap-3 uppercase">
                                    <div className="w-10 h-10 bg-jilco-900 text-brand-teal flex items-center justify-center rounded-xl shadow-lg"><FileText size={20} /></div>
                                    الشروط والأحكام العامة
                                </h3>
                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em]">Terms & Conditions</span>
                            </div>

                            <div className="flex-1 text-sm leading-8 text-justify font-medium text-gray-700 whitespace-pre-wrap px-4">
                                {details.termsAndConditions}
                            </div>

                            {/* Bottom Warranty & Bank Box */}
                            <div className="grid grid-cols-2 gap-8 mt-6 mb-2 border-t border-gray-100 pt-6">
                                <div className="bg-white border-2 border-jilco-900 rounded-2xl p-6 shadow-md relative overflow-hidden">
                                    <div className="absolute top-0 right-0 w-12 h-12 bg-jilco-900 text-brand-teal flex items-center justify-center rounded-bl-2xl">
                                        <ShieldCheck size={24} />
                                    </div>
                                    <h4 className="font-black text-jilco-900 text-sm mb-5 border-b-2 border-teal-100 pb-2 pr-10 uppercase">فترات الضمان المعتمدة</h4>
                                    <div className="space-y-4">
                                        <div className="flex justify-between items-center text-xs font-black">
                                            <span className="text-gray-500 uppercase">ضمان الأعمال والتركيب:</span>
                                            <span className="text-black bg-gray-100 px-3 py-1 rounded-lg border border-gray-200">{warrantyPeriod(details.warrantyInstallation)}</span>
                                        </div>
                                        <div className="flex justify-between items-center text-xs font-black">
                                            <span className="text-gray-500 uppercase">ضمان الماكينة:</span>
                                            <span className="text-black bg-gray-100 px-3 py-1 rounded-lg border border-gray-200">{warrantyPeriod(details.warrantyMotor)}</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-white border-2 border-brand-teal rounded-2xl p-6 shadow-md relative overflow-hidden">
                                    <div className="absolute top-0 left-0 w-12 h-12 bg-brand-teal text-white flex items-center justify-center rounded-br-2xl">
                                        <CreditCard size={24} />
                                    </div>
                                    <h4 className="font-black text-[#065f5f] text-sm mb-5 border-b-2 border-teal-100 pb-2 pl-10 text-left uppercase" dir="ltr">Bank Information</h4>
                                    <div className="space-y-3" dir="ltr">
                                        {verifiedBankAccounts.length > 0 ? (
                                            verifiedBankAccounts.slice(0, 2).map((bank, idx) => (
                                                <div key={idx} className="text-left bg-teal-50 p-2.5 rounded-xl border border-teal-100">
                                                    <p className="text-[10px] font-black text-jilco-900 mb-0.5">{bank.bankName}</p>
                                                    <p className="text-[12px] font-mono font-black text-black">IBAN: {(bank.iban || '').replace(/[\s-]/g, '').toUpperCase().match(/.{1,4}/g)?.join(' ')}</p>
                                                </div>
                                            ))
                                        ) : (
                                            <p className="text-xs text-gray-400 italic py-4">Banking details available upon official request.</p>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className="mt-auto pt-8 pb-4">
                                <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl text-center">
                                    <p className="text-xs text-gray-500 font-bold mb-2">بموجب التوقيع أدناه، يقر العميل بالموافقة على كافة المواصفات المالية والفنية والشروط المذكورة أعلاه.</p>
                                    <div className="flex justify-center gap-16 mt-8">
                                        <div className="text-center w-48">
                                            <div className="border-b-2 border-gray-300 mb-2 h-12"></div>
                                            <p className="text-[10px] font-black text-jilco-900 uppercase">توقيع العميل</p>
                                        </div>
                                        <div className="text-center w-48">
                                            <div className="border-b-2 border-gray-300 mb-2 h-12"></div>
                                            <p className="text-[10px] font-black text-jilco-900 uppercase">الختم والتصديق</p>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <QuoteFooter config={config} />
                        </div>
                    </div>
                </div>

                {/* PAGE 7: OPTIONAL GALLERY PAGE WITH ROYAL FRAME */}
                {details.showGallery && galleryImages.length > 0 && (
                    <div className="quote-flow a4-page bg-white shadow-2xl print:shadow-none mx-auto flex flex-col relative">
                        <div className="absolute inset-3 border-[6px] border-jilco-900 pointer-events-none z-0 print:hidden"></div>
                        <div className="absolute inset-[18px] border border-brand-teal pointer-events-none z-0 print:hidden"></div>
                        <div className="absolute inset-[24px] border border-gray-100 pointer-events-none z-0 print:hidden"></div>

                        <div className="relative z-10 flex flex-col flex-1 m-[28px] bg-white print:m-0">
                            <QuoteHeader config={config} />

                            <div className="px-10 py-6 flex-1 flex flex-col print:px-4 print:py-3">
                                <div className="flex items-center justify-between border-b-2 border-jilco-900 pb-4 print:pb-2 mb-6 print:mb-3">
                                    <h3 className="text-xl font-black text-jilco-900 flex items-center gap-3 uppercase">
                                        <div className="w-10 h-10 bg-jilco-900 text-brand-teal flex items-center justify-center rounded-xl shadow-lg"><ImageIcon size={20} /></div>
                                        صور توضيحية للمواصفات المختارة
                                    </h3>
                                    <span className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em]">Product Gallery</span>
                                </div>

                                <div className="flex-1 space-y-6">
                                    <div className="grid grid-cols-1 gap-6">
                                        {galleryImages.map(image => (
                                            <div key={image.key} className="space-y-2">
                                                <h4 className="text-sm font-black text-jilco-800 border-r-4 border-brand-teal pr-3">{image.label}</h4>
                                                <div className="h-64 bg-gray-50 border border-gray-200 rounded-xl overflow-hidden flex items-center justify-center">
                                                    <img src={details.galleryImages?.[image.key]} className="w-full h-full object-contain" alt={image.alt} />
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                    <p className="text-[10px] text-gray-400 text-center font-bold mt-10">* الصور المرفقة هي صور تقريبية للمواصفات المختارة وقد تختلف قليلاً في الواقع.</p>
                                </div>

                                <QuoteFooter config={config} />
                            </div>
                        </div>
                    </div>
                )}

            </div>
        </div>
    );
};
