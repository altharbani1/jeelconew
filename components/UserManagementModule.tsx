
import { createPortal } from 'react-dom';
import React, { useState, useEffect, useMemo } from 'react'; // UserManagementModule
import { useLanguage } from '../contexts/LanguageContext';
import { useAuth } from '../contexts/AuthContext.tsx';
import { User, UserRole, ROLE_PERMISSIONS, Permission, ALL_PERMISSIONS } from '../types';
import { Plus, Edit, Trash2, ShieldCheck, Check, X, Key, Eye, EyeOff, Save, Search, Smartphone } from 'lucide-react';
import { supabase } from '../services/supabaseClient';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { maskPhone } from '../lib/companyAssets.mjs';
import { useConfirm } from './AppFeedback.tsx';

import {
    voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass,
    voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass,
    voucherIconBtnClass, VoucherStats, VoucherBadge,
} from './VoucherPrint.tsx';

const ROLE_LABELS: Record<UserRole, string> = {
    admin: 'مدير النظام (Admin)',
    sales: 'مبيعات (Sales)',
    accountant: 'محاسب (Accountant)',
    technician: 'فني / مشاريع',
    manager: 'مدير (Manager)'
};

const permissionLabel = (permission: Permission) =>
    ALL_PERMISSIONS.find(p => p.id === permission)?.label || permission;

const effectivePermissions = (user: User): Permission[] =>
    user.role === 'admin'
        ? ALL_PERMISSIONS.map(p => p.id)
        : Array.isArray(user.customPermissions)
            ? user.customPermissions
            : (ROLE_PERMISSIONS[user.role] || []);

