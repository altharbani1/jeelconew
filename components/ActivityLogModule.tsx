
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { Activity, Search, Trash2, RefreshCw, Printer, ArrowLeft } from 'lucide-react';
import { UserLog, UserRole } from '../types';
import { loggerService } from '../services/loggerService';
import { useAuth } from '../contexts/AuthContext';
import { ShareButton } from './ShareButton';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { mergeActivityLogs } from '../lib/companyAssets.mjs';
import { useConfirm } from './AppFeedback.tsx';

import {
  voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass,
  voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass,
  voucherThClass, voucherTdClass, VoucherStats, VoucherBadge,
} from './VoucherPrint.tsx';

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مدير النظام',
  manager: 'مدير',
  accountant: 'محاسب',
  sales: 'مبيعات',
  technician: 'فني / مشاريع',
};

/* Never surface secrets that may have been written into a log line. */
const redactSecrets = (value: string) => (value || '')
  .replace(/(كلمة المرور|كلمه المرور|password|passwd|token|secret|api[_-]?key|otp|رمز التحقق|رمز الدخول)(\s*[:=]?\s*)\S+/gi, '$1$2••••••')
  .replace(/\b(?:sk|pk|sbp|ghp|github_pat)_[A-Za-z0-9_-]{8,}\b/g, '••••••');

