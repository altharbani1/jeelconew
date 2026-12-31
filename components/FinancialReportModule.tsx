import React, { useState, useMemo } from 'react';
import { TrendingUp, TrendingDown, DollarSign, Printer, ChevronDown, ChevronUp, BarChart3, RefreshCw, ShoppingBag, Users, Wallet, Banknote, CreditCard } from 'lucide-react';
import { useSales } from '../contexts/SalesContext';
import { usePurchase } from '../contexts/PurchaseContext';
import { useProject } from '../contexts/ProjectContext';
import { useHR } from '../contexts/HRContext';
import { getPaidPayrollAmount, getPaidPayrollsInRange, sumPaidPayroll } from '../lib/hrIntegration';
import { getSalesInvoiceTotal } from '../lib/financialCalculations';
import { adjustedInvoiceAmounts, taxNotesPeriodEffect } from '../lib/taxNotes.mjs';
import { PurchaseModule } from './PurchaseModule';
import { CustomerModule } from './CustomerModule';
import { ReceiptModule } from './ReceiptModule';
import { ExpenseModule } from './ExpenseModule';

type Period = 'this_month' | 'last_month' | 'this_quarter' | 'this_year' | 'custom';
type ReportSection = 'summary' | 'purchases' | 'suppliers' | 'customers' | 'receipts' | 'expenses';