export const UserManagementModule: React.FC<{ onTechnicianClose?: (created: boolean, accountId?: string, employeeId?: string) => void; technicianEmployees?: { id: string; name: string }[] }> = ({ onTechnicianClose, technicianEmployees = [] }) => {
    const confirmAction = useConfirm();
    const { language } = useLanguage();
    const t = (ar: string, en: string, ur: string) => onTechnicianClose ? ({ ar, en, ur }[language] || ar) : ar;
    const { users, addUser, updateUser, deleteUser, currentUser } = useAuth();
    const [showForm, setShowForm] = useState(!!onTechnicianClose);
    const [editingUser, setEditingUser] = useState<Partial<User>>(onTechnicianClose ? { role: 'technician', status: 'active' } : {});
    const [technicianEmployee, setTechnicianEmployee] = useState('');
    const [saveError, setSaveError] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const debouncedSearch = useDebouncedValue(searchTerm);
    const { page: listPage, setPage: setListPage } = useListPage([debouncedSearch]);
    const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
    const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
    const [showPassword, setShowPassword] = useState(false);
    const closeForm = (created = false, accountId?: string) => {
        setSaveError('');
        setShowForm(false);
        setPassword('');
        setShowPassword(false);
        onTechnicianClose?.(created, accountId, technicianEmployee);
    };

    // Local state for permissions checklist
    const [selectedPermissions, setSelectedPermissions] = useState<Permission[]>([]);
    const [saving, setSaving] = useState(false);
    const [password, setPassword] = useState('');
    const [loginPhones, setLoginPhones] = useState<Record<string, string>>({});
    // Masked WhatsApp-login directory + real last-login (admin/manager):
    // full numbers stay admin-only via auth-otp listPhones, but the card
    // must not claim "no WhatsApp number / never signed in" for a manager
    // who actually signs in by phone.
    const [loginDirectory, setLoginDirectory] = useState<Record<string, { maskedPhone: string; lastLoginAt: string | null }>>({});
    // Until the directory read settles the card must not claim
    // "لا رقم دخول واتساب / لم يسجل دخول": that flickered on every
    // sync before the real masked phone and last login arrived.
    const [directoryState, setDirectoryState] = useState<'loading' | 'ready' | 'error'>('loading');
    const otpAdminCall = async (body: Record<string, unknown>) => {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) throw new Error('انتهت الجلسة. سجل الدخول مجددًا.');
        const res = await fetch('/.netlify/functions/auth-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) throw new Error(data?.error || 'تعذر إدارة رقم الدخول.');
        return data;
    };
    useEffect(() => {
        if (onTechnicianClose) return;
        let disposedDir = false;
        setDirectoryState('loading');
        // supabase.rpc returns a PromiseLike (no .catch); wrap it so a
        // rejected read settles the card into its error state.
        Promise.resolve(supabase.rpc('user_login_directory')).then(({ data, error }) => {
            if (disposedDir) return;
            if (error || !Array.isArray(data)) { setDirectoryState('error'); return; }
            setLoginDirectory(Object.fromEntries(data.map((r: any) => [r.user_id,
                { maskedPhone: r.masked_phone || '', lastLoginAt: r.last_login_at || null }])));
            setDirectoryState('ready');
        }).catch(() => { if (!disposedDir) setDirectoryState('error'); });
        return () => { disposedDir = true; };
    }, [onTechnicianClose, currentUser?.id]);
    useEffect(() => {
        if (onTechnicianClose || currentUser?.role !== 'admin') return;
        let disposed = false;
        otpAdminCall({ action: 'listPhones' })
            .then(data => { if (!disposed) setLoginPhones(Object.fromEntries((data.phones || []).map((r: any) => [r.userId, r.phone]))); })
            .catch(() => { /* OTP may not be configured yet; email login remains available. */ });
        return () => { disposed = true; };
    }, [onTechnicianClose, currentUser?.id, currentUser?.role]);

    // When opening form or changing role, load initial permissions
    useEffect(() => {
        if (showForm && editingUser.role) {
            if (Array.isArray(editingUser.customPermissions)) {
                setSelectedPermissions(editingUser.customPermissions);
            } else {
                // Load default from role if no custom permissions are set
                const defaultPerms = ROLE_PERMISSIONS[editingUser.role] || [];
                setSelectedPermissions(defaultPerms);
            }
        }
    }, [showForm, editingUser.role, editingUser.customPermissions]);

    const handleSave = async () => {
        if (saving) return;
        setSaveError('');
        if (onTechnicianClose && !technicianEmployees.some(t => t.id === technicianEmployee)) {
            setSaveError(t('اختر موظفاً فنياً نشطاً غير مرتبط بحساب آخر', 'Select an available technician', 'دستیاب ٹیکنیشن منتخب کریں'));
            return;
        }
        if (!editingUser.username || !editingUser.name || !editingUser.role) {
            setSaveError(t('يرجى ملء كافة الحقول المطلوبة', 'Complete all required fields', 'تمام ضروری خانے پُر کریں'));
            return;
        }

        const email = editingUser.username.trim().toLowerCase();
        const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
        if (!emailPattern.test(email)) {
            setSaveError(t('أدخل بريدًا إلكترونيًا صحيحًا مثل name@company.com', 'Enter a valid email address', 'درست ای میل درج کریں'));
            return;
        }

        // Check if permissions differ from default role permissions (without mutating state or role defaults)
        const defaultPerms = ROLE_PERMISSIONS[editingUser.role] || [];
        const isCustom = JSON.stringify([...selectedPermissions].sort()) !== JSON.stringify([...defaultPerms].sort());

        const { password: _legacyPassword, ...safeEditingUser } = editingUser as User;
        const userToSave: User = {
            ...safeEditingUser,
            name: editingUser.name?.trim() || '',
            username: email,
            customPermissions: !onTechnicianClose && isCustom ? selectedPermissions : undefined // Only save if custom
        };

        setSaving(true);
        try {
        if (editingUser.id) {
            await updateUser(userToSave, password.trim() || undefined);
            if (!onTechnicianClose && currentUser?.role === 'admin') {
                const saved = await otpAdminCall({ action: 'setPhone', userId: editingUser.id, phone: editingUser.phone || '' });
                setLoginPhones(prev => ({ ...prev, [editingUser.id as string]: saved.phone || '' }));
            }
        } else {
            if (password.trim().length < 12 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
                setSaveError(t('يجب أن تتكون كلمة المرور المؤقتة من 12 حرفًا على الأقل مع أحرف وأرقام', 'Use at least 12 characters with letters and digits', 'کم از کم 12 حروف مع حروف و اعداد'));
                return;
            }
            const newUser: User = {
                ...userToSave,
                id: `USR-${Date.now()}`,
                status: editingUser.status || 'active'
            };
            const accountId = await addUser(newUser, password.trim(), onTechnicianClose ? technicianEmployee : undefined);
            if (!onTechnicianClose && currentUser?.role === 'admin' && editingUser.phone?.trim()) {
                const saved = await otpAdminCall({ action: 'setPhone', userId: accountId, phone: editingUser.phone });
                setLoginPhones(prev => ({ ...prev, [accountId]: saved.phone || '' }));
            }
            closeForm(true, accountId);
            setEditingUser({});
            return;
        }
        closeForm(true);
        setEditingUser({});
        } catch (error: any) {
            setSaveError(error?.message || 'تعذر حفظ المستخدم في قاعدة البيانات');
        } finally { setSaving(false); }
    };

    const adminCount = users.filter(u => u.role === 'admin' && u.status === 'active').length;
    const deleteBlockReason = (user: User) =>
        user.id === currentUser?.id ? 'لا يمكنك حذف حسابك الحالي'
            : user.role === 'admin' && adminCount <= 1 ? 'لا يمكن حذف آخر مدير نظام نشط'
                : '';

    const handleDelete = async (user: User) => {
        if (deleteBlockReason(user)) return;
        if (await confirmAction({ title: `تعطيل حساب ${user.name}`, message: 'سيتم تعطيل الحساب ومنعه من الدخول مع حفظ سجلاته.', confirmLabel: 'تعطيل الحساب', danger: true })) {
            deleteUser(user.id).catch((error: any) => alert(error?.message || 'تعذر تعطيل المستخدم'));
        }
    };

    const togglePermission = (perm: Permission) => {
        setSelectedPermissions(prev =>
            prev.includes(perm)
                ? prev.filter(p => p !== perm)
                : [...prev, perm]
        );
    };

    const viewPermissions = ALL_PERMISSIONS.filter(p => p.type === 'view');
    const actionPermissions = ALL_PERMISSIONS.filter(p => p.type === 'action');

    const filteredUsers = useMemo(() => users.filter(user =>
        (roleFilter === 'all' || user.role === roleFilter)
        && (statusFilter === 'all' || user.status === statusFilter)
        && (!debouncedSearch || user.name.includes(debouncedSearch) || user.username.toLowerCase().includes(debouncedSearch.toLowerCase()))
    ), [users, roleFilter, statusFilter, debouncedSearch]);

    const permissionGroup = (title: string, perms: typeof ALL_PERMISSIONS, tone: 'view' | 'action') => (
        <div>
            <h5 className="mb-2 inline-block rounded bg-slate-100 px-2 py-1 text-xs font-black text-slate-600">{title}</h5>
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 md:grid-cols-3">
                {perms.map(perm => {
                    const checked = selectedPermissions.includes(perm.id);
                    return (
                        <label key={perm.id} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded border px-2 py-1.5 transition ${checked ? (tone === 'view' ? 'border-brand-teal/50 bg-brand-teal-soft' : 'border-amber-300 bg-amber-50') : 'border-slate-300 bg-white hover:bg-slate-50'}`}>
                            <span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${checked ? (tone === 'view' ? 'border-brand-teal bg-brand-teal' : 'border-amber-600 bg-amber-600') : 'border-slate-300 bg-white'}`}>
                                {checked && <Check size={12} className="text-white" />}
                            </span>
                            <input title={`صلاحية: ${perm.label}`} type="checkbox" className="hidden" checked={checked} onChange={() => togglePermission(perm.id)} />
                            <span className={`text-xs font-extrabold ${checked ? 'text-slate-900' : 'text-slate-600'}`}>{perm.label}</span>
                        </label>
                    );
                })}
            </div>
        </div>
    );

    const userCard = (user: User) => {
        const perms = effectivePermissions(user);
        const viewCount = perms.filter(id => ALL_PERMISSIONS.find(p => p.id === id)?.type === 'view').length;
        const actionCount = perms.length - viewCount;
        const blocked = deleteBlockReason(user);
        return (
            <article key={user.id} className="flex flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
                <div className="flex items-start justify-between gap-2 p-3">
                    <div className="flex min-w-0 gap-2.5">
                        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-lg font-black text-white ${user.role === 'admin' ? 'bg-brand-navy' : 'bg-brand-teal'}`}>
                            {user.name.charAt(0)}
                        </span>
                        <div className="min-w-0">
                            <h3 className="m-0 break-words font-black text-slate-900">{user.name}{user.id === currentUser?.id && <span className="text-xs font-extrabold text-brand-teal"> (أنت)</span>}</h3>
                            <p className="m-0 break-all font-bold tabular-nums text-slate-500" dir="ltr">{user.username}</p>
                            {!onTechnicianClose && <p className="m-0 mt-0.5 flex items-center gap-1 font-bold tabular-nums text-slate-500"><Smartphone size={13} className="text-brand-teal" /> {(loginDirectory[user.id]?.maskedPhone || (loginPhones[user.id] ? maskPhone(loginPhones[user.id]) : '')) ? <span dir="ltr">{loginDirectory[user.id]?.maskedPhone || maskPhone(loginPhones[user.id])}</span> : directoryState === 'loading' ? 'جارٍ التحقق من رقم الدخول…' : directoryState === 'error' ? 'تعذر التحقق من رقم الدخول' : 'لا رقم دخول واتساب'}</p>}
                        </div>
                    </div>
                    <VoucherBadge tone={user.status === 'active' ? 'ok' : 'out'}>{user.status === 'active' ? 'نشط' : 'متوقف'}</VoucherBadge>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2">
                    <span className="flex items-center gap-1 font-black text-brand-navy"><Key size={13} /> {ROLE_LABELS[user.role] || user.role}</span>
                    <span className="font-bold tabular-nums text-slate-500">{(loginDirectory[user.id]?.lastLoginAt || user.lastLogin) ? `آخر دخول: ${new Date(loginDirectory[user.id]?.lastLoginAt || user.lastLogin as string).toLocaleDateString('en-GB')}` : directoryState === 'loading' ? 'جارٍ التحقق من آخر دخول…' : directoryState === 'error' ? 'تعذر التحقق من آخر دخول' : 'لم يسجل دخول'}</span>
                </div>

                <div className="flex-1 border-t border-slate-200 px-3 py-2.5">
                    {user.role === 'admin' ? (
                        <p className="m-0 flex items-center gap-1 font-black text-brand-navy"><ShieldCheck size={14} className="text-brand-teal" /> جميع الصلاحيات ({perms.length}) — مدير النظام</p>
                    ) : (
                        <>
                            <p className="m-0 font-extrabold text-slate-700">
                                {Array.isArray(user.customPermissions)
                                    ? <span className="text-amber-700">صلاحيات مخصصة يدويًا</span>
                                    : 'صلاحيات الدور الافتراضية'}
                                {' '}· عرض {viewCount} · إدارية {actionCount} · المجموع {perms.length}
                            </p>
                            {perms.length > 0 ? (
                                <details className="mt-1.5">
                                    <summary className="min-h-8 cursor-pointer py-1 font-extrabold text-brand-teal">عرض الصلاحيات بالتفصيل</summary>
                                    <div className="mt-1 flex flex-wrap gap-1">
                                        {perms.map(id => (
                                            <span key={id} className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-extrabold text-slate-700">{permissionLabel(id)}</span>
                                        ))}
                                    </div>
                                </details>
                            ) : (
                                <p className="mb-0 mt-1 font-bold text-red-700">لا صلاحيات مفعّلة لهذا المستخدم.</p>
                            )}
                        </>
                    )}
                </div>

                <div className="flex gap-2 border-t border-slate-200 bg-slate-50 p-2">
                    <button title="تعديل المستخدم" onClick={() => { setEditingUser({ ...user, phone: loginPhones[user.id] || '' }); setPassword(''); setShowPassword(false); setShowForm(true); }} className={`${voucherBtnClass} flex-1`}>
                        <Edit size={14} /> تعديل
                    </button>
                    <button title={blocked || 'حذف المستخدم'} disabled={Boolean(blocked)} onClick={() => void handleDelete(user)}
                        className={`${voucherBtnClass} flex-1 border-red-300 text-red-700 hover:bg-red-50`}>
                        <Trash2 size={14} /> حذف
                    </button>
                </div>
                {blocked && <p className="m-0 border-t border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-500">{blocked}.</p>}
            </article>
        );
    };

    return (
        <div className={onTechnicianClose ? undefined : 'flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink'} dir={onTechnicianClose ? undefined : 'rtl'} style={onTechnicianClose ? undefined : voucherFontStyle}>
            {!onTechnicianClose && (
                <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                    <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><ShieldCheck size={17} className="text-brand-teal" /> إدارة المستخدمين والصلاحيات</h1>
                    <div className="hidden max-w-[420px] flex-1 sm:block">
                        <input title="بحث المستخدمين" type="text" placeholder="بحث بالاسم أو البريد…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={voucherInputClass} />
                    </div>
                    {currentUser?.name && (
                        <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
                            <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-teal font-black text-white">{currentUser.name.trim().charAt(0) || 'م'}</span>
                            <span className="hidden sm:inline">{currentUser.name}</span>
                        </div>
                    )}
                </header>
            )}

            <div className={onTechnicianClose ? undefined : 'mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3'}>
                {!onTechnicianClose && <>
                    <div className="flex flex-wrap items-center gap-2">
                        <p className="m-0 font-bold text-slate-600">إضافة مستخدمي النظام وتحديد صلاحيات الوصول بدقة. كلمات المرور لا تظهر هنا ولا تُحفظ في المتصفح.</p>
                        <span className="flex-1" />
                        <button title="إضافة مستخدم جديد" onClick={() => { setEditingUser({ role: 'sales', status: 'active' }); setPassword(''); setShowPassword(false); setShowForm(true); }} className={voucherBtnPrimaryClass}>
                            <Plus size={15} /> مستخدم جديد
                        </button>
                    </div>

                    <VoucherStats items={[
                        { label: 'إجمالي المستخدمين', value: String(users.length) },
                        { label: 'نشطون', value: String(users.filter(u => u.status === 'active').length), tone: 'teal' },
                        { label: 'متوقفون', value: String(users.filter(u => u.status !== 'active').length), tone: 'red' },
                        { label: 'مدراء النظام النشطون', value: String(adminCount) },
                    ]} />

                    <section className={voucherSectionClass}>
                        <h2 className={voucherSectionTitleClass}>الفلاتر</h2>
                        <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr]">
                            <div className="col-span-2 lg:col-span-1">
                                <label className={voucherLabelClass} htmlFor="users-search">بحث</label>
                                <div className="relative">
                                    <Search className="absolute right-2 top-2.5 text-slate-400" size={16} />
                                    <input id="users-search" title="بحث المستخدمين" type="text" placeholder="الاسم أو البريد الإلكتروني…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={`${voucherInputClass} pr-8`} />
                                </div>
                            </div>
                            <div>
                                <label className={voucherLabelClass} htmlFor="users-role-filter">الدور</label>
                                <select id="users-role-filter" title="تصفية بالدور" value={roleFilter} onChange={e => setRoleFilter(e.target.value as typeof roleFilter)} className={voucherInputClass}>
                                    <option value="all">جميع الأدوار</option>
                                    {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className={voucherLabelClass} htmlFor="users-status-filter">الحالة</label>
                                <select id="users-status-filter" title="تصفية بالحالة" value={statusFilter} onChange={e => setStatusFilter(e.target.value as typeof statusFilter)} className={voucherInputClass}>
                                    <option value="all">الكل</option>
                                    <option value="active">نشط</option>
                                    <option value="inactive">متوقف</option>
                                </select>
                            </div>
                        </div>
                        <p role="status" className="mb-0 mt-2 font-bold text-slate-500">المستخدمون المعروضون: {filteredUsers.length} من {users.length}</p>
                    </section>

                    {filteredUsers.length === 0
                        ? <p role="status" className="m-0 rounded-md border border-slate-300 bg-white p-10 text-center font-bold text-slate-400">لا يوجد مستخدمون يطابقون البحث والفلاتر.</p>
                        : <><div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{pageSlice(filteredUsers, listPage).map(userCard)}</div><ListPager total={filteredUsers.length} page={listPage} onPage={setListPage} /></>}
                </>}

                {/* Modal Form */}
                {showForm && createPortal(
                    <div role="dialog" aria-modal="true" aria-label={onTechnicianClose ? 'إنشاء حساب فني' : 'المستخدم'}
                        className="fixed inset-0 z-[9999] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
                        <div style={voucherFontStyle} className={`flex max-h-[95dvh] w-full ${onTechnicianClose ? 'max-w-md' : 'max-w-4xl'} flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] text-brand-ink sm:rounded-md`}>
                            {/* Header with save on top */}
                            <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                                <h3 className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy">
                                    {editingUser.id ? <Edit size={16} className="text-brand-teal" /> : <Plus size={16} className="text-brand-teal" />}
                                    {editingUser.id ? 'تعديل بيانات وصلاحيات المستخدم' : onTechnicianClose ? t('إنشاء حساب فني', 'Create technician account', 'ٹیکنیشن اکاؤنٹ بنائیں') : 'إضافة مستخدم جديد'}
                                </h3>
                                <span className="flex-1" />
                                <button title="حفظ المستخدم" disabled={saving || (!!onTechnicianClose && !technicianEmployee)} onClick={handleSave} className={voucherBtnPrimaryClass}>
                                    <Save size={15} /> {saving ? t('جارٍ الحفظ...', 'Saving…', 'محفوظ ہو رہا ہے') : t('حفظ التغييرات', 'Save', 'محفوظ کریں')}
                                </button>
                                <button title="إغلاق النافذة" disabled={saving} onClick={() => closeForm()} className={voucherIconBtnClass}><X size={16} /></button>
                            </div>

                            <div className="flex-1 overflow-y-auto p-3">
                                <div className={onTechnicianClose ? '' : 'grid grid-cols-1 items-start gap-4 lg:grid-cols-3'}>
                                    {/* Basic Info */}
                                    <div className="grid gap-3 lg:col-span-1">
                                        <h4 className={voucherSectionTitleClass}>{t('البيانات الأساسية', 'Account details', 'اکاؤنٹ کی تفصیلات')}</h4>
                                        {onTechnicianClose && (
                                            <div>
                                                <label className={voucherLabelClass} htmlFor="user-technician-employee">{t('الموظف المرتبط بالحساب', 'Employee linked to account', 'اکاؤنٹ سے منسلک ملازم')}</label>
                                                <select id="user-technician-employee" className={voucherInputClass} required disabled={saving} value={technicianEmployee}
                                                    onChange={e => {
                                                        const id = e.target.value;
                                                        setTechnicianEmployee(id);
                                                        setEditingUser({ ...editingUser, name: technicianEmployees.find(t => t.id === id)?.name || '' });
                                                    }}>
                                                    <option value="">{technicianEmployees.length ? t('اختر موظفاً نشطاً', 'Select active employee', 'فعال ملازم منتخب کریں') : t('لا يوجد فني مؤهل متاح للربط', 'No eligible technicians available', 'کوئی اہل ٹیکنیشن دستیاب نہیں')}</option>
                                                    {technicianEmployees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                                                </select>
                                            </div>
                                        )}
                                        <div>
                                            <label className={voucherLabelClass} htmlFor="user-name">{t('الاسم الكامل', 'Full name', 'پورا نام')}</label>
                                            <input id="user-name" title="الاسم الكامل" type="text" value={editingUser.name || ''} onChange={e => setEditingUser({ ...editingUser, name: e.target.value })} className={voucherInputClass} />
                                        </div>
                                        <div>
                                            <label className={voucherLabelClass} htmlFor="user-email">{t('البريد الإلكتروني للمستخدم', 'Email', 'ای میل')}</label>
                                            <input id="user-email" title="البريد الإلكتروني للمستخدم" type="email" inputMode="email" autoComplete="email" placeholder="name@company.com" value={editingUser.username || ''} onChange={e => setEditingUser({ ...editingUser, username: e.target.value })} className={`${voucherInputClass} tabular-nums`} dir="ltr" />
                                        </div>
                                        {!onTechnicianClose && (
                                        <div>
                                            <label className={voucherLabelClass} htmlFor="user-login-phone">رقم الجوال لدخول واتساب OTP</label>
                                            <input id="user-login-phone" title="رقم الجوال لدخول واتساب" type="tel" inputMode="tel" autoComplete="tel" placeholder="05xxxxxxxx"
                                                value={editingUser.phone || ''} onChange={e => setEditingUser({ ...editingUser, phone: e.target.value })}
                                                className={`${voucherInputClass} tabular-nums`} dir="ltr" />
                                            <p className="mb-0 mt-1 font-bold text-slate-500">اختياري. اتركه فارغًا لإلغاء دخول الجوال، ويبقى البريد متاحًا دائمًا.</p>
                                        </div>
                                        )}
                                        <div>
                                            <label className={voucherLabelClass} htmlFor="user-password">{t('كلمة المرور', 'Password', 'پاس ورڈ')}</label>
                                            <div className="flex gap-1">
                                                <input id="user-password" title="كلمة المرور المؤقتة" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}
                                                    placeholder={editingUser.id ? 'ترك فارغاً للإبقاء على الحالية' : t('12 حرفًا على الأقل مع أحرف وأرقام', 'At least 12 characters with letters and digits', 'کم از کم 12 حروف')}
                                                    autoComplete="new-password" className={`${voucherInputClass} tabular-nums`} dir="ltr" />
                                                <button type="button" title={showPassword ? 'إخفاء كلمة المرور المدخلة' : 'إظهار كلمة المرور المدخلة'} aria-pressed={showPassword}
                                                    onClick={() => setShowPassword(v => !v)} className={voucherIconBtnClass}>
                                                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                                                </button>
                                            </div>
                                            <p className="mb-0 mt-1 font-bold text-slate-500">
                                                {t('لا تُحفظ كلمة المرور داخل المتصفح أو النسخ السحابية، ولا تظهر بعد الحفظ.', 'The app does not store passwords in browser storage or backups.', 'ایپ براؤزر یا بیک اپ میں پاس ورڈ محفوظ نہیں کرتی۔')}
                                                {!editingUser.id && password.length > 0 && password.length < 12 && <span className="text-red-700"> ({password.length}/12)</span>}
                                            </p>
                                        </div>

                                        {!onTechnicianClose && <>
                                            <div>
                                                <label className={voucherLabelClass} htmlFor="user-role">الصلاحية / الدور (Role)</label>
                                                <select id="user-role" disabled={editingUser.role === 'technician'} title="دور المستخدم"
                                                    value={editingUser.role || 'sales'}
                                                    onChange={e => {
                                                        const newRole = e.target.value as UserRole;
                                                        setEditingUser({ ...editingUser, role: newRole, customPermissions: undefined }); // Reset custom on role change
                                                        setSelectedPermissions(ROLE_PERMISSIONS[newRole] || []); // Reset UI checks
                                                    }}
                                                    className={voucherInputClass}>
                                                    {Object.entries(ROLE_LABELS).filter(([k]) => k !== 'technician' || editingUser.role === k).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                                </select>
                                                <p className="mb-0 mt-1 font-bold text-slate-500">تغيير الدور يعيد ضبط الصلاحيات إلى الافتراضي.</p>
                                            </div>
                                            <div>
                                                <label className={voucherLabelClass} htmlFor="user-status">حالة الحساب</label>
                                                <select id="user-status" disabled={editingUser.role === 'technician'} title="حالة الحساب" value={editingUser.status || 'active'}
                                                    onChange={e => setEditingUser({ ...editingUser, status: e.target.value as any })} className={voucherInputClass}>
                                                    <option value="active">نشط (يمكنه الدخول)</option>
                                                    <option value="inactive">موقوف (ممنوع من الدخول)</option>
                                                </select>
                                            </div>
                                        </>}
                                    </div>

                                    {/* Permissions Grid */}
                                    <div hidden={!!onTechnicianClose} className="mt-4 lg:col-span-2 lg:mt-0">
                                        <div className="mb-2 flex flex-wrap items-center gap-2">
                                            <h4 className={`${voucherSectionTitleClass} mb-0 flex items-center gap-1.5`}><Key size={15} /> التحكم في الصلاحيات</h4>
                                            <span className="flex-1" />
                                            {editingUser.role === 'admin' ? (
                                                <span className="font-black text-brand-navy">المسؤول لديه كافة الصلاحيات تلقائيًا</span>
                                            ) : (
                                                <>
                                                    <span className="font-extrabold text-slate-600">المحدد: <b className="tabular-nums text-brand-teal">{selectedPermissions.length}</b> من {ALL_PERMISSIONS.length}</span>
                                                    <button type="button" title="إعادة صلاحيات الدور الافتراضية" onClick={() => setSelectedPermissions(ROLE_PERMISSIONS[editingUser.role || 'sales'] || [])} className={voucherBtnClass}>افتراضي الدور</button>
                                                    <button type="button" title="مسح كل الصلاحيات" onClick={() => setSelectedPermissions([])} className={voucherBtnClass}>مسح الكل</button>
                                                </>
                                            )}
                                        </div>

                                        {editingUser.role === 'admin' ? (
                                            <div className="rounded-md border border-slate-300 bg-slate-50 p-6 text-center">
                                                <ShieldCheck size={40} className="mx-auto mb-2 text-brand-teal" />
                                                <p className="m-0 font-black text-brand-navy">حساب المدير العام (Admin)</p>
                                                <p className="mb-0 mt-1 font-bold text-slate-600">لا يمكن تقييد صلاحيات هذا الحساب. يمتلك وصولاً كاملاً للنظام ({ALL_PERMISSIONS.length} صلاحية).</p>
                                            </div>
                                        ) : (
                                            <div className="grid gap-4">
                                                <div className="flex flex-wrap items-center gap-2 rounded border border-brand-teal/40 bg-brand-teal/5 px-3 py-2">
                                                    <span className="text-xs font-black text-brand-navy">قالب سريع:</span>
                                                    <button type="button" className="min-h-9 rounded border border-brand-teal bg-white px-3 text-xs font-extrabold text-brand-teal"
                                                        onClick={() => setSelectedPermissions(prev => [...new Set([
                                                            ...prev.filter(id => !/^(create|edit|delete|approve|print|export)_(invoices|contracts)$/.test(id)),
                                                            'view_dashboard', 'view_customers', 'view_invoices', 'view_contracts',
                                                            'create_invoices', 'print_invoices', 'create_contracts', 'print_contracts',
                                                        ] as Permission[])])}>
                                                        إنشاء فواتير وعقود فقط — دون تعديل أو حذف
                                                    </button>
                                                    <span className="text-[11px] font-bold text-slate-500">التعديل والحذف عندها بطلب يوافق عليه المدير.</span>
                                                </div>
                                                {permissionGroup('صلاحيات العرض والوصول (Pages)', viewPermissions, 'view')}
                                                {permissionGroup('صلاحيات إدارية (Actions)', actionPermissions, 'action')}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {saveError && <p role="alert" className="m-0 border-t border-red-200 bg-red-50 px-3 py-2 font-bold break-words text-red-800">{saveError}</p>}
                            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2">
                                <button title="إلغاء النافذة" disabled={saving} onClick={() => closeForm()} className={voucherBtnClass}>{t('إلغاء', 'Cancel', 'منسوخ کریں')}</button>
                                <button title="حفظ المستخدم" disabled={saving || (!!onTechnicianClose && !technicianEmployee)} onClick={handleSave} className={voucherBtnPrimaryClass}>
                                    <Save size={15} /> {saving ? t('جارٍ الحفظ...', 'Saving…', 'محفوظ ہو رہا ہے') : t('حفظ التغييرات', 'Save', 'محفوظ کریں')}
                                </button>
                            </div>
                        </div>
                    </div>, document.body
                )}
            </div>
        </div>
    );
};