export const ActivityLogModule: React.FC = () => {
  const confirmAction = useConfirm();
  const { currentUser, isAdmin } = useAuth();
  const [logs, setLogs] = useState<UserLog[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterUser, setFilterUser] = useState('all');
  const [filterModule, setFilterModule] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [printView, setPrintView] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // Row count returned by the server on the last successful read. The
  // headline total must come from this, not from whatever happens to be
  // displayed: a device cache with 2 rows once rendered as «إجمالي 2»
  // while the server held 59 events.
  const [serverTotal, setServerTotal] = useState<number | null>(null);
  // True while the rows on screen are only this device's local copy
  // because no server read has succeeded yet in this mount.
  const [showingLocalCopy, setShowingLocalCopy] = useState(false);
  const debouncedSearch = useDebouncedValue(searchTerm);
  const { page: listPage, setPage: setListPage } = useListPage([debouncedSearch, filterUser, filterModule, fromDate, toDate]);

  // Monotonic request counter: a slow earlier response must never overwrite
  // the result of a newer refresh (focus + manual refresh race).
  const loadSeq = useRef(0);
  // Whether any server read has succeeded in this mount; until then the
  // displayed rows are the device cache and must be labelled as such.
  const serverLoadedRef = useRef(false);
  const loadLogs = () => {
    const seq = ++loadSeq.current;
    const localLogs = loggerService.getLogs();
    // Seed from this device's cache only when nothing is shown yet. On every
    // later refresh the already-loaded server events stay on screen while
    // loading (and on error) instead of collapsing to the device copy.
    setLogs(prev => (prev.length ? prev : localLogs));
    if (!serverLoadedRef.current) setShowingLocalCopy(true);
    setLoading(true);
    void loggerService.getServerLogs().then(({ logs: serverLogs, error }) => {
      if (seq !== loadSeq.current) return;
      if (error) {
        // A failed server read is not an empty log: say so, keep the
        // currently displayed events, and label them as the local copy
        // when no server read has succeeded yet. The error detail carries
        // its source/code (rpc/table) from loggerService for diagnosis.
        if (!serverLoadedRef.current) setShowingLocalCopy(true);
        setLoadError(`تعذر تحديث سجل النشاط من الخادم. المعروض ${serverLoadedRef.current ? 'آخر نسخة خادمية متاحة' : 'نسخة محلية على هذا الجهاز فقط'}؛ اضغط تحديث للمحاولة مجددًا. (${redactSecrets(error)})`);
        return;
      }
      serverLoadedRef.current = true;
      setShowingLocalCopy(false);
      setLoadError('');
      setServerTotal(serverLogs ? serverLogs.length : 0);
      // An empty/filtered server response must not erase recorded
      // activity; merge server history with this device's cache.
      if (serverLogs) setLogs(mergeActivityLogs(serverLogs, localLogs));
    }).catch((err: unknown) => {
      // A rejected read (network/session failure thrown instead of a
      // returned error) must not leave the screen silently pinned to the
      // device cache with the loading state stuck on.
      if (seq !== loadSeq.current) return;
      if (!serverLoadedRef.current) setShowingLocalCopy(true);
      const detail = err instanceof Error ? err.message : String(err ?? '');
      setLoadError(`تعذر تحديث سجل النشاط من الخادم. المعروض ${serverLoadedRef.current ? 'آخر نسخة خادمية متاحة' : 'نسخة محلية على هذا الجهاز فقط'}؛ اضغط تحديث للمحاولة مجددًا.${detail ? ` (${redactSecrets(detail)})` : ''}`);
    }).finally(() => {
      if (seq === loadSeq.current) setLoading(false);
    });
  };
  // Retry whenever the signed-in user becomes known/changes: the first
  // mount can run before the session is restored, and that early read
  // must not pin the screen to the device cache for the whole visit.
  useEffect(loadLogs, [currentUser?.id]);
  // Returning to the tab/section re-reads the server log; a session that
  // was still restoring on first mount must not pin the screen at zero.
  useEffect(() => {
    const onFocus = () => { if (!document.hidden) loadLogs(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleClearLogs = async () => {
    if (await confirmAction({ title: 'مسح نسخة العرض على هذا الجهاز', message: 'سيتم مسح نسخة العرض على هذا الجهاز فقط؛ سجل التدقيق الخادمي محفوظ ولا يُمسح.', confirmLabel: 'مسح النسخة المحلية', danger: true })) {
      loggerService.clearLogs();
      loadLogs();
    }
  };

  const uniqueUsers = useMemo(() => Array.from(new Set(logs.map(l => l.userName).filter(Boolean))), [logs]);
  const uniqueModules = useMemo(() => Array.from(new Set(logs.map(l => l.module).filter(Boolean))), [logs]);

  const filteredLogs = useMemo(() => [...logs]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .filter(log => {
      const day = (log.timestamp || '').slice(0, 10);
      const matchesSearch = !debouncedSearch
        || log.action.includes(debouncedSearch)
        || log.details.includes(debouncedSearch)
        || log.userName.includes(debouncedSearch)
        || log.module.includes(debouncedSearch);
      return matchesSearch
        && (filterUser === 'all' || log.userName === filterUser)
        && (filterModule === 'all' || log.module === filterModule)
        && (!fromDate || day >= fromDate)
        && (!toDate || day <= toDate);
    }), [logs, debouncedSearch, filterUser, filterModule, fromDate, toDate]);

  const today = new Date().toISOString().slice(0, 10);
  const stats = [
    // Headline total = server row count once a read succeeds; before
    // that it is the local copy's count and the label says so plainly.
    { label: serverTotal !== null ? 'إجمالي السجلات (الخادم)' : 'إجمالي السجلات (نسخة محلية)', value: String(serverTotal ?? logs.length), tone: 'navy' as const },
    { label: 'نشاط اليوم', value: String(logs.filter(l => (l.timestamp || '').slice(0, 10) === today).length), tone: 'teal' as const },
    { label: 'مستخدمون ظاهرون في السجل', value: String(uniqueUsers.length) },
    { label: 'أقسام ظاهرون في السجل', value: String(uniqueModules.length) },
  ];

  const clearFilters = () => {
    setSearchTerm(''); setFilterUser('all'); setFilterModule('all'); setFromDate(''); setToDate('');
  };
  const hasFilters = Boolean(searchTerm || filterUser !== 'all' || filterModule !== 'all' || fromDate || toDate);

  const logTable = (rows: UserLog[]) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] border-collapse text-right print:min-w-0 print:table-fixed">
        <colgroup><col className="w-[20%]" /><col className="w-[20%]" /><col className="w-[44%]" /><col className="w-[16%]" /></colgroup>
        <thead>
          <tr>
            <th className={voucherThClass}>المستخدم</th>
            <th className={voucherThClass}>القسم / الإجراء</th>
            <th className={voucherThClass}>التفاصيل</th>
            <th className={voucherThClass}>التوقيت</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(log => (
            <tr key={log.id} className="hover:bg-[#f4f8f8]">
              <td className={`${voucherTdClass} print:whitespace-normal`}>
                <div className="flex items-center gap-2">
                  <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-brand-teal font-black text-white print:hidden">{(log.userName || '؟').charAt(0)}</span>
                  <span className="min-w-0">
                    <b className="block break-words text-slate-900">{log.userName || '—'}</b>
                    <small className="font-bold text-slate-500">{ROLE_LABELS[log.userRole] || log.userRole || '—'}</small>
                  </span>
                </div>
              </td>
              <td className={`${voucherTdClass} print:whitespace-normal`}>
                <b className="block break-words text-brand-navy">{redactSecrets(log.action)}</b>
                <VoucherBadge tone="neutral">{log.module || '—'}</VoucherBadge>
              </td>
              <td className={`${voucherTdClass} min-w-[220px] whitespace-normal break-words font-bold text-slate-600`}>{redactSecrets(log.details) || '—'}</td>
              <td className={`${voucherTdClass} tabular-nums text-slate-500 print:whitespace-normal`} dir="ltr">
                {new Date(log.timestamp).toLocaleDateString('en-GB')}
                <span className="block">{new Date(log.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={4} className="p-10 text-center font-bold text-slate-400">لا توجد سجلات مطابقة.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );

  if (printView) {
    return (
      <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
        <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
          <h1 className="m-0 text-[15px] font-black text-brand-navy">طباعة سجل النشاط</h1>
          <span className="flex-1" />
          <button title="رجوع لسجل النشاط" onClick={() => setPrintView(false)} className={voucherBtnClass}><ArrowLeft size={15} /> رجوع</button>
          <button title="طباعة سجل النشاط" onClick={() => { void printDocument(); }} disabled={filteredLogs.length === 0} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
          <ShareButton disabled={filteredLogs.length === 0} disabledTitle="لا توجد سجلات للطباعة" elementId="printable-area" fileName="سجل_النشاط" documentTitle="سجل نشاط المستخدمين" className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
        </header>
        <div className="mx-auto grid max-w-[1100px] gap-3 p-3 print:block print:max-w-none print:p-0">
          <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className="jf-print-doc relative mx-auto w-full max-w-[980px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
            <header className="flex items-center justify-between gap-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
              <div>
                <b className="text-[17px] font-black">جيلكو للمصاعد</b>
                <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div>
              </div>
              <div className="text-left text-[11px] font-bold text-brand-navy-soft">عدد السجلات<br /><b dir="ltr" className="text-[13px] text-white">{filteredLogs.length}</b></div>
            </header>
            <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">سجل نشاط المستخدمين</h2></div>
            <p className="mb-3 text-center font-extrabold text-slate-600">
              {fromDate || toDate ? `الفترة: ${fromDate || '—'} إلى ${toDate || '—'}` : 'كل الفترات'}
              {filterUser !== 'all' && ` · المستخدم: ${filterUser}`}
              {filterModule !== 'all' && ` · القسم: ${filterModule}`}
            </p>
            {logTable(filteredLogs)}
            <div className="jf-keep mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600">
              {['إعداد', 'مراجعة', 'اعتماد'].map(s => <div key={s} className="border-t border-slate-400 pt-1.5">{s}</div>)}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
      <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
        <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><Activity size={17} className="text-brand-teal" /> سجل نشاط المستخدمين</h1>
        <div className="hidden max-w-[420px] flex-1 sm:block">
          <input title="بحث في السجل" type="text" placeholder="بحث بالإجراء أو التفاصيل أو المستخدم…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={voucherInputClass} />
        </div>
        {currentUser?.name && (
          <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
            <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-teal font-black text-white">{currentUser.name.trim().charAt(0) || 'م'}</span>
            <span className="hidden sm:inline">{currentUser.name}</span>
          </div>
        )}
      </header>

      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="m-0 font-bold text-slate-600">تتبع كافة العمليات والإجراءات التي تتم داخل النظام. الأسرار لا تظهر في هذا السجل.</p>
          <span className="flex-1" />
          <button title="تحديث السجل" onClick={loadLogs} className={voucherBtnClass}><RefreshCw size={15} /> تحديث</button>
          <button title={filteredLogs.length ? 'طباعة السجل' : 'لا توجد سجلات للطباعة'} onClick={() => setPrintView(true)} disabled={filteredLogs.length === 0} className={voucherBtnNavyClass}><Printer size={15} /> طباعة / PDF</button>
          {isAdmin && (
            <button title="مسح سجل النشاط" onClick={() => void handleClearLogs()} disabled={logs.length === 0} className={`${voucherBtnClass} border-red-300 text-red-700 hover:bg-red-50`}>
              <Trash2 size={15} /> مسح السجل
            </button>
          )}
        </div>

        {loading && <p role="status" className="m-0 font-bold text-slate-500">جارٍ تحميل سجل النشاط من الخادم…</p>}
        {showingLocalCopy && !loading && (
          <p role="status" className="m-0 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 font-bold text-amber-800">
            المعروض الآن نسخة محلية على هذا الجهاز فقط ({logs.length})، وليس سجل الخادم الكامل؛ اضغط «تحديث» لقراءة السجل الخادمي.
          </p>
        )}
        {loadError && (
          <p role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 font-bold text-red-800">
            {loadError}
            <button title="إعادة تحميل السجل" onClick={loadLogs} className={voucherBtnClass}><RefreshCw size={15} /> إعادة المحاولة</button>
          </p>
        )}
        <VoucherStats items={stats} />

        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>الفلاتر</h2>
          <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto]">
            <div className="col-span-2 lg:col-span-1">
              <label className={voucherLabelClass} htmlFor="activity-search">بحث</label>
              <div className="relative">
                <Search className="absolute right-2 top-2.5 text-slate-400" size={16} />
                <input id="activity-search" title="بحث في السجل" type="text" placeholder="الإجراء، التفاصيل، المستخدم، القسم…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={`${voucherInputClass} pr-8`} />
              </div>
            </div>
            <div>
              <label className={voucherLabelClass} htmlFor="activity-user">المستخدم</label>
              <select id="activity-user" title="تصفية بالمستخدم" value={filterUser} onChange={e => setFilterUser(e.target.value)} className={voucherInputClass}>
                <option value="all">جميع المستخدمين</option>
                {uniqueUsers.map(user => <option key={user} value={user}>{user}</option>)}
              </select>
            </div>
            <div>
              <label className={voucherLabelClass} htmlFor="activity-module">القسم</label>
              <select id="activity-module" title="تصفية بالقسم" value={filterModule} onChange={e => setFilterModule(e.target.value)} className={voucherInputClass}>
                <option value="all">جميع الأقسام</option>
                {uniqueModules.map(mod => <option key={mod} value={mod}>{mod}</option>)}
              </select>
            </div>
            <div>
              <label className={voucherLabelClass} htmlFor="activity-from">من تاريخ</label>
              <input id="activity-from" title="من تاريخ" type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className={voucherInputClass} />
            </div>
            <div>
              <label className={voucherLabelClass} htmlFor="activity-to">إلى تاريخ</label>
              <input id="activity-to" title="إلى تاريخ" type="date" value={toDate} onChange={e => setToDate(e.target.value)} className={voucherInputClass} />
            </div>
            <button title="مسح الفلاتر" onClick={clearFilters} disabled={!hasFilters} className={voucherBtnPrimaryClass}>مسح الفلاتر</button>
          </div>
          <p role="status" className="mb-0 mt-2 font-bold text-slate-500">النتائج: {filteredLogs.length} من {logs.length} معروض{showingLocalCopy ? ' (نسخة محلية)' : serverTotal !== null ? ` · إجمالي الخادم ${serverTotal}` : ''}</p>
        </section>

        <section className="overflow-hidden rounded-md border border-slate-300 bg-white">
          {logTable(pageSlice(filteredLogs, listPage))}
          <ListPager total={filteredLogs.length} page={listPage} onPage={setListPage} />
        </section>
      </div>
    </div>
  );
};
