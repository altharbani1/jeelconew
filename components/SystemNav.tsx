import React, { useState, useRef, useEffect } from 'react';
import { Bell, Search, LayoutDashboard, Calculator, Database, Users, Building, ShieldCheck, Menu, FileText, Receipt, Scale, ScrollText, Activity, TrendingUp, Wrench, Briefcase, Wallet, ShoppingBag, FileWarning, UserCog, FolderOpen, ClipboardCheck, Lock, QrCode, CloudRain, CloudOff, CheckCircle2, Wifi, X, Languages, LogOut, Crown } from 'lucide-react';
import { SystemView, Permission } from '../types';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useLanguage } from '../contexts/LanguageContext.tsx';
import { useNotifications } from '../lib/useNotifications';
import { voucherFontStyle } from './VoucherPrint.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';

interface SystemNavProps {
  currentView: SystemView;
  setView: (view: SystemView) => void;
  syncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
}

export const SystemNav: React.FC<SystemNavProps> = React.memo(({ currentView, setView, syncStatus = 'idle' }) => {
  const { currentUser, logout, hasPermission } = useAuth();
  const { t, toggleLanguage, language } = useLanguage();
  const { notifications, count } = useNotifications();
  const [showMobileNav, setShowMobileNav] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [navQuery, setNavQuery] = useState('');
  const debouncedNavQuery = useDebouncedValue(navQuery, 150);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const notificationButtonRef = useRef<HTMLButtonElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  // إغلاق الـ dropdown عند النقر خارجه
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const closeMobileNav = () => {
    setShowMobileNav(false);
    setShowNotifications(false);
  };

  const selectView = (view: SystemView) => {
    setView(view);
    closeMobileNav();
    if (menuButtonRef.current?.getClientRects().length) menuButtonRef.current.focus();
  };

  const navItems: { id: SystemView; label: string; icon: any; permission: Permission }[] = [
    { id: 'dashboard', label: t('dashboard'), icon: LayoutDashboard, permission: 'view_dashboard' },
    { id: 'manager_dashboard', label: (language === 'ar' ? 'لوحة المدير' : 'Manager dashboard'), icon: Crown, permission: 'view_manager_dashboard' },
    { id: 'customers', label: t('customers'), icon: Users, permission: 'view_customers' },
    { id: 'quotes', label: t('quotes'), icon: Calculator, permission: 'view_quotes' },
    { id: 'contracts', label: t('contracts'), icon: ScrollText, permission: 'view_contracts' },
    { id: 'projects', label: t('projects'), icon: Briefcase, permission: 'view_projects' },
    { id: 'invoices', label: t('invoices'), icon: FileText, permission: 'view_invoices' },
    { id: 'receipts', label: t('receipts'), icon: Receipt, permission: 'view_receipts' },
    { id: 'expenses', label: t('expenses'), icon: Wallet, permission: 'view_expenses' },
    { id: 'purchases', label: t('purchases'), icon: ShoppingBag, permission: 'view_purchases' },
    { id: 'inventory', label: (language === 'ar' ? 'المخزون' : 'Inventory'), icon: Database, permission: 'view_inventory' },
    { id: 'claims', label: t('claims'), icon: FileWarning, permission: 'view_claims' },
    { id: 'hr', label: t('hr'), icon: UserCog, permission: 'view_hr' },
    { id: 'documents', label: (language === 'ar' ? 'الوثائق' : 'Documents'), icon: FolderOpen, permission: 'view_documents' },
    { id: 'forms', label: t('forms'), icon: ClipboardCheck, permission: 'view_forms' },
    { id: 'users', label: t('users'), icon: Lock, permission: 'view_users' },
    { id: 'warranties', label: t('warranties'), icon: ShieldCheck, permission: 'view_warranties' },
    { id: 'smart_elevator', label: t('smart_elevator'), icon: QrCode, permission: 'view_smart_elevator' },
    { id: 'calculator', label: t('calculator'), icon: Scale, permission: 'view_calculator' },
    { id: 'financial_report', label: (language === 'ar' ? 'التقارير المالية' : 'Financial reports'), icon: TrendingUp, permission: 'view_reports' },
    { id: 'maintenance', label: (language === 'ar' ? 'الصيانة والتذاكر' : 'Maintenance and tickets'), icon: Wrench, permission: 'view_maintenance' },
    { id: 'company_profile', label: t('company_profile'), icon: Building, permission: 'view_company_profile' },
    { id: 'specs_manager', label: t('specs_manager'), icon: Database, permission: 'view_specs_manager' },
    { id: 'activity_log', label: (language === 'ar' ? 'السجلات' : 'Activity log'), icon: Activity, permission: 'view_activity_log' },
    { id: 'subcontracts', label: (language === 'ar' ? 'عقود الباطن' : 'Subcontracts'), icon: Building, permission: 'view_subcontracts' },
  ];

  const role = currentUser?.role || 'admin';
  const visibleItems = navItems.filter(item => (hasPermission(item.permission) || role === 'admin') && item.label.toLocaleLowerCase().includes(debouncedNavQuery.trim().toLocaleLowerCase()));
  const currentItem = navItems.find(item => item.id === currentView);

  return (
    <div
      style={voucherFontStyle} className="system-nav-shell pointer-events-auto relative z-50 shrink-0 bg-brand-navy text-[13px] text-white print:hidden md:w-56"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        if (showNotifications) {
          setShowNotifications(false);
          notificationButtonRef.current?.focus();
        } else if (showMobileNav) {
          closeMobileNav();
          menuButtonRef.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={menuButtonRef}
        aria-expanded={showMobileNav}
        aria-controls="system-nav-panel"
        onClick={() => showMobileNav ? closeMobileNav() : setShowMobileNav(true)}
        className="flex min-h-12 w-full items-center gap-2.5 border-b-[3px] border-brand-teal px-3 text-[13px] font-extrabold md:hidden"
      >
        <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded bg-brand-teal text-sm font-black">J</span>
        <span className="min-w-0 flex-1 truncate text-start">{language === 'ar' ? 'جيلكو المالية' : 'JEELCO Finance'}{currentItem ? ` — ${currentItem.label}` : ''}</span>
        {showMobileNav ? <X size={20} /> : <Menu size={20} />}
        <span>{language === 'ar' ? 'القائمة' : 'Menu'}</span>
      </button>
      <div
        id="system-nav-panel"
        className={`${showMobileNav ? 'flex' : 'hidden'} absolute inset-x-0 top-full max-h-[calc(100dvh-3rem)] flex-col bg-brand-navy px-3 py-3 md:static md:flex md:h-full md:max-h-none md:px-3 md:py-4`}
      >
        <div className="mb-3 hidden items-center gap-2.5 border-b border-white/10 pb-3 md:flex">
          <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded bg-brand-teal text-lg font-black">J</span>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-black">{language === 'ar' ? 'جيلكو المالية' : 'JEELCO Finance'}</p>
            <p className="truncate text-[11px] font-bold text-brand-navy-soft">{currentUser?.name || ''}{currentUser?.role ? ` · ${currentUser.role}` : ''}</p>
          </div>
        </div>
        <label className="relative mb-2 block w-full">
          <span className="sr-only">{language === 'ar' ? 'بحث في الأقسام' : 'Search sections'}</span>
          <Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-brand-navy-soft" />
          <input type="search" value={navQuery} onChange={e => setNavQuery(e.target.value)} placeholder={language === 'ar' ? 'بحث في الأقسام…' : 'Search sections…'}
            className="min-h-10 w-full rounded border border-white/20 bg-white/10 px-2.5 pe-8 text-[13px] font-bold text-white outline-none placeholder:text-brand-navy-soft focus:border-brand-teal focus:ring-2 focus:ring-brand-teal/40" />
        </label>

        {/* Cloud Status Indicator */}
        <div className="mb-2 w-full">
          <div role="status" aria-live="polite" className={`flex items-center justify-center gap-1 py-1.5 rounded text-[11px] font-bold border transition-all duration-500 ${syncStatus === 'syncing' ? 'bg-blue-600 text-white border-blue-400 animate-pulse' :
            syncStatus === 'synced' ? 'bg-green-600 text-white border-green-400' :
              syncStatus === 'error' ? 'bg-red-600 text-white border-red-400' :
                'bg-emerald-900/80 text-emerald-400 border-emerald-700' // Connected/Idle state
            }`}>
            {syncStatus === 'syncing' ? <CloudRain size={12} /> :
              syncStatus === 'error' ? <CloudOff size={12} /> :
                syncStatus === 'synced' ? <CheckCircle2 size={12} /> :
                  <Wifi size={12} />}
            <span>
              {syncStatus === 'syncing' ? (language === 'ar' ? 'جاري المزامنة' : 'Syncing') :
                syncStatus === 'synced' ? (language === 'ar' ? 'تم الحفظ' : 'Saved') :
                  syncStatus === 'error' ? (language === 'ar' ? 'فشل الاتصال' : 'Connection failed') :
                    (language === 'ar' ? 'متصل بالسحابة' : 'Connected')}
            </span>
          </div>
        </div>

        <nav aria-label={language === 'ar' ? 'التنقل الرئيسي' : 'Main navigation'} className="system-nav-links min-h-0 w-full flex-1 grid grid-cols-2 content-start gap-1 overflow-y-auto pb-3 md:flex md:flex-col">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentView === item.id;
            return (
              <button
                title={item.label}
                aria-current={isActive ? 'page' : undefined}
                key={item.id}
                onClick={() => selectView(item.id)}
                className={`flex min-h-11 w-full shrink-0 items-center gap-2 rounded px-2.5 py-2 text-start transition md:min-h-10 ${isActive
                  ? 'bg-brand-teal font-black text-white'
                  : 'font-bold text-brand-navy-pale hover:bg-white/10 hover:text-white'
                  }`}
              >
                <Icon size={17} strokeWidth={isActive ? 2.5 : 1.8} className="shrink-0" />
                <span className="min-w-0 flex-1 break-words text-[13px] leading-tight">
                  {item.label}
                </span>
              </button>
            );
          })}
          {visibleItems.length === 0 && <p className="col-span-2 px-2 py-4 text-center text-xs font-bold text-brand-navy-soft">{language === 'ar' ? 'لا توجد أقسام مطابقة.' : 'No matching sections.'}</p>}
        </nav>

        <div className="mt-auto grid w-full shrink-0 grid-cols-3 items-center gap-1 border-t border-white/10 pt-2">

          {/* Notifications Bell */}
          <div className="relative" ref={notifRef}>
            <button
              ref={notificationButtonRef}
              aria-expanded={showNotifications}
              aria-controls={showNotifications ? "system-notifications" : undefined}
              onClick={() => setShowNotifications(p => !p)}
              className="flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded p-1.5 font-bold text-brand-navy-pale transition hover:bg-white/10 hover:text-white relative"
              title={language === 'ar' ? 'الإشعارات' : 'Notifications'}
            >
              <div className="relative">
                <Bell size={18} />
                {count > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[9px] font-black rounded-full w-4 h-4 flex items-center justify-center animate-pulse">
                    {count > 9 ? '9+' : count}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-extrabold">{language === 'ar' ? 'تنبيهات' : 'Alerts'}</span>
            </button>

            {/* Dropdown */}
            {showNotifications && (
              <div id="system-notifications" className="fixed inset-x-2 top-14 md:absolute md:inset-x-auto md:top-auto md:bottom-0 md:start-full md:ms-2 md:w-80 overflow-hidden rounded-md border border-slate-300 bg-white text-brand-ink z-[9999]">
                <div className="flex items-center justify-between border-b-[3px] border-brand-teal bg-brand-navy px-3 py-2 text-white">
                  <span className="font-black text-sm">{language === 'ar' ? 'الإشعارات' : 'Notifications'} {count > 0 && `(${count})`}</span>
                  <button title={language === 'ar' ? 'إغلاق الإشعارات' : 'Close notifications'} onClick={() => { setShowNotifications(false); notificationButtonRef.current?.focus(); }} className="p-2 text-white/60 hover:text-white"><X size={16} /></button>
                </div>
                <div className="max-h-[min(20rem,calc(100dvh-8rem))] overflow-y-auto divide-y divide-gray-100">
                  {notifications.length === 0 && (
                    <div className="p-6 text-center text-gray-400 text-sm">{language === 'ar' ? 'لا توجد تنبيهات' : 'No notifications'}</div>
                  )}
                  {notifications.map(n => (
                    <button
                      title={n.title}
                      key={n.id}
                      onClick={() => { if (n.actionView) selectView(n.actionView as SystemView); else setShowNotifications(false); }}
                      className={`w-full text-start p-3 hover:bg-slate-50 transition-colors flex items-start gap-2 ${n.severity === 'critical' ? 'border-s-4 border-red-500' :
                        n.severity === 'warning' ? 'border-s-4 border-amber-500' : 'border-s-4 border-brand-teal'
                        }`}
                    >
                      <div className={`mt-0.5 w-2 h-2 rounded-full shrink-0 ${n.severity === 'critical' ? 'bg-red-500' :
                        n.severity === 'warning' ? 'bg-amber-500' : 'bg-brand-teal'
                        }`} />
                      <div>
                        <p className="text-xs font-bold text-gray-800">{n.title}</p>
                        <p className="text-[11px] text-gray-500">{n.description}</p>
                        {n.date && <p className="text-[10px] text-gray-400 mt-0.5">{n.date}</p>}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            onClick={toggleLanguage}
            className="flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded p-1.5 font-bold text-brand-navy-pale transition hover:bg-white/10 hover:text-white"
            title={language === 'ar' ? 'Switch to English' : 'تغيير للعربية'}
          >
            <Languages size={18} />
            <span className="text-[11px] font-extrabold uppercase">{language === 'ar' ? 'English' : 'عربي'}</span>
          </button>

          <button
            onClick={logout}
            className="flex min-h-11 w-full items-center justify-center rounded p-1.5 text-red-300 transition hover:bg-red-500/15 hover:text-red-200"
            title={t('logout')}
          >
            <LogOut size={18} />
          </button>
        </div>
      </div>
      <nav aria-label={language === 'ar' ? 'تنقل سريع' : 'Quick navigation'}
        className="fixed inset-x-0 bottom-0 z-50 flex bg-brand-navy pb-[env(safe-area-inset-bottom)] print:hidden md:hidden">
        {[
          navItems.find(item => item.id === 'manager_dashboard'),
          navItems.find(item => item.id === 'projects'),
          navItems.find(item => item.id === 'invoices'),
          navItems.find(item => item.id === 'claims'),
        ].filter((item): item is NonNullable<typeof item> => Boolean(item)
          && (hasPermission(item!.permission) || role === 'admin')).map(item => {
          const Icon = item.icon;
          const isActive = currentView === item.id;
          return (
            <button key={item.id} type="button" onClick={() => selectView(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-extrabold ${isActive ? 'bg-brand-teal/50 text-white' : 'text-brand-navy-pale'}`}>
              <Icon size={17} />
              <span className="max-w-full truncate">{item.label}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => setShowMobileNav(true)}
          className="flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-extrabold text-brand-navy-pale">
          <Menu size={17} />
          <span>{language === 'ar' ? 'المزيد' : 'More'}</span>
        </button>
      </nav>
    </div>
  );
});
