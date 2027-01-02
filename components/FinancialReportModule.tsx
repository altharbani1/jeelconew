import React, { useEffect, useMemo, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import {
  Banknote, BarChart3, ChevronDown, ChevronUp, CreditCard, Printer,
  ShoppingBag, Users, Wallet,
} from 'lucide-react';
import { useData } from '../contexts/DataContext';
import { useHR } from '../contexts/HRContext';
import { useProject } from '../contexts/ProjectContext';
import { usePurchase } from '../contexts/PurchaseContext';
import { useSales } from '../contexts/SalesContext';
import { useSubcontract } from '../contexts/SubcontractContext';
import { computeOperatingResult, vatPeriodReport } from '../lib/governance.mjs';
import { getPaidPayrollAmount, getPaidPayrollsInRange, sumPaidPayroll } from '../lib/hrIntegration';
import { getSalesInvoiceTotal } from '../lib/financialCalculations';
import { formatInvoiceMoney } from '../lib/invoiceCalculations.mjs';
import { adjustedInvoiceAmounts, taxNotesPeriodEffect } from '../lib/taxNotes.mjs';
import { CustomerModule } from './CustomerModule';
import { ExpenseModule } from './ExpenseModule';
import { PurchaseModule } from './PurchaseModule';
import { ReceiptModule } from './ReceiptModule';
import {
  VoucherStats, voucherBtnClass, voucherBtnNavyClass, voucherFontStyle,
  voucherInputClass, voucherLabelClass, voucherSectionClass, voucherSectionTitleClass,
  voucherTdClass, voucherThClass,
} from './VoucherPrint.tsx';

type Period = 'this_month' | 'last_month' | 'this_quarter' | 'this_year' | 'custom';
type ReportSection = 'summary' | 'purchases' | 'suppliers' | 'customers' | 'receipts' | 'expenses';
type DetailSection = 'revenue' | 'purchases' | 'expenses' | 'salaries';

const fmt = (value: number) => formatInvoiceMoney(value);
const signed = (value: number) => value < 0 ? `(${fmt(Math.abs(value))})` : fmt(value);
const percent = (part: number, whole: number) => whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '—';
const localKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const FinancialReportModule: React.FC = () => {
  const { config } = useData();
  const { invoices: salesInvoices, receipts: salesReceipts, taxNotes } = useSales();
  const { purchaseInvoices, suppliers } = usePurchase();
  const { expenses } = useProject();
  const { hrPayrolls: payrolls } = useHR();
  const { subcontracts } = useSubcontract();

  const [period, setPeriod] = useState<Period>('this_month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [expanded, setExpanded] = useState<Record<DetailSection, boolean>>({
    revenue: true, purchases: false, expenses: false, salaries: false,
  });
  const [showAllDetails, setShowAllDetails] = useState(false);
  const [detailSearch, setDetailSearch] = useState('');
  const [reportSection, setReportSection] = useState<ReportSection>('summary');
  const [printWhenReady, setPrintWhenReady] = useState(false);

  const customInvalid = period === 'custom' && (!customStart || !customEnd || customStart > customEnd);

  const { startDate, endDate } = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    switch (period) {
      case 'last_month': return { startDate: new Date(y, m - 1, 1), endDate: new Date(y, m, 0) };
      case 'this_quarter': {
        const q = Math.floor(m / 3);
        return { startDate: new Date(y, q * 3, 1), endDate: new Date(y, q * 3 + 3, 0) };
      }
      case 'this_year': return { startDate: new Date(y, 0, 1), endDate: new Date(y, 11, 31) };
      case 'custom': return {
        startDate: customStart ? new Date(`${customStart}T00:00:00`) : new Date(y, 0, 1),
        endDate: customEnd ? new Date(`${customEnd}T00:00:00`) : now,
      };
      default: return { startDate: new Date(y, m, 1), endDate: new Date(y, m + 1, 0) };
    }
  }, [period, customStart, customEnd]);

  // Compare calendar dates (not UTC timestamps) so transactions on the
  // selected end date are included in Saudi/local time zones.
  const inRange = (dateStr: string) => {
    if (!dateStr) return false;
    const key = String(dateStr).slice(0, 10);
    return key >= localKey(startDate) && key <= localKey(endDate);
  };

  // الإيرادات المفوترة من الفواتير والإشعارات؛ المحصل النقدي من سندات القبض منفصل.
  const revenueInvoices = (salesInvoices || []).filter(
    (inv: any) => inv.status !== 'cancelled' && inRange(inv.date),
  );
  const taxNoteEffect = taxNotesPeriodEffect(taxNotes || [], inRange);
  const totalRevenue = revenueInvoices.reduce(
    (sum: number, inv: any) => sum + getSalesInvoiceTotal(inv), 0,
  ) + taxNoteEffect.grandTotal;
  const outputVat = revenueInvoices.reduce(
    (sum: number, inv: any) => sum + adjustedInvoiceAmounts(inv, []).original.taxAmount, 0,
  ) + taxNoteEffect.taxAmount;
  const receiptsInPeriod = (salesReceipts || []).filter((r: any) => inRange(r.date));
  const collectedRevenue = receiptsInPeriod.reduce(
    (sum: number, r: any) => sum + (Number(r.amount) || 0), 0,
  );
  const outstandingRevenue = revenueInvoices.reduce(
    (sum: number, inv: any) => sum + adjustedInvoiceAmounts(inv, taxNotes || []).amountDue, 0,
  );

  const purchasesInPeriod = (purchaseInvoices || []).filter(
    (inv: any) => inRange(inv.date) && inv.status !== 'draft',
  );
  const totalPurchases = purchasesInPeriod.reduce(
    (sum: number, inv: any) => sum + (Number(inv.grandTotal) || 0), 0,
  );
  // Draft purchase invoices are not a cost until approved, but hiding
  // them made the report read "تكلفة المشتريات 0" beside a saved 115
  // draft. Disclose them on their own line instead of counting them.
  const draftPurchasesInPeriod = (purchaseInvoices || []).filter(
    (inv: any) => inRange(inv.date) && inv.status === 'draft',
  );
  const draftPurchasesTotal = draftPurchasesInPeriod.reduce(
    (sum: number, inv: any) => sum + (Number(inv.grandTotal) || 0), 0,
  );
  const supplierName = (invoice: any) =>
    (suppliers || []).find((s: any) => s.id === invoice.supplierId)?.name || invoice.supplierName || '—';

  // سندات الصرف التشغيلية فقط؛ المشتريات والرواتب بندا تكلفة منفصلان لمنع الازدواج.
  const expensesInPeriod = (expenses || []).filter((e: any) => inRange(e.date));
  const totalExpenses = expensesInPeriod.reduce(
    (sum: number, e: any) => sum + (Number(e.amount) || 0), 0,
  );
  const paidPayrolls = getPaidPayrollsInRange(payrolls, startDate, endDate);
  const paidSalaries = sumPaidPayroll(paidPayrolls);

  // Legacy cash view, renamed honestly (A-04): VAT-inclusive, paid
  // salaries only, no subcontract cost. It is NOT net profit.
  const totalCosts = totalPurchases + totalExpenses + paidSalaries;
  const grossProfit = totalRevenue - totalPurchases;
  const operatingProfit = grossProfit - totalExpenses;
  const cashSurplus = operatingProfit - paidSalaries;
  const netProfit = cashSurplus;
  const profitMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

  // Corrected operating result (A-04): before VAT, accrual salaries,
  // certified subcontract work included.
  const subcontractCertificates = (subcontracts || []).flatMap((sc: any) =>
    (Array.isArray(sc.payments) ? sc.payments : [])
      .filter((pay: any) => pay && ['approved', 'paid'].includes(pay.status) && !pay.archived
        && inRange(pay.dueDate || pay.date || sc.date))
      .map((pay: any) => ({ ...pay, subcontractorName: sc.subcontractorName })));
  const accruedPayrolls = (payrolls || []).filter((payroll: any) =>
    payroll.month && inRange(`${payroll.month}-01`)
    && ['pending', 'approved', 'partial', 'paid'].includes(payroll.status));
  const operating = computeOperatingResult({
    revenueBeforeVat: totalRevenue - outputVat,
    purchasesBeforeVat: purchasesInPeriod.reduce((sum: number, inv: any) =>
      sum + (Number(inv.grandTotal) || 0) - (Number(inv.recoverableTaxAmount ?? inv.taxAmount) || 0), 0),
    subcontractCertified: subcontractCertificates.reduce((sum: number, pay: any) =>
      sum + (Number(pay.grossWorkValue || pay.amount) || 0), 0),
    expensesBeforeVat: expensesInPeriod.reduce((sum: number, e: any) =>
      sum + (Number(e.amount) || 0) - (Number(e.recoverableTaxAmount ?? e.taxAmount) || 0), 0),
    accruedSalaries: accruedPayrolls.reduce((sum: number, payroll: any) =>
      sum + (Number(payroll.netSalary) || 0), 0),
    employerGosi: accruedPayrolls.reduce((sum: number, payroll: any) =>
      sum + (Number(payroll.employerGosiAmount) || 0), 0),
  });
  // One VAT period report (A-07): output - input = net payable.
  const vatReport = vatPeriodReport({
    outputVat: outputVat - taxNoteEffect.taxAmount,
    taxNoteVat: taxNoteEffect.taxAmount,
    purchases: purchasesInPeriod,
    subcontractCertificates,
    expenses: expensesInPeriod,
  });

  const periodLabels: Record<Period, string> = {
    this_month: 'هذا الشهر', last_month: 'الشهر الماضي', this_quarter: 'هذا الربع',
    this_year: 'هذه السنة', custom: 'فترة مخصصة',
  };
  const rangeLabel = `${localKey(startDate)} ← ${localKey(endDate)}`;

  useEffect(() => {
    if (!printWhenReady || reportSection !== 'summary') return;
    const timer = window.setTimeout(() => {
      setPrintWhenReady(false);
      void printDocument();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [printWhenReady, reportSection, expanded, showAllDetails]);

  const handlePrint = () => {
    if (customInvalid) return;
    // A printed/PDF report must not silently omit collapsed or truncated rows.
    setExpanded({ revenue: true, purchases: true, expenses: true, salaries: true });
    setShowAllDetails(true);
    setDetailSearch('');
    setPrintWhenReady(true);
  };

  const query = detailSearch.trim().toLowerCase();
  const matches = (...values: unknown[]) => !query
    || values.some(value => String(value || '').toLowerCase().includes(query));
  type DetailRow = { key: string; label: string; amount: string; note: string };
  const visible = (rows: DetailRow[]): DetailRow[] => showAllDetails || query ? rows : rows.slice(0, 10);
  const hiddenCount = (total: number, shown: number) => Math.max(0, total - shown);

  const reportTabs: Array<{ id: ReportSection; label: string; icon: React.ReactNode }> = [
    { id: 'summary', label: 'الملخص المالي', icon: <BarChart3 size={15} /> },
    { id: 'purchases', label: 'تقرير المشتريات', icon: <ShoppingBag size={15} /> },
    { id: 'suppliers', label: 'كشف المورد', icon: <CreditCard size={15} /> },
    { id: 'customers', label: 'كشف العميل', icon: <Users size={15} /> },
    { id: 'receipts', label: 'سندات القبض', icon: <Banknote size={15} /> },
    { id: 'expenses', label: 'المصاريف والصرف', icon: <Wallet size={15} /> },
  ];
  const reportNav = (
    <nav aria-label="أقسام التقارير المالية" className="no-print flex flex-wrap gap-1.5">
      {reportTabs.map(tab => (
        <button
          key={tab.id}
          type="button"
          aria-pressed={reportSection === tab.id}
          onClick={() => setReportSection(tab.id)}
          className={`inline-flex min-h-10 items-center gap-1.5 rounded border px-3 py-1.5 text-[13px] font-extrabold transition sm:min-h-8 ${reportSection === tab.id ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}
        >
          {tab.icon}{tab.label}
        </button>
      ))}
    </nav>
  );
  const shell = (children: React.ReactNode) => (
    <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
      <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
        <div className="min-w-0">
          <h1 className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy">
            <BarChart3 size={17} className="text-brand-teal" />مركز التقارير المالية
          </h1>
          <p className="m-0 text-xs font-bold text-slate-500">الأرباح والخسائر والمشتريات وكشوف العملاء والموردين والسندات</p>
        </div>
        {reportSection === 'summary' && (
          <button type="button" onClick={handlePrint} disabled={customInvalid} title={customInvalid ? 'صحح الفترة المخصصة أولًا' : 'طباعة التقرير كامل التفاصيل'} className={`${voucherBtnNavyClass} ms-auto`}>
            <Printer size={15} />طباعة / PDF
          </button>
        )}
      </header>
      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 [&>*]:min-w-0 print:p-0">
        {reportNav}
        {children}
      </div>
    </div>
  );

  if (reportSection !== 'summary') {
    return shell(
      <>
        {reportSection === 'purchases' && <PurchaseModule initialTab="reports" reportOnly />}
        {reportSection === 'suppliers' && <PurchaseModule initialTab="statement" reportOnly />}
        {reportSection === 'customers' && <CustomerModule statementOnly />}
        {reportSection === 'receipts' && <ReceiptModule initialView="statement" />}
        {reportSection === 'expenses' && <ExpenseModule initialView="report" />}
      </>,
    );
  }

  const sectionRow = (
    section: DetailSection, label: string, amount: string, note: string, tone: string,
  ) => (
    <tr className={tone}>
      <td className="border-b border-slate-200 px-2 py-2">
        <button
          type="button"
          aria-expanded={expanded[section]}
          onClick={() => setExpanded(prev => ({ ...prev, [section]: !prev[section] }))}
          className="no-print-button flex w-full items-center gap-1.5 text-right font-black text-brand-navy"
        >
          <span className="no-print">{expanded[section] ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</span>
          {label}
        </button>
      </td>
      <td dir="ltr" className="border-b border-slate-200 px-2 py-2 text-right font-black tabular-nums">{amount}</td>
      <td className="border-b border-slate-200 px-2 py-2 text-xs font-bold text-slate-600">{note}</td>
    </tr>
  );
  const detailRow = (key: string, label: string, amount: string, note: string) => (
    <tr key={key} className="text-xs hover:bg-slate-50">
      <td className={`${voucherTdClass} max-w-[420px] truncate ps-7 print:max-w-none print:overflow-visible print:whitespace-normal print:ps-2 print:text-[10px] print:leading-4`}>{label}</td>
      <td dir="ltr" className={`${voucherTdClass} text-right font-bold tabular-nums`}>{amount}</td>
      <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums text-slate-500`}>{note}</td>
    </tr>
  );
  const moreRow = (count: number, noun: string) => count > 0 && (
    <tr><td colSpan={3} className="border-b border-slate-200 px-2 py-1.5 ps-7 text-xs font-bold text-slate-500">
      … و{count} {noun} أخرى — فعّل «عرض كل التفاصيل» أو اطبع التقرير لعرضها كلها.
    </td></tr>
  );
  const emptyDetail = (text: string) => (
    <tr><td colSpan={3} className="border-b border-slate-200 px-2 py-4 text-center text-xs font-bold text-slate-500">{text}</td></tr>
  );

  const revenueRows = [
    ...revenueInvoices
      .filter((inv: any) => matches(inv.number, inv.customerName))
      .map((inv: any) => ({
        key: `inv-${inv.id || inv.number}`,
        label: `فاتورة ${inv.number || '—'} — ${inv.customerName || '—'}`,
        amount: fmt(getSalesInvoiceTotal(inv)), note: String(inv.date || '').slice(0, 10),
      })),
    ...taxNoteEffect.notes
      .filter((note: any) => matches(note.number, note.customerName, note.originalInvoiceNumber))
      .map((note: any) => ({
        key: `note-${note.id}`,
        label: `${note.kind === 'credit' ? 'إشعار دائن' : 'إشعار مدين'} ${note.number || '—'} — ${note.customerName || '—'} — الفاتورة ${note.originalInvoiceNumber || '—'}`,
        amount: signed((note.kind === 'credit' ? -1 : 1) * (Number(note.grandTotal) || 0)),
        note: String(note.date || '').slice(0, 10),
      })),
  ];
  const purchaseRows = purchasesInPeriod
    .filter((inv: any) => matches(inv.number, supplierName(inv)))
    .map((inv: any) => ({
      key: `pur-${inv.id || inv.number}`,
      label: `فاتورة شراء ${inv.number || '—'} — ${supplierName(inv)}`,
      amount: `(${fmt(Number(inv.grandTotal) || 0)})`, note: String(inv.date || '').slice(0, 10),
    }));
  const expenseRows = expensesInPeriod
    .filter((e: any) => matches(e.number, e.categoryName, e.description, e.paidTo))
    .map((e: any) => ({
      key: `exp-${e.id}`,
      label: `${e.categoryName || 'مصروف'} — ${e.description || e.paidTo || '—'}`,
      amount: `(${fmt(Number(e.amount) || 0)})`, note: String(e.date || '').slice(0, 10),
    }));
  const salaryRows = paidPayrolls
    .filter(payroll => matches(payroll.employeeName, payroll.month))
    .map(payroll => ({
      key: `pay-${payroll.id}`,
      label: `${payroll.employeeName || '—'} — ${payroll.month || '—'}`,
      amount: `(${fmt(getPaidPayrollAmount(payroll))})`,
      note: payroll.status === 'partial' ? 'مصروف جزئيًا' : 'مصروف بالكامل',
    }));

  const barBase = Math.max(totalRevenue, totalCosts, 1);
  const barSegments = [
    { label: 'مشتريات', value: totalPurchases, className: 'bg-orange-400' },
    { label: 'مصروفات', value: totalExpenses, className: 'bg-red-400' },
    { label: 'رواتب', value: paidSalaries, className: 'bg-purple-400' },
    { label: 'فائض نقدي', value: Math.max(0, netProfit), className: 'bg-brand-teal' },
  ].filter(segment => segment.value > 0);

  return shell(
    <>
      <section className={`${voucherSectionClass} no-print`}>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <span className={voucherLabelClass}>الفترة الزمنية</span>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(periodLabels) as Period[]).map(key => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={period === key}
                  onClick={() => setPeriod(key)}
                  className={`min-h-10 rounded border px-3 py-1.5 font-extrabold transition sm:min-h-8 ${period === key ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  {periodLabels[key]}
                </button>
              ))}
            </div>
          </div>
          {period === 'custom' && (
            <>
              <div>
                <label className={voucherLabelClass} htmlFor="report-from">من تاريخ</label>
                <input id="report-from" type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} className={voucherInputClass} />
              </div>
              <div>
                <label className={voucherLabelClass} htmlFor="report-to">إلى تاريخ</label>
                <input id="report-to" type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} className={voucherInputClass} />
              </div>
            </>
          )}
          <div className="min-w-[200px] flex-1">
            <label className={voucherLabelClass} htmlFor="report-search">بحث في تفاصيل القائمة</label>
            <input id="report-search" type="search" value={detailSearch} onChange={e => setDetailSearch(e.target.value)} placeholder="فاتورة، عميل، مورد، مصروف أو موظف…" className={voucherInputClass} />
          </div>
          <button type="button" aria-pressed={showAllDetails} onClick={() => setShowAllDetails(prev => !prev)} className={voucherBtnClass}>
            {showAllDetails ? 'عرض أول ١٠ من كل بند' : 'عرض كل التفاصيل'}
          </button>
        </div>
        {period === 'this_month' && (
          <p role="status" className="mb-0 mt-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900">
            التقرير يعرض الشهر الحالي فقط (<b dir="ltr" className="tabular-nums">{rangeLabel}</b>)؛
            أصفار أول الشهر لا تعني ضياع بيانات — اختر «الشهر الماضي» أو «هذا العام» لعرض ما قبلها.
          </p>
        )}
        {customInvalid && (
          <p role="alert" className="mb-0 mt-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900">
            اختر تاريخي بداية ونهاية صحيحين (البداية قبل النهاية)؛ الطباعة معطلة حتى تصحح الفترة.
          </p>
        )}
      </section>

      <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className="jf-print-doc space-y-3 [&>*]:min-w-0 rounded-md border border-slate-300 bg-white p-3 text-brand-ink print:border-0 print:p-0 print:[&_td]:py-1 print:[&_th]:py-1">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
          <div className="flex min-w-0 items-center gap-3">
            {config?.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1 print:h-8" />}
            <div className="min-w-0">
              <b className="block break-words text-[17px] font-black">{config?.headerTitle || 'جيلكو للمصاعد'}</b>
              <div className="text-[11px] font-bold text-brand-navy-soft">جيلكو المالية | JEELCO Finance — تقرير الأرباح والخسائر</div>
            </div>
          </div>
          <div className="text-left text-[11px] font-bold text-brand-navy-soft">
            <div>{periodLabels[period]}</div>
            <b dir="ltr" className="text-[12px] tabular-nums text-white">{rangeLabel}</b>
            <div>طُبع: <span dir="ltr">{new Date().toLocaleDateString('en-GB')}</span></div>
          </div>
        </header>

        <div className="[&>div]:print:grid-cols-4"><VoucherStats items={[
          { label: `إجمالي الإيرادات (${revenueInvoices.length} فاتورة)`, value: `${fmt(totalRevenue)} ر.س`, tone: 'teal' },
          { label: 'إجمالي التكاليف', value: `${fmt(totalCosts)} ر.س`, tone: 'red' },
          { label: operating.netProfit >= 0 ? 'صافي الربح التشغيلي (قبل الضريبة)' : 'صافي الخسارة التشغيلية (قبل الضريبة)', value: `${signed(operating.netProfit)} ر.س`, tone: operating.netProfit >= 0 ? 'teal' : 'red' },
          { label: 'هامش الربح التشغيلي', value: operating.marginPercent != null ? `${operating.marginPercent}%` : '—', tone: 'navy' },
        ]} />
        <VoucherStats items={[
          { label: `المحصل فعليًا (${receiptsInPeriod.length} سند قبض)`, value: `${fmt(collectedRevenue)} ر.س`, tone: 'teal' },
          { label: 'المستحق من فواتير الفترة', value: `${fmt(outstandingRevenue)} ر.س`, tone: 'red' },
          { label: `ضريبة المخرجات بعد الإشعارات (${taxNoteEffect.notes.length} إشعار)`, value: `${fmt(outputVat)} ر.س`, tone: 'navy' },
          { label: 'فائض نقدي تشغيلي تقريبي شامل الضريبة', value: `${signed(cashSurplus)} ر.س`, tone: cashSurplus >= 0 ? 'teal' : 'red' },
        ]} /></div>

        <section>
          <h2 className={voucherSectionTitleClass}>قائمة الأرباح والخسائر</h2>
          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[640px] border-collapse print:min-w-0 print:table-fixed">
              <colgroup><col style={{ width: '52%' }} /><col style={{ width: '22%' }} /><col style={{ width: '26%' }} /></colgroup>
              <thead><tr>
                <th className={voucherThClass}>البند</th>
                <th className={voucherThClass}>المبلغ (ر.س)</th>
                <th className={voucherThClass}>العدد / النسبة / التاريخ</th>
              </tr></thead>
              <tbody>
                {sectionRow('revenue', 'الإيرادات', signed(totalRevenue),
                  `${revenueInvoices.length} فاتورة · ${taxNoteEffect.notes.length} إشعار دائن/مدين`, 'bg-brand-teal-soft')}
                {expanded.revenue && (revenueRows.length
                  ? visible(revenueRows).map(row => detailRow(row.key, row.label, row.amount, row.note))
                  : emptyDetail(query ? 'لا إيرادات مطابقة للبحث في الفترة.' : 'لا إيرادات مفوترة في الفترة.'))}
                {expanded.revenue && moreRow(hiddenCount(revenueRows.length, visible(revenueRows).length), 'حركة إيراد')}

                {sectionRow('purchases', 'تكلفة المشتريات (فواتير معتمدة)', `(${fmt(totalPurchases)})`,
                  `${purchasesInPeriod.length} فاتورة شراء معتمدة · ${percent(totalPurchases, totalRevenue)} من الإيرادات`, 'bg-orange-50')}
                {draftPurchasesInPeriod.length > 0 && (
                  <tr className="bg-amber-50 font-bold text-amber-900">
                    <td className="border-b border-slate-200 px-2 py-2 ps-7">فواتير شراء مسودة غير معتمدة — لا تدخل التكلفة حتى تُعتمد من قسم المشتريات</td>
                    <td dir="ltr" className="border-b border-slate-200 px-2 py-2 text-right tabular-nums">{fmt(draftPurchasesTotal)}</td>
                    <td className="border-b border-slate-200 px-2 py-2 text-xs">{draftPurchasesInPeriod.length} مسودة في الفترة</td>
                  </tr>
                )}
                {expanded.purchases && (purchaseRows.length
                  ? visible(purchaseRows).map(row => detailRow(row.key, row.label, row.amount, row.note))
                  : emptyDetail(query ? 'لا مشتريات مطابقة للبحث في الفترة.' : 'لا فواتير شراء معتمدة في الفترة.'))}
                {expanded.purchases && moreRow(hiddenCount(purchaseRows.length, visible(purchaseRows).length), 'فاتورة شراء')}

                <tr className="bg-emerald-50 font-black text-brand-teal-dark">
                  <td className="border-b border-slate-200 px-2 py-2 ps-7">مجمل نقدي شامل الضريبة (الإيرادات − المشتريات)</td>
                  <td dir="ltr" className="border-b border-slate-200 px-2 py-2 text-right tabular-nums">{signed(grossProfit)}</td>
                  <td className="border-b border-slate-200 px-2 py-2 text-xs">{percent(grossProfit, totalRevenue)} من الإيرادات</td>
                </tr>

                {sectionRow('expenses', 'المصروفات التشغيلية', `(${fmt(totalExpenses)})`,
                  `${expensesInPeriod.length} سند صرف · ${percent(totalExpenses, totalRevenue)} من الإيرادات`, 'bg-red-50')}
                {expanded.expenses && (expenseRows.length
                  ? visible(expenseRows).map(row => detailRow(row.key, row.label, row.amount, row.note))
                  : emptyDetail(query ? 'لا مصروفات مطابقة للبحث في الفترة.' : 'لا سندات صرف تشغيلية في الفترة.'))}
                {expanded.expenses && moreRow(hiddenCount(expenseRows.length, visible(expenseRows).length), 'مصروف')}

                <tr className="bg-slate-100 font-black text-brand-navy">
                  <td className="border-b border-slate-200 px-2 py-2 ps-7">فائض قبل الرواتب المصروفة (شامل الضريبة)</td>
                  <td dir="ltr" className="border-b border-slate-200 px-2 py-2 text-right tabular-nums">{signed(operatingProfit)}</td>
                  <td className="border-b border-slate-200 px-2 py-2 text-xs">{percent(operatingProfit, totalRevenue)} من الإيرادات</td>
                </tr>

                {sectionRow('salaries', 'الرواتب والأجور المصروفة', `(${fmt(paidSalaries)})`,
                  `${paidPayrolls.length} مسير له دفعات · ${percent(paidSalaries, totalRevenue)} من الإيرادات`, 'bg-purple-50')}
                {expanded.salaries && (salaryRows.length
                  ? visible(salaryRows).map(row => detailRow(row.key, row.label, row.amount, row.note))
                  : emptyDetail(query ? 'لا رواتب مطابقة للبحث في الفترة.' : 'لا رواتب مصروفة في الفترة.'))}
                {expanded.salaries && moreRow(hiddenCount(salaryRows.length, visible(salaryRows).length), 'مسير')}
                <tr className={`font-black text-white ${netProfit >= 0 ? 'bg-brand-teal' : 'bg-red-700'}`}>
                  <td className="px-2 py-2.5">فائض نقدي تشغيلي تقريبي شامل الضريبة (ليس صافي ربح)</td>
                  <td dir="ltr" className="px-2 py-2.5 text-right text-base tabular-nums">{signed(netProfit)}</td>
                  <td className="px-2 py-2.5 text-xs">هامش {totalRevenue > 0 ? `${profitMargin.toFixed(1)}%` : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mb-0 mt-2 text-xs font-bold leading-5 text-slate-500">
            منهجية الحساب: الجدول أعلاه عرض نقدي شامل الضريبة برواتب مصروفة فقط. صافي الربح التشغيلي المصحح قبل الضريبة
            ({signed(operating.netProfit)} ر.س) = إيراد قبل الضريبة {fmt(operating.revenueBeforeVat)} − مشتريات قبل الضريبة {fmt(operating.costs.purchases)}
            − باطن مستخلص {fmt(operating.costs.subcontracts)} − مصروفات قبل الضريبة {fmt(operating.costs.expenses)}
            − رواتب مستحقة {fmt(operating.costs.salaries)} − تأمينات صاحب عمل {fmt(operating.costs.employerGosi)}.
            لا يشمل إهلاكًا أو استحقاق نهاية خدمة حتى تتوفر بياناتهما.
          </p>
        </section>

        <section>
          <h2 className={voucherSectionTitleClass}>تقرير ضريبة القيمة المضافة للفترة</h2>
          <VoucherStats items={[
            { label: 'ضريبة المخرجات (بعد الإشعارات)', value: `${fmt(vatReport.outputVat)} ر.س`, tone: 'navy' },
            { label: 'مدخلات مشتريات قابلة للخصم', value: `${fmt(vatReport.purchaseInputVat)} ر.س`, tone: 'teal' },
            { label: 'مدخلات باطن + مصروفات', value: `${fmt(vatReport.subcontractInputVat + vatReport.expenseInputVat)} ر.س`, tone: 'teal' },
            { label: vatReport.netVatPayable >= 0 ? 'صافي ضريبة مستحقة' : 'صافي ضريبة قابلة للاسترداد/الترحيل', value: `${signed(vatReport.netVatPayable)} ر.س`, tone: vatReport.netVatPayable >= 0 ? 'red' : 'teal' },
          ]} />
        </section>

        {(totalRevenue > 0 || totalCosts > 0) && (
          <section className="jf-keep">
            <h2 className={voucherSectionTitleClass}>توزيع التكاليف والربح</h2>
            <div className="flex h-6 w-full overflow-hidden rounded" role="img" aria-label="شريط توزيع التكاليف والربح">
              {barSegments.map(segment => (
                <div
                  key={segment.label}
                  className={`${segment.className} flex min-w-0 items-center justify-center truncate px-1 text-[11px] font-black text-white`}
                  style={{ width: `${Math.min(100, (segment.value / barBase) * 100)}%` }}
                  title={`${segment.label}: ${fmt(segment.value)} ر.س`}
                >
                  {(segment.value / barBase) * 100 >= 8 ? segment.label : ''}
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-bold text-slate-600">
              {barSegments.map(segment => (
                <span key={segment.label} className="flex items-center gap-1">
                  <span className={`inline-block h-3 w-3 rounded-full ${segment.className}`} />
                  {segment.label} <b dir="ltr" className="tabular-nums">{fmt(segment.value)}</b> ر.س
                </span>
              ))}
              {netProfit < 0 && <span className="font-black text-red-700">خسارة <b dir="ltr" className="tabular-nums">{signed(netProfit)}</b> ر.س</span>}
            </div>
          </section>
        )}

        <div className="jf-keep">
          {config?.stamp && <img src={config.stamp} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-[64px] print:w-[64px]" />}
          <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 print:mt-6">
            {['إعداد المحاسب', 'اعتماد المدير المالي', 'اعتماد المدير العام'].map(x => <div key={x} className="border-t border-slate-400 pt-1.5">{x}</div>)}
          </div>
          {(config?.contactPhone || config?.contactEmail || config?.website || config?.footerText) && (
            <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500 print:mt-4">
              <span className="break-words">{config.footerText}</span>
              <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
            </footer>
          )}
        </div>
      </div>
    </>,
  );
};