const fmt = (n: number) => n.toLocaleString('ar-SA', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

const StatCard: React.FC<{ label: string; value: number; sub?: string; color: string; icon: React.ReactNode; trend?: number }> = ({ label, value, sub, color, icon, trend }) => (
    <div className={`bg-white p-5 rounded-2xl border shadow-sm border-l-4 ${color}`}>
        <div className="flex justify-between items-start mb-3">
            <div className="p-2 rounded-xl bg-gray-50">{icon}</div>
            {trend !== undefined && (
                <span className={`text-xs font-bold px-2 py-1 rounded-full ${trend >= 0 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                    {trend >= 0 ? '▲' : '▼'} {Math.abs(trend).toFixed(1)}%
                </span>
            )}
        </div>
        <p className="text-xs font-bold text-gray-500 mb-1">{label}</p>
        <p className="text-2xl font-black text-gray-900">{fmt(value)}</p>
        {sub && <p className="text-xs text-gray-400 mt-1">{sub}</p>}
    </div>
);

export const FinancialReportModule: React.FC = () => {
    const { invoices: salesInvoices, receipts: salesReceipts, taxNotes } = useSales();
    const { purchaseInvoices, supplierPayments } = usePurchase();
    const { expenses } = useProject();
    const { hrPayrolls: payrolls } = useHR();

    const [period, setPeriod] = useState<Period>('this_month');
    const [customStart, setCustomStart] = useState('');
    const [customEnd, setCustomEnd] = useState('');
    const [expandedSection, setExpandedSection] = useState<string | null>(null);
    const [reportSection, setReportSection] = useState<ReportSection>('summary');

    // حساب نطاق التاريخ
    const { startDate, endDate } = useMemo(() => {
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth();

        switch (period) {
            case 'this_month':
                return { startDate: new Date(y, m, 1), endDate: new Date(y, m + 1, 0) };
            case 'last_month':
                return { startDate: new Date(y, m - 1, 1), endDate: new Date(y, m, 0) };
            case 'this_quarter': {
                const q = Math.floor(m / 3);
                return { startDate: new Date(y, q * 3, 1), endDate: new Date(y, q * 3 + 3, 0) };
            }
            case 'this_year':
                return { startDate: new Date(y, 0, 1), endDate: new Date(y, 11, 31) };
            case 'custom':
                return {
                    startDate: customStart ? new Date(customStart) : new Date(y, 0, 1),
                    endDate: customEnd ? new Date(customEnd) : now,
                };
            default:
                return { startDate: new Date(y, m, 1), endDate: new Date(y, m + 1, 0) };
        }
    }, [period, customStart, customEnd]);

    // Compare calendar dates (not UTC timestamps) so transactions on the
    // selected end date are included in Saudi/local time zones.
    const inRange = (dateStr: string) => {
        if (!dateStr) return false;
        const key = String(dateStr).slice(0, 10);
        const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const startKey = localKey(startDate);
        const endKey = localKey(endDate);
        return key >= startKey && key <= endKey;
    };

    // 1. الإيرادات — فواتير العملاء المدفوعة أو المستحقة في الفترة
    const revenueInvoices = salesInvoices.filter((inv: any) => inv.status !== 'cancelled' && inRange(inv.date));
    const taxNoteEffect = taxNotesPeriodEffect(taxNotes || [], inRange);
    const totalRevenue = revenueInvoices.reduce((s: number, inv: any) => s + getSalesInvoiceTotal(inv), 0)
        + taxNoteEffect.grandTotal;
    const outputVat = revenueInvoices.reduce(
        (s: number, inv: any) => s + adjustedInvoiceAmounts(inv, []).original.taxAmount, 0)
        + taxNoteEffect.taxAmount;
    // النقد المحصل فعلياً يعتمد على سندات القبض، بينما الإيراد المفوتر
    // يعتمد على الفواتير؛ إبقاؤهما منفصلين يمنع تضخيم الربح النقدي.
    const receiptsInPeriod = salesReceipts.filter((r: any) => inRange(r.date));
    const collectedRevenue = receiptsInPeriod.reduce((s: number, r: any) => s + (Number(r.amount) || 0), 0);
    const outstandingRevenue = revenueInvoices.reduce((s: number, inv: any) => s + adjustedInvoiceAmounts(inv, taxNotes || []).amountDue, 0);

    // 2. تكلفة المشتريات — فواتير الشراء في الفترة
    const purchasesInPeriod = purchaseInvoices.filter((inv: any) => inRange(inv.date) && inv.status !== 'draft');
    const totalPurchases = purchasesInPeriod.reduce((s: number, inv: any) => s + (inv.grandTotal || 0), 0);

    // 3. مصروفات التشغيل — من وحدة المصروفات
    const expensesInPeriod = expenses.filter((e: any) => inRange(e.date));
    const totalExpenses = expensesInPeriod.reduce((s: number, e: any) => s + (e.amount || 0), 0);

    // 4. الرواتب — المسيرات المدفوعة فعلياً في الفترة، بما فيها البدلات والعمولات والخصومات
    const paidPayrolls = getPaidPayrollsInRange(payrolls, startDate, endDate);
    const paidSalaries = sumPaidPayroll(paidPayrolls);

    // المجاميع
    const totalCosts = totalPurchases + totalExpenses + paidSalaries;
    const grossProfit = totalRevenue - totalPurchases;
    const operatingProfit = grossProfit - totalExpenses;
    const netProfit = operatingProfit - paidSalaries;
    const profitMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

    const periodLabels: Record<Period, string> = {
        this_month: 'هذا الشهر',
        last_month: 'الشهر الماضي',
        this_quarter: 'هذا الربع',
        this_year: 'هذه السنة',
        custom: 'فترة مخصصة',
    };

    const toggle = (s: string) => setExpandedSection(prev => prev === s ? null : s);

    const reportTabs: { id: ReportSection; label: string; icon: React.ReactNode }[] = [
        { id: 'summary', label: 'الملخص المالي', icon: <BarChart3 size={16} /> },
        { id: 'purchases', label: 'تقرير المشتريات', icon: <ShoppingBag size={16} /> },
        { id: 'suppliers', label: 'كشف المورد', icon: <CreditCard size={16} /> },
        { id: 'customers', label: 'كشف العميل', icon: <Users size={16} /> },
        { id: 'receipts', label: 'سندات القبض', icon: <Banknote size={16} /> },
        { id: 'expenses', label: 'المصاريف والصرف', icon: <Wallet size={16} /> },
    ];
    const reportNav = <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-2 mb-6 flex flex-wrap gap-2 print:hidden">{reportTabs.map(tab => <button key={tab.id} onClick={() => setReportSection(tab.id)} className={`px-4 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 transition-colors ${reportSection === tab.id ? 'bg-jilco-900 text-white shadow' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>{tab.icon}{tab.label}</button>)}</div>;

    if (reportSection !== 'summary') {
        return <div className="flex-1 bg-gray-100 p-8 overflow-auto h-full animate-fade-in"><div className="max-w-7xl mx-auto"><div className="mb-6"><h1 className="text-2xl font-bold text-jilco-900 flex items-center gap-2"><BarChart3 className="text-gold-500" /> مركز التقارير المالية</h1><p className="text-gray-500 text-sm mt-1">تقارير المبيعات والمشتريات والعملاء والموردين والسندات</p></div>{reportNav}{reportSection === 'purchases' && <PurchaseModule initialTab="reports" reportOnly />}{reportSection === 'suppliers' && <PurchaseModule initialTab="statement" reportOnly />}{reportSection === 'customers' && <CustomerModule statementOnly />}{reportSection === 'receipts' && <ReceiptModule initialView="statement" />}{reportSection === 'expenses' && <ExpenseModule initialView="report" />}</div></div>;
    }

    return (
        <div className="flex-1 bg-gray-100 p-8 overflow-auto h-full animate-fade-in print:bg-white print:p-0 print:overflow-visible print:h-auto print:block">
            <div className="max-w-6xl mx-auto print:max-w-none print:w-full">

                {/* Header */}
                <div className="flex flex-wrap gap-3 justify-between items-center mb-8 print:hidden">
                    <div>
                        <h1 className="text-2xl font-bold text-jilco-900 flex items-center gap-2">
                            <BarChart3 className="text-gold-500" /> التقارير المالية
                        </h1>
                        <p className="text-gray-500 text-sm mt-1">تقرير الأرباح والخسائر — {periodLabels[period]}</p>
                    </div>
                    <button onClick={() => window.print()} className="bg-jilco-900 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-800 shadow">
                        <Printer size={18} /> طباعة
                    </button>
                </div>

                {reportNav}

                {/* Period Selector */}
                <div className="bg-white rounded-xl border border-gray-200 p-4 mb-6 flex flex-wrap items-center gap-3 print:hidden shadow-sm">
                    <span className="text-xs font-bold text-gray-500 shrink-0">الفترة الزمنية:</span>
                    {(['this_month', 'last_month', 'this_quarter', 'this_year', 'custom'] as Period[]).map(p => (
                        <button
                            key={p}
                            onClick={() => setPeriod(p)}
                            className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${period === p ? 'bg-jilco-900 text-white shadow' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
                        >
                            {periodLabels[p]}
                        </button>
                    ))}
                    {period === 'custom' && (
                        <div className="flex items-center gap-2 mr-2">
                            <input type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} className="p-2 border rounded-lg text-xs font-bold" title="تاريخ البداية" />
                            <span className="text-gray-400">—</span>
                            <input type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} className="p-2 border rounded-lg text-xs font-bold" title="تاريخ النهاية" />
                        </div>
                    )}
                </div>

                {/* ===== PRINTABLE REPORT ===== */}
                <div id="pl-report" className="print-document space-y-6 print:space-y-0 print:block">

                    {/* Print Header */}
                    <div className="hidden print:flex justify-between items-center pb-4 border-b-2 border-jilco-900 mb-4">
                        <div>
                            <h1 className="text-xl font-black text-jilco-900">تقرير الأرباح والخسائر</h1>
                            <p className="text-xs text-gray-500">{periodLabels[period]} | طُبع: {new Date().toLocaleDateString('en-GB')}</p>
                        </div>
                        <div className="text-left">
                            <p className="text-xs font-bold text-gray-400">من {startDate.toLocaleDateString('en-GB')} إلى {endDate.toLocaleDateString('en-GB')}</p>
                        </div>
                    </div>

                    {/* KPI Cards */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 print:grid-cols-4">
                        <StatCard label="إجمالي الإيرادات" value={totalRevenue} sub="ريال سعودي" color="border-l-blue-500" icon={<TrendingUp size={20} className="text-blue-500" />} />
                        <StatCard label="إجمالي التكاليف" value={totalCosts} sub="ريال سعودي" color="border-l-red-500" icon={<TrendingDown size={20} className="text-red-500" />} />
                        <StatCard label="صافي الربح" value={netProfit} sub={`هامش الربح ${profitMargin.toFixed(1)}%`} color={netProfit >= 0 ? 'border-l-green-500' : 'border-l-red-600'} icon={<DollarSign size={20} className={netProfit >= 0 ? 'text-green-500' : 'text-red-600'} />} />
                        <StatCard label="الإيرادات المفوترة" value={totalRevenue} sub={`${revenueInvoices.length} فاتورة`} color="border-l-gold-500" icon={<RefreshCw size={20} className="text-gold-500" />} />
                        <StatCard label="المحصل فعلياً" value={collectedRevenue} sub={`${receiptsInPeriod.length} سند قبض`} color="border-l-emerald-500" icon={<TrendingUp size={20} className="text-emerald-500" />} />
                        <StatCard label="المستحق على العملاء" value={outstandingRevenue} sub="مفوترة غير محصلة" color="border-l-amber-500" icon={<DollarSign size={20} className="text-amber-500" />} />
                        <StatCard label="ضريبة المخرجات بعد الإشعارات" value={outputVat} sub={`${taxNoteEffect.notes.length} إشعار دائن/مدين في الفترة`} color="border-l-teal-500" icon={<TrendingUp size={20} className="text-teal-600" />} />
                    </div>

                    {/* P&L Statement Table */}
                    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-x-auto print:overflow-visible print:shadow-none print:border print:rounded-none">
                        <div className="px-6 py-4 bg-jilco-900 text-white flex justify-between items-center">
                            <h2 className="font-black text-lg">قائمة الأرباح والخسائر</h2>
                            <p className="text-xs text-gray-300">{startDate.toLocaleDateString('ar-SA')} — {endDate.toLocaleDateString('ar-SA')}</p>
                        </div>

                        <table className="w-full text-sm text-right">
                            <tbody className="divide-y divide-gray-100">

                                {/* الإيرادات */}
                                <tr className="bg-blue-50 cursor-pointer hover:bg-blue-100" onClick={() => toggle('revenue')}>
                                    <td className="p-4 font-black text-blue-900 flex items-center gap-2">
                                        {expandedSection === 'revenue' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                        الإيرادات
                                    </td>
                                    <td className="p-4 text-center font-black text-blue-900 font-mono">{fmt(totalRevenue)}</td>
                                    <td className="p-4 text-center text-xs text-blue-700">{revenueInvoices.length} فاتورة · {taxNoteEffect.notes.length} إشعار</td>
                                </tr>
                                {expandedSection === 'revenue' && revenueInvoices.slice(0, 10).map((inv: any) => (
                                    <tr key={inv.id} className="bg-blue-50/30 text-xs">
                                        <td className="pr-12 py-2 text-gray-600">فاتورة {inv.number} — {inv.customerName}</td>
                                        <td className="p-2 text-center font-mono text-gray-700">
                                            {fmt(getSalesInvoiceTotal(inv))}
                                        </td>
                                        <td className="p-2 text-center text-gray-400">{inv.date}</td>
                                    </tr>
                                ))}
                                {expandedSection === 'revenue' && taxNoteEffect.notes.slice(0, 10).map((note: any) => (
                                    <tr key={note.id} className="bg-teal-50/40 text-xs">
                                        <td className="pr-12 py-2 text-gray-600">{note.kind === 'credit' ? 'إشعار دائن' : 'إشعار مدين'} {note.number} — {note.customerName} — الفاتورة {note.originalInvoiceNumber}</td>
                                        <td className="p-2 text-center font-mono text-gray-700">{note.kind === 'credit' ? '(' : ''}{fmt(Number(note.grandTotal) || 0)}{note.kind === 'credit' ? ')' : ''}</td>
                                        <td className="p-2 text-center text-gray-400">{note.date}</td>
                                    </tr>
                                ))}
                                {expandedSection === 'revenue' && revenueInvoices.length > 10 && (
                                    <tr className="bg-blue-50/20"><td colSpan={3} className="pr-12 py-1 text-xs text-gray-400 italic">... و {revenueInvoices.length - 10} فاتورة أخرى</td></tr>
                                )}

                                {/* إجمالي مكسب */}
                                <tr className="bg-green-50 font-bold">
                                    <td className="p-4 text-green-900 pr-8">مجمل الربح (بعد خصم المشتريات)</td>
                                    <td className="p-4 text-center text-green-900 font-mono font-black">{fmt(grossProfit)}</td>
                                    <td className="p-4 text-center text-xs text-green-700">{totalRevenue > 0 ? ((grossProfit / totalRevenue) * 100).toFixed(1) : 0}%</td>
                                </tr>

                                {/* المشتريات */}
                                <tr className="bg-orange-50/50 cursor-pointer hover:bg-orange-100/50" onClick={() => toggle('purchases')}>
                                    <td className="p-4 font-bold text-orange-900 flex items-center gap-2">
                                        {expandedSection === 'purchases' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                        تكلفة المشتريات
                                    </td>
                                    <td className="p-4 text-center font-bold text-orange-900 font-mono">({fmt(totalPurchases)})</td>
                                    <td className="p-4 text-center text-xs text-orange-700">{purchasesInPeriod.length} فاتورة</td>
                                </tr>
                                {expandedSection === 'purchases' && purchasesInPeriod.slice(0, 10).map((inv: any) => (
                                    <tr key={inv.id} className="bg-orange-50/20 text-xs">
                                        <td className="pr-12 py-2 text-gray-600">فاتورة {inv.number}</td>
                                        <td className="p-2 text-center font-mono text-gray-700">({fmt(inv.grandTotal)})</td>
                                        <td className="p-2 text-center text-gray-400">{inv.date}</td>
                                    </tr>
                                ))}

                                {/* المصروفات التشغيلية */}
                                <tr className="bg-red-50/50 cursor-pointer hover:bg-red-100/50" onClick={() => toggle('expenses')}>
                                    <td className="p-4 font-bold text-red-900 flex items-center gap-2">
                                        {expandedSection === 'expenses' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                        المصروفات التشغيلية
                                    </td>
                                    <td className="p-4 text-center font-bold text-red-900 font-mono">({fmt(totalExpenses)})</td>
                                    <td className="p-4 text-center text-xs text-red-700">{expensesInPeriod.length} مصروف</td>
                                </tr>
                                {expandedSection === 'expenses' && expensesInPeriod.slice(0, 10).map((e: any) => (
                                    <tr key={e.id} className="bg-red-50/20 text-xs">
                                        <td className="pr-12 py-2 text-gray-600">{e.categoryName} — {e.description}</td>
                                        <td className="p-2 text-center font-mono text-gray-700">({fmt(e.amount)})</td>
                                        <td className="p-2 text-center text-gray-400">{e.date}</td>
                                    </tr>
                                ))}

                                {/* الرواتب */}
                                <tr className="bg-purple-50/50 cursor-pointer hover:bg-purple-100/50" onClick={() => toggle('salaries')}>
                                    <td className="p-4 font-bold text-purple-900 flex items-center gap-2">
                                        {expandedSection === 'salaries' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                        الرواتب والأجور
                                    </td>
                                    <td className="p-4 text-center font-bold text-purple-900 font-mono">({fmt(paidSalaries)})</td>
                                    <td className="p-4 text-center text-xs text-purple-700">{paidPayrolls.length} مسير له دفعات</td>
                                </tr>
                                {expandedSection === 'salaries' && paidPayrolls.map(payroll => (
                                    <tr key={payroll.id} className="bg-purple-50/20 text-xs">
                                        <td className="pr-12 py-2 text-gray-600">{payroll.employeeName} — {payroll.month}</td>
                                        <td className="p-2 text-center font-mono text-gray-700">({fmt(getPaidPayrollAmount(payroll))})</td>
                                        <td className="p-2 text-center text-gray-500">{payroll.status === 'partial' ? 'مصروف جزئيًا' : 'مصروف بالكامل'}</td>
                                    </tr>
                                ))}

                                {/* ربح التشغيل */}
                                <tr className="bg-teal-50 font-bold">
                                    <td className="p-4 text-teal-900 pr-8">ربح التشغيل (EBIT)</td>
                                    <td className={`p-4 text-center font-mono font-black ${operatingProfit >= 0 ? 'text-teal-900' : 'text-red-700'}`}>{operatingProfit < 0 ? '(' : ''}{fmt(Math.abs(operatingProfit))}{operatingProfit < 0 ? ')' : ''}</td>
                                    <td className="p-4 text-center text-xs text-teal-700">{totalRevenue > 0 ? ((operatingProfit / totalRevenue) * 100).toFixed(1) : 0}%</td>
                                </tr>

                                {/* صافي الربح */}
                                <tr className={`font-black text-base ${netProfit >= 0 ? 'bg-green-700' : 'bg-red-700'} text-white`}>
                                    <td className="p-5">صافي الربح / الخسارة</td>
                                    <td className="p-5 text-center font-mono text-xl">{netProfit < 0 ? '(' : ''}{fmt(Math.abs(netProfit))}{netProfit < 0 ? ')' : ''}</td>
                                    <td className="p-5 text-center text-sm opacity-80">هامش {profitMargin.toFixed(1)}%</td>
                                </tr>

                            </tbody>
                        </table>
                    </div>

                    {/* Summary bar */}
                    {totalRevenue > 0 && (
                        <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm print:hidden">
                            <p className="text-xs font-bold text-gray-500 mb-3">توزيع التكاليف من الإيرادات</p>
                            <div className="flex rounded-full overflow-hidden h-6 text-xs font-bold w-full">
                                <div className={`bg-orange-400 flex items-center justify-center text-white truncate px-1 shrink-0 ${totalPurchases > 0 ? `w-[${Math.round((totalPurchases / totalRevenue) * 100)}%]` : 'hidden'}`}>مشتريات</div>
                                <div className={`bg-red-400 flex items-center justify-center text-white truncate px-1 shrink-0 ${totalExpenses > 0 ? `w-[${Math.round((totalExpenses / totalRevenue) * 100)}%]` : 'hidden'}`}>مصروفات</div>
                                <div className={`bg-purple-400 flex items-center justify-center text-white truncate px-1 shrink-0 ${paidSalaries > 0 ? `w-[${Math.round((paidSalaries / totalRevenue) * 100)}%]` : 'hidden'}`}>رواتب</div>
                                <div className={`flex items-center justify-center text-white truncate px-1 shrink-0 ${netProfit >= 0 ? 'bg-green-500' : 'bg-gray-300'} ${Math.max(0, netProfit) > 0 ? `w-[${Math.round(Math.max(0, (netProfit / totalRevenue) * 100))}%]` : 'hidden'}`}>ربح</div>
                            </div>
                            <div className="flex gap-4 mt-2 flex-wrap">
                                <span className="text-xs text-gray-500 flex items-center gap-1"><span className="w-3 h-3 bg-orange-400 rounded-full inline-block"></span>مشتريات {fmt(totalPurchases)}</span>
                                <span className="text-xs text-gray-500 flex items-center gap-1"><span className="w-3 h-3 bg-red-400 rounded-full inline-block"></span>مصروفات {fmt(totalExpenses)}</span>
                                <span className="text-xs text-gray-500 flex items-center gap-1"><span className="w-3 h-3 bg-purple-400 rounded-full inline-block"></span>رواتب {fmt(paidSalaries)}</span>
                                <span className={`text-xs flex items-center gap-1 font-bold ${netProfit >= 0 ? 'text-green-700' : 'text-red-700'}`}><span className={`w-3 h-3 rounded-full inline-block ${netProfit >= 0 ? 'bg-green-500' : 'bg-red-500'}`}></span>صافي ربح {fmt(netProfit)}</span>
                            </div>
                        </div>
                    )}

                </div>
            </div>
        </div>
    );
};
