import React, { useMemo, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import {
  AlertTriangle, ArrowLeft, Banknote, BarChart3, Briefcase, Building2, Calculator,
  Cloud, Download, FileCheck, FileText, FileWarning, Printer, Receipt, Settings,
  ShoppingBag, Users, Wallet,
} from 'lucide-react';
import { SystemView } from '../types';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useData } from '../contexts/DataContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { cloudService, BACKUP_RESTORE_KEYS } from '../services/cloudService.ts';
import { useConfirm } from './AppFeedback.tsx';
import { formatInvoiceMoney } from '../lib/invoiceCalculations.mjs';
import { adjustedInvoiceAmounts, derivedInvoiceStatus, taxNotesPeriodEffect } from '../lib/taxNotes.mjs';
import { computeReceivables } from '../lib/managerDashboard.mjs';
import {
  VoucherBadge, VoucherStats, voucherBtnClass, voucherBtnNavyClass, voucherBtnPrimaryClass,
  voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass,
  voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from './VoucherPrint.tsx';

type Period = 'month' | 'quarter' | 'year' | 'all';
type ProjectFilter = 'all' | 'not_started' | 'in_progress' | 'completed' | 'stopped';

const periodLabels: Record<Period, string> = {
  month: 'هذا الشهر', quarter: 'هذا الربع', year: 'هذه السنة', all: 'كل الفترات',
};
const projectStatusLabels: Record<string, string> = {
  not_started: 'لم يبدأ', in_progress: 'قيد التنفيذ', completed: 'مكتمل', stopped: 'متوقف',
};
const invoiceStatusLabels: Record<string, string> = {
  paid: 'مدفوعة', partial: 'مدفوعة جزئيًا', pending: 'مستحقة', overdue: 'متأخرة', cancelled: 'ملغاة',
};
const claimStatusLabels: Record<string, string> = {
  pending: 'معلّقة', paid: 'مسددة', cancelled: 'ملغاة',
};
const money = (value: number) => `${formatInvoiceMoney(value)} ر.س`;
const dateKey = (value: unknown) => String(value || '').slice(0, 10);
const byDateDesc = (a: any, b: any) => dateKey(b?.date || b?.startDate).localeCompare(dateKey(a?.date || a?.startDate));

const badgeTone = (status: string): 'in' | 'out' | 'ok' | 'draft' | 'neutral' =>
  status === 'paid' || status === 'completed' ? 'ok'
    : status === 'overdue' || status === 'stopped' || status === 'cancelled' ? 'out'
      : status === 'pending' || status === 'partial' || status === 'in_progress' ? 'draft'
        : 'neutral';

export const Dashboard: React.FC<{ setView?: (view: SystemView) => void }> = ({ setView }) => {
  const confirmAction = useConfirm();
  const { currentUser, hasPermission } = useAuth();
  const { migrateAllLocalData } = useData();
  const { quotes, customers, invoices, receipts, taxNotes } = useSales();
  const { projects, claims, expenses } = useProject();
  const [period, setPeriod] = useState<Period>('month');
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isRestoring, setIsRestoring] = useState(false);
  const [isMigrating, setIsMigrating] = useState(false);

  const { startKey, endKey } = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (period === 'month') return { startKey: key(new Date(y, m, 1)), endKey: key(new Date(y, m + 1, 0)) };
    if (period === 'quarter') {
      const q = Math.floor(m / 3);
      return { startKey: key(new Date(y, q * 3, 1)), endKey: key(new Date(y, q * 3 + 3, 0)) };
    }
    if (period === 'year') return { startKey: `${y}-01-01`, endKey: `${y}-12-31` };
    return { startKey: '0000-01-01', endKey: '9999-12-31' };
  }, [period]);
  const inPeriod = (value: unknown) => {
    const key = dateKey(value);
    return Boolean(key) && key >= startKey && key <= endKey;
  };

  const stats = useMemo(() => {
    const activeInvoices = (invoices || []).filter((inv: any) => inv?.status !== 'cancelled');
    const periodInvoices = activeInvoices.filter((inv: any) => inPeriod(inv.date));
    const noteEffect = taxNotesPeriodEffect(taxNotes || [], (date: string) => inPeriod(date));
    const invoiced = periodInvoices.reduce(
      (sum: number, inv: any) => sum + adjustedInvoiceAmounts(inv, []).original.grandTotal, 0,
    ) + noteEffect.grandTotal;
    const periodReceipts = (receipts || []).filter((r: any) => inPeriod(r.date));
    const collected = periodReceipts.reduce((sum: number, r: any) => sum + (Number(r.amount) || 0), 0);
    // One receivables definition with the manager dashboard and the
    // customers screen (package C): invoice receivables + open claims
    // = gross, minus customer credit = net. The old home figure mixed
    // drafts in and left claims unexplained beside customer balances.
    const receivables = computeReceivables(
      { invoices: invoices || [], claims: claims || [], taxNotes: taxNotes || [] });
    const outstanding = receivables.total;
    const overdue = activeInvoices.filter(
      (inv: any) => derivedInvoiceStatus(inv, taxNotes || []) === 'overdue',
    );
    const pendingClaims = (claims || []).filter((c: any) => (c?.status || 'pending') === 'pending');
    const periodExpenses = (expenses || []).filter((e: any) => inPeriod(e.date));
    return {
      invoiced,
      invoiceCount: periodInvoices.length,
      collected,
      receiptCount: periodReceipts.length,
      outstanding,
      overdueCount: overdue.length,
      overdueAmount: overdue.reduce(
        (sum: number, inv: any) => sum + adjustedInvoiceAmounts(inv, taxNotes || []).amountDue, 0,
      ),
      pendingClaimAmount: pendingClaims.reduce((sum: number, c: any) => sum + (Number(c.claimAmount) || 0), 0),
      pendingClaimCount: pendingClaims.length,
      receivablesBreakdown: receivables.breakdown,
      expenseAmount: periodExpenses.reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0),
      expenseCount: periodExpenses.length,
      activeProjects: (projects || []).filter(
        (p: any) => p?.status === 'in_progress' || p?.status === 'not_started',
      ).length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices, receipts, taxNotes, claims, expenses, projects, startKey, endKey]);

  const query = searchTerm.trim().toLowerCase();
  const matches = (...values: unknown[]) => !query
    || values.some(value => String(value || '').toLowerCase().includes(query));
  const recentInvoices = [...(invoices || [])].sort(byDateDesc)
    .filter((inv: any) => matches(inv.number, inv.customerName)).slice(0, 6);
  const recentClaims = [...(claims || [])].sort(byDateDesc)
    .filter((c: any) => matches(c.number, c.customerName, c.projectName)).slice(0, 6);
  const visibleProjects = [...(projects || [])].sort(byDateDesc)
    .filter((p: any) => (projectFilter === 'all' || p?.status === projectFilter)
      && matches(p.name, p.clientName))
    .slice(0, 6);

  const canOpen = (view: SystemView) => {
    const permissions: Partial<Record<SystemView, string>> = {
      quotes: 'view_quotes', invoices: 'view_invoices', receipts: 'view_receipts',
      expenses: 'view_expenses', claims: 'view_claims', customers: 'view_customers',
      purchases: 'view_purchases', projects: 'view_projects',
      financial_report: 'view_reports', company_profile: 'view_company_profile',
      specs_manager: 'view_specs_manager', calculator: 'view_calculator',
    };
    const permission = permissions[view];
    return !permission || hasPermission(permission as never);
  };
  const go = (view: SystemView) => { if (canOpen(view)) setView?.(view); };
  const openProject = (projectId: string) => {
    if (!canOpen('projects')) return;
    localStorage.setItem('jilco_nav_project_id', projectId);
    setView?.('projects');
  };

  const handleCreateBackup = async () => {
    if (currentUser?.role !== 'admin') return;
    const passphrase = window.prompt('عبارة مرور تشفير النسخة الاحتياطية (12 حرفًا على الأقل). احفظها خارج النظام؛ بدونها لا يمكن الاستعادة.');
    if (!passphrase) return;
    if (passphrase.length < 12) { alert('عبارة المرور قصيرة؛ استخدم 12 حرفًا على الأقل.'); return; }
    setIsRestoring(true);
    try {
      await cloudService.uploadData(cloudService.getLocalData(), passphrase);
      alert('تم إنشاء نسخة احتياطية مشفرة جديدة. تُحفظ آخر 10 نسخ للشركة.');
    } catch (error) {
      console.error(error);
      alert('تعذر إنشاء النسخة الاحتياطية. تأكد أنك مدير الشركة وحاول مرة أخرى.');
    } finally {
      setIsRestoring(false);
    }
  };

  const handleRestoreFromCloud = async () => {
    if (currentUser?.role !== 'admin') return;
    if (!(await confirmAction({ title: 'استبدال بيانات هذا الجهاز بالنسخة السحابية', message: 'سيتم استبدال أي بيانات موجودة حالياً على هذا الجهاز بالنسخة المحفوظة في السحابة.', confirmLabel: 'استبدال البيانات', danger: true }))) return;
    const passphrase = window.prompt('عبارة مرور فك تشفير النسخة الاحتياطية:');
    if (!passphrase) return;
    setIsRestoring(true);
    try {
      const data = await cloudService.downloadData(passphrase);
      if (!data) {
        alert('لم يتم العثور على نسخة احتياطية للشركة. أنشئ نسخة أولًا من زر النسخ الاحتياطي.');
        return;
      }
      const allowedKeys = BACKUP_RESTORE_KEYS;
      Object.entries(data).forEach(([key, val]) => {
        if (allowedKeys.has(key) && typeof val === 'string') localStorage.setItem(key, val);
      });
      alert('تمت استعادة البيانات بنجاح! سيتم تحديث الصفحة.');
      window.location.reload();
    } catch (error) {
      console.error(error);
      alert('تعذرت الاستعادة. تحقق من عبارة المرور وحاول مرة أخرى؛ لم تُستبدل بيانات الجهاز.');
    } finally {
      setIsRestoring(false);
    }
  };

  const handleMigrate = async () => {
    if (!(await confirmAction({ title: 'استيراد سجلات هذا المتصفح', message: 'استيراد سجلات هذا المتصفح إلى الشركة الحالية قد يستبدل بيانات سحابية أحدث. لا يشمل الصيانة.', confirmLabel: 'استيراد السجلات', danger: true }))) return;
    setIsMigrating(true);
    try {
      const result = await migrateAllLocalData();
      if (result) alert('اكتمل استيراد البيانات باستثناء سجلات الصيانة السحابية.');
    } finally {
      setIsMigrating(false);
    }
  };

  const quickLinks: Array<{ view: SystemView; label: string; icon: React.ReactNode }> = [
    { view: 'invoices', label: 'الفواتير', icon: <FileText size={16} /> },
    { view: 'receipts', label: 'سندات القبض', icon: <Banknote size={16} /> },
    { view: 'expenses', label: 'سندات الصرف', icon: <Wallet size={16} /> },
    { view: 'claims', label: 'المطالبات المالية', icon: <FileWarning size={16} /> },
    { view: 'quotes', label: 'عروض الأسعار', icon: <FileCheck size={16} /> },
    { view: 'customers', label: 'العملاء', icon: <Users size={16} /> },
    { view: 'purchases', label: 'المشتريات', icon: <ShoppingBag size={16} /> },
    { view: 'financial_report', label: 'التقارير المالية', icon: <BarChart3 size={16} /> },
  ];

  const emptyRow = (columns: number, text: string) => (
    <tr><td colSpan={columns} className="px-2 py-8 text-center font-bold text-slate-500">{text}</td></tr>
  );

  return (
    <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
      <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
        <div className="min-w-0">
          <h1 className="m-0 text-[15px] font-black text-brand-navy">جيلكو المالية | JEELCO Finance</h1>
          <p className="m-0 text-xs font-bold text-slate-500">
            مرحبًا {currentUser?.name || ''} — ملخص {periodLabels[period]}
            {period !== 'all' && <span dir="ltr" className="tabular-nums"> ({startKey} ← {endKey})</span>}
          </p>
        </div>
        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          <label className="sr-only" htmlFor="dashboard-period">فترة الإحصاءات</label>
          <select id="dashboard-period" value={period} onChange={e => setPeriod(e.target.value as Period)} className={`${voucherInputClass} w-auto`}>
            {(Object.keys(periodLabels) as Period[]).map(key => <option key={key} value={key}>{periodLabels[key]}</option>)}
          </select>
          <button type="button" onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة الملخص</button>
        </div>
      </header>

      <div id="printable-area" className="jf-print-doc jf-preview-natural mx-auto max-w-[1400px] space-y-3 p-3 [&>*]:min-w-0 print:max-w-none print:p-0 print:[&_td]:py-1 print:[&_th]:py-1">
        <div className="hidden print:block">
          <h2 className="m-0 text-lg font-black text-brand-navy">ملخص جيلكو المالية — {periodLabels[period]}</h2>
          <p className="m-0 text-xs font-bold text-slate-500">
            {period !== 'all' && <>الفترة: <span dir="ltr" className="tabular-nums">{startKey} — {endKey}</span> · </>}
            طُبع: {new Date().toLocaleDateString('en-GB')}
            {query && <> · الجداول مصفاة ببحث: «{searchTerm}»</>}
            {projectFilter !== 'all' && <> · حالة المشاريع: {projectStatusLabels[projectFilter]}</>}
          </p>
        </div>

        <div className="[&>div]:print:grid-cols-4"><VoucherStats items={[
          { label: `المفوتر (${stats.invoiceCount} فاتورة)`, value: money(stats.invoiced), tone: 'navy' },
          { label: `المحصل (${stats.receiptCount} سند قبض)`, value: money(stats.collected), tone: 'teal' },
          { label: `المستحق على العملاء صافيًا (كل الفترات): ذمم فواتير ${money(stats.receivablesBreakdown.invoiceTotal)} + مطالبات ${money(stats.receivablesBreakdown.claimTotal)}${stats.receivablesBreakdown.debitNoteTotal > 0 ? ` + إشعارات مدينة ${money(stats.receivablesBreakdown.debitNoteTotal)}` : ''} = إجمالي ${money(stats.receivablesBreakdown.grossTotal)}${stats.receivablesBreakdown.creditBalance > 0 ? ` − رصيد دائن ${money(stats.receivablesBreakdown.creditBalance)}` : ''}`, value: money(stats.outstanding), tone: 'red' },
          { label: `مطالبات مفتوحة (${stats.receivablesBreakdown.claimCount}) — ضمن المستحق أعلاه، منها معلّقة ${stats.pendingClaimCount}`, value: money(stats.receivablesBreakdown.claimTotal), tone: 'navy' },
        ]} /></div>

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 print:grid-cols-4">
          {[
            { label: 'فواتير متأخرة', value: `${stats.overdueCount} — ${money(stats.overdueAmount)}`, view: 'invoices' as SystemView, alert: stats.overdueCount > 0 },
            { label: `سندات صرف تشغيلية (${stats.expenseCount})`, value: money(stats.expenseAmount), view: 'expenses' as SystemView, alert: false },
            { label: 'عروض أسعار محفوظة', value: String((quotes || []).length), view: 'quotes' as SystemView, alert: false },
            { label: 'عملاء مسجلون / مشاريع نشطة', value: `${(customers || []).length} / ${stats.activeProjects}`, view: 'customers' as SystemView, alert: false },
          ].map(card => (
            <button
              key={card.label}
              type="button"
              disabled={!canOpen(card.view)} title={canOpen(card.view) ? card.label : 'لا تملك صلاحية فتح هذا القسم'}
              onClick={() => go(card.view)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2.5 text-right transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <small className="flex items-center gap-1 text-xs font-extrabold text-slate-500">
                {card.alert && <AlertTriangle size={13} className="text-red-700" />}{card.label}
              </small>
              <b dir="ltr" className={`mt-0.5 block text-right text-base font-black tabular-nums ${card.alert ? 'text-red-700' : 'text-brand-navy'}`}>{card.value}</b>
            </button>
          ))}
        </div>

        <section className={`${voucherSectionClass} no-print`}>
          <h2 className={voucherSectionTitleClass}>روابط سريعة</h2>
          <div className="flex flex-wrap gap-1.5">
            {quickLinks.filter(link => canOpen(link.view)).map(link => (
              <button key={link.view} type="button" onClick={() => go(link.view)} className={voucherBtnClass}>
                {link.icon}{link.label}<ArrowLeft size={13} />
              </button>
            ))}
            {canOpen('calculator') && (
              <button type="button" onClick={() => go('calculator')} className={voucherBtnClass}><Calculator size={16} />حاسبة سريعة</button>
            )}
          </div>
          <div className="mt-3 grid gap-2 border-t border-slate-200 pt-3 sm:grid-cols-3">
            {[
              { view: 'company_profile' as SystemView, title: '١ — تجهيز الهوية', text: 'الشعار والختم والبيانات البنكية.', icon: <Building2 size={16} /> },
              { view: 'specs_manager' as SystemView, title: '٢ — تخصيص المواصفات', text: 'خيارات الماركات في قاعدة البيانات.', icon: <Settings size={16} /> },
              { view: 'quotes' as SystemView, title: '٣ — أول عرض سعر', text: 'إنشاء عرض سعر احترافي للعميل.', icon: <FileCheck size={16} /> },
            ].filter(step => canOpen(step.view)).map(step => (
              <button key={step.title} type="button" onClick={() => go(step.view)} className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-right transition hover:bg-white">
                <b className="flex items-center gap-1.5 text-brand-navy">{step.icon}{step.title}</b>
                <span className="mt-0.5 block text-xs font-bold text-slate-500">{step.text}</span>
              </button>
            ))}
          </div>
        </section>

        <section className={`${voucherSectionClass} no-print`}>
          <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
            <div>
              <label className={voucherLabelClass} htmlFor="dashboard-search">بحث في الجداول أدناه</label>
              <input id="dashboard-search" type="search" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="رقم فاتورة أو مطالبة أو عميل أو مشروع…" className={voucherInputClass} />
            </div>
            <div>
              <label className={voucherLabelClass} htmlFor="dashboard-project-filter">حالة المشاريع</label>
              <select id="dashboard-project-filter" value={projectFilter} onChange={e => setProjectFilter(e.target.value as ProjectFilter)} className={voucherInputClass}>
                <option value="all">كل الحالات</option>
                {Object.entries(projectStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
          </div>
        </section>

        <div className="grid gap-3 [&>*]:min-w-0 xl:grid-cols-2 print:block print:space-y-3">
          <section className={`${voucherSectionClass} jf-keep`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className={voucherSectionTitleClass}>أحدث الفواتير</h2>
              {canOpen('invoices') && <button type="button" onClick={() => go('invoices')} className={`${voucherBtnClass} no-print`}>كل الفواتير<ArrowLeft size={13} /></button>}
            </div>
            <div className="overflow-x-auto print:overflow-visible">
              <table className="w-full min-w-[520px] border-collapse print:min-w-0 print:table-fixed">
                <colgroup><col style={{ width: '16%' }} /><col style={{ width: '30%' }} /><col style={{ width: '14%' }} /><col style={{ width: '15%' }} /><col style={{ width: '15%' }} /><col style={{ width: '10%' }} /></colgroup>
                <thead><tr>
                  <th className={voucherThClass}>الرقم</th><th className={voucherThClass}>العميل</th>
                  <th className={voucherThClass}>التاريخ</th><th className={voucherThClass}>الإجمالي</th>
                  <th className={voucherThClass}>المتبقي</th><th className={voucherThClass}>الحالة</th>
                </tr></thead>
                <tbody>
                  {recentInvoices.length ? recentInvoices.map((inv: any) => {
                    const amounts = adjustedInvoiceAmounts(inv, taxNotes || []);
                    const status = derivedInvoiceStatus(inv, taxNotes || []);
                    return (
                      <tr key={inv.id || inv.number} className="hover:bg-slate-50">
                        <td dir="ltr" className={`${voucherTdClass} text-right font-black text-brand-navy`}>{inv.number || '—'}</td>
                        <td className={`${voucherTdClass} max-w-[180px] truncate font-bold print:max-w-none print:overflow-visible print:whitespace-normal`}>{inv.customerName || '—'}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{dateKey(inv.date) || '—'}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right font-bold tabular-nums`}>{formatInvoiceMoney(amounts.grandTotal)}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right font-bold tabular-nums ${amounts.amountDue > 0 ? 'text-red-700' : 'text-brand-teal'}`}>{formatInvoiceMoney(amounts.amountDue)}</td>
                        <td className={voucherTdClass}><VoucherBadge tone={badgeTone(status)}>{invoiceStatusLabels[status] || status}</VoucherBadge></td>
                      </tr>
                    );
                  }) : emptyRow(6, query ? 'لا فواتير مطابقة للبحث.' : 'لا توجد فواتير مسجلة بعد.')}
                </tbody>
              </table>
            </div>
          </section>

          <section className={`${voucherSectionClass} jf-keep`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className={voucherSectionTitleClass}>أحدث المطالبات المالية</h2>
              {canOpen('claims') && <button type="button" onClick={() => go('claims')} className={`${voucherBtnClass} no-print`}>كل المطالبات<ArrowLeft size={13} /></button>}
            </div>
            <div className="overflow-x-auto print:overflow-visible">
              <table className="w-full min-w-[520px] border-collapse print:min-w-0 print:table-fixed">
                <colgroup><col style={{ width: '14%' }} /><col style={{ width: '25%' }} /><col style={{ width: '25%' }} /><col style={{ width: '13%' }} /><col style={{ width: '13%' }} /><col style={{ width: '10%' }} /></colgroup>
                <thead><tr>
                  <th className={voucherThClass}>الرقم</th><th className={voucherThClass}>العميل</th>
                  <th className={voucherThClass}>المشروع</th><th className={voucherThClass}>التاريخ</th>
                  <th className={voucherThClass}>المبلغ</th><th className={voucherThClass}>الحالة</th>
                </tr></thead>
                <tbody>
                  {recentClaims.length ? recentClaims.map((claim: any) => {
                    const status = claim.status || 'pending';
                    return (
                      <tr key={claim.id || claim.number} className="hover:bg-slate-50">
                        <td dir="ltr" className={`${voucherTdClass} text-right font-black text-brand-navy`}>{claim.number || '—'}</td>
                        <td className={`${voucherTdClass} max-w-[160px] truncate font-bold print:max-w-none print:overflow-visible print:whitespace-normal`}>{claim.customerName || '—'}</td>
                        <td className={`${voucherTdClass} max-w-[160px] truncate print:max-w-none print:overflow-visible print:whitespace-normal`}>{claim.projectName || '—'}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{dateKey(claim.date) || '—'}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right font-bold tabular-nums`}>{formatInvoiceMoney(Number(claim.claimAmount) || 0)}</td>
                        <td className={voucherTdClass}><VoucherBadge tone={badgeTone(status)}>{claimStatusLabels[status] || status}</VoucherBadge></td>
                      </tr>
                    );
                  }) : emptyRow(6, query ? 'لا مطالبات مطابقة للبحث.' : 'لا توجد مطالبات مسجلة بعد.')}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <section className={`${voucherSectionClass} jf-keep`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className={voucherSectionTitleClass}><Briefcase size={15} className="me-1 inline" />أحدث المشاريع</h2>
            {canOpen('projects') && <button type="button" onClick={() => go('projects')} className={`${voucherBtnClass} no-print`}>كل المشاريع<ArrowLeft size={13} /></button>}
          </div>
          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[620px] border-collapse print:min-w-0 print:table-fixed">
              <colgroup><col style={{ width: '34%' }} /><col style={{ width: '34%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /><col className="print:hidden" style={{ width: '0%' }} /></colgroup>
              <thead><tr>
                <th className={voucherThClass}>المشروع</th><th className={voucherThClass}>العميل</th>
                <th className={voucherThClass}>الحالة</th><th className={voucherThClass}>تاريخ البداية</th>
                <th className={`${voucherThClass} no-print`}>إجراء</th>
              </tr></thead>
              <tbody>
                {visibleProjects.length ? visibleProjects.map((project: any) => (
                  <tr key={project.id} className="hover:bg-slate-50">
                    <td className={`${voucherTdClass} max-w-[260px] truncate font-black text-brand-navy print:max-w-none print:overflow-visible print:whitespace-normal`}>{project.name || '—'}</td>
                    <td className={`${voucherTdClass} max-w-[200px] truncate print:max-w-none print:overflow-visible print:whitespace-normal`}>{project.clientName || '—'}</td>
                    <td className={voucherTdClass}><VoucherBadge tone={badgeTone(project.status)}>{projectStatusLabels[project.status] || project.status || '—'}</VoucherBadge></td>
                    <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{dateKey(project.startDate) || '—'}</td>
                    <td className={`${voucherTdClass} no-print`}>
                      <button type="button" disabled={!canOpen('projects')} onClick={() => openProject(project.id)} className={voucherBtnClass}>فتح<ArrowLeft size={13} /></button>
                    </td>
                  </tr>
                )) : emptyRow(5, query || projectFilter !== 'all' ? 'لا مشاريع مطابقة للفلتر.' : 'لا توجد مشاريع مسجلة بعد.')}
              </tbody>
            </table>
          </div>
        </section>

        <section className={`${voucherSectionClass} no-print`}>
          <h2 className={voucherSectionTitleClass}>أدوات البيانات</h2>
          <p className="m-0 mb-2.5 text-xs font-bold leading-5 text-slate-500">
            النسخ الاحتياطي والاستعادة وترحيل المتصفح للمدير فقط. النسخ مشفرة بعبارة مرور ومُصدّرة (آخر 10)، والاستعادة تستبدل بيانات هذا الجهاز المحلية ولا تشمل الصيانة.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {currentUser?.role === 'admin' && (
              <>
                <button type="button" onClick={handleCreateBackup} disabled={isRestoring || isMigrating} className={voucherBtnClass}>
                  <Cloud size={15} />إنشاء نسخة احتياطية مشفرة
                </button>
                <button type="button" onClick={handleRestoreFromCloud} disabled={isRestoring || isMigrating} className={voucherBtnClass}>
                  <Download size={15} />{isRestoring ? 'جارٍ التنفيذ…' : 'استعادة بيانات السحابة لهذا الجهاز'}
                </button>
              </>
            )}
            {currentUser?.role === 'admin' && (
              <button type="button" onClick={handleMigrate} disabled={isMigrating || isRestoring} className={voucherBtnPrimaryClass}>
                <Cloud size={15} />{isMigrating ? 'جارٍ الترحيل…' : 'ترحيل سجلات المتصفح للسحابة'}
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
