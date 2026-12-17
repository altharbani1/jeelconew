
import { createPortal } from 'react-dom';
import React, { useState, useEffect } from 'react'; // UserManagementModule
import { useLanguage } from '../contexts/LanguageContext';
import { useAuth } from '../contexts/AuthContext.tsx';
import { User, UserRole, ROLE_PERMISSIONS, Permission, ALL_PERMISSIONS } from '../types';
import { Users, Plus, Edit, Trash2, ShieldCheck, Check, X, Lock, Eye, Key, CheckSquare, Square, CheckCircle2 } from 'lucide-react';

const ROLE_LABELS: Record<UserRole, string> = {
    admin: 'مدير النظام (Admin)',
    sales: 'مبيعات (Sales)',
    accountant: 'محاسب (Accountant)',
    technician: 'فني / مشاريع',
    manager: 'مدير (Manager)'
};

const PermissionBadge: React.FC<{ permission: Permission }> = ({ permission }) => {
    const label = ALL_PERMISSIONS.find(p => p.id === permission)?.label || permission;
    return (
        <span className="text-[10px] px-2 py-1 bg-gray-100 text-gray-600 rounded-full border border-gray-200">
            {label}
        </span>
    );
};

export const UserManagementModule: React.FC<{ onTechnicianClose?: (created: boolean, accountId?: string, employeeId?: string) => void; technicianEmployees?: { id: string; name: string }[] }> = ({ onTechnicianClose, technicianEmployees = [] }) => {
    const { language } = useLanguage();
    const t = (ar: string, en: string, ur: string) => onTechnicianClose ? ({ ar, en, ur }[language] || ar) : ar;
    const { users, addUser, updateUser, deleteUser, currentUser } = useAuth();
    const [showForm, setShowForm] = useState(!!onTechnicianClose);
    const [editingUser, setEditingUser] = useState<Partial<User>>(onTechnicianClose ? { role: 'technician', status: 'active' } : {});
    const [technicianEmployee, setTechnicianEmployee] = useState('');
    const [saveError, setSaveError] = useState('');
    const closeForm = (created = false, accountId?: string) => {
        setSaveError('');
        setShowForm(false);
        setPassword('');
        onTechnicianClose?.(created, accountId, technicianEmployee);
    };

    // Local state for permissions checklist
    const [selectedPermissions, setSelectedPermissions] = useState<Permission[]>([]);
    const [saving, setSaving] = useState(false);
    const [password, setPassword] = useState('');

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

        // Check if permissions differ from default role permissions
        const defaultPerms = ROLE_PERMISSIONS[editingUser.role] || [];
        const isCustom = JSON.stringify(selectedPermissions.sort()) !== JSON.stringify(defaultPerms.sort());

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
        } else {
            if (password.trim().length < 8) {
                setSaveError(t('يجب أن تتكون كلمة المرور المؤقتة من 8 أحرف على الأقل', 'Use at least 8 characters', 'کم از کم 8 حروف درج کریں'));
                return;
            }
            const newUser: User = {
                ...userToSave,
                id: `USR-${Date.now()}`,
                status: editingUser.status || 'active'
            };
            const accountId = await addUser(newUser, password.trim(), onTechnicianClose ? technicianEmployee : undefined);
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

    const handleDelete = (id: string) => {
        if (id === currentUser?.id) {
            alert('لا يمكنك حذف حسابك الحالي!');
            return;
        }
        if (window.confirm('هل أنت متأكد من حذف هذا المستخدم؟')) {
            deleteUser(id).catch((error: any) => alert(error?.message || 'تعذر حذف المستخدم'));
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

    return (
        <div className={onTechnicianClose ? undefined : "flex-1 bg-gray-100 p-8 overflow-auto h-full animate-fade-in"}>
            <div className="max-w-7xl mx-auto">

                {!onTechnicianClose && <>
                <div className="flex flex-wrap gap-3 justify-between items-center mb-8">
                    <div>
                        <h1 className="text-2xl font-bold text-jilco-900 flex items-center gap-2">
                            <ShieldCheck className="text-gold-500" /> إدارة المستخدمين والصلاحيات
                        </h1>
                        <p className="text-gray-500 text-sm mt-1">إضافة موظفين للنظام وتحديد صلاحيات الوصول بدقة</p>
                    </div>
                    <button
                        title="إضافة مستخدم جديد"
                        onClick={() => { setEditingUser({ role: 'sales', status: 'active' }); setShowForm(true); }}
                        className="bg-jilco-900 text-white px-6 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-800 shadow-md text-sm"
                    >
                        <Plus size={18} /> مستخدم جديد
                    </button>
                </div>

                {/* Users List */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {users.map(user => (
                        <div key={user.id} className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden hover:shadow-md transition-all group flex flex-col">
                            <div className="p-5 flex justify-between items-start">
                                <div className="flex gap-3">
                                    <div className={`w-12 h-12 rounded-full flex items-center justify-center font-bold text-lg text-white shadow-md ${user.role === 'admin' ? 'bg-red-600' :
                                        user.role === 'accountant' ? 'bg-green-600' :
                                            user.role === 'sales' ? 'bg-blue-600' : 'bg-gray-600'
                                        }`}>
                                        {user.name.charAt(0)}
                                    </div>
                                    <div>
                                        <h3 className="font-bold text-gray-900">{user.name}</h3>
                                        <p className="text-xs text-gray-500 font-mono">@{user.username}</p>
                                    </div>
                                </div>
                                <span className={`px-2 py-1 rounded text-[10px] font-bold ${user.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                                    {user.status === 'active' ? 'نشط' : 'متوقف'}
                                </span>
                            </div>

                            <div className="px-5 py-3 border-t border-gray-50 bg-gray-50 flex justify-between items-center text-xs">
                                <span className="font-bold text-jilco-800 flex items-center gap-1"><Key size={12} /> {ROLE_LABELS[user.role]}</span>
                                <span className="text-gray-400">{user.lastLogin ? `دخول: ${new Date(user.lastLogin).toLocaleDateString('en-GB')}` : 'لم يسجل دخول'}</span>
                            </div>

                            {/* Permissions Hint */}
                            <div className="px-5 py-3 bg-white border-t border-gray-50 text-[10px] text-gray-500 flex-1">
                                {user.role === 'admin' ? (
                                    <span className="text-red-500 font-bold flex items-center gap-1"><ShieldCheck size={12} /> جميع الصلاحيات (Super Admin)</span>
                                ) : (
                                    <div className="flex flex-wrap gap-1">
                                        {user.customPermissions ? (
                                            <span className="text-amber-600 font-bold w-full mb-1">تم تخصيص الصلاحيات يدوياً ({user.customPermissions.length})</span>
                                        ) : (
                                            <span className="text-gray-400 w-full mb-1">صلاحيات الدور الافتراضية ({(ROLE_PERMISSIONS[user.role] || []).length})</span>
                                        )}
                                    </div>
                                )}
                            </div>

                            <div className="p-3 border-t border-gray-100 flex gap-2 bg-gray-50/50">
                                <button title="تعديل المستخدم" onClick={() => { setEditingUser(user); setShowForm(true); }} className="flex-1 py-2 bg-white border border-gray-200 rounded text-blue-600 text-xs font-bold hover:bg-blue-50 flex items-center justify-center gap-1 transition-colors">
                                    <Edit size={14} /> تعديل
                                </button>
                                <button title="حذف المستخدم" onClick={() => handleDelete(user.id)} className="flex-1 py-2 bg-white border border-gray-200 rounded text-red-600 text-xs font-bold hover:bg-red-50 flex items-center justify-center gap-1 transition-colors">
                                    <Trash2 size={14} /> حذف
                                </button>
                            </div>
                        </div>
                    ))}
                </div>

                </>}
                {/* Modal Form */}
                {showForm && createPortal(
                    <div role="dialog" aria-modal="true" aria-label={onTechnicianClose ? "إنشاء حساب فني" : "المستخدم"} className="fixed inset-0 bg-black/60 z-[9999] flex items-center justify-center p-4">
                        <div className={`bg-white rounded-xl shadow-2xl w-full ${onTechnicianClose ? "max-w-md" : "max-w-4xl"} max-h-[90dvh] flex flex-col animate-fade-in overflow-hidden`}>

                            {/* Header */}
                            <div className="flex justify-between items-center p-6 border-b border-gray-100 bg-gray-50">
                                <h3 className="font-bold text-lg text-jilco-900 flex items-center gap-2">
                                    {editingUser.id ? <Edit size={20} /> : <Plus size={20} />}
                                    {editingUser.id ? 'تعديل بيانات وصلاحيات المستخدم' : onTechnicianClose ? t('إنشاء حساب فني', 'Create technician account', 'ٹیکنیشن اکاؤنٹ بنائیں') : 'إضافة مستخدم جديد'}
                                </h3>
                                <button title="إغلاق النافذة" disabled={saving} onClick={() => closeForm()} className="p-2 hover:bg-gray-200 rounded-full transition-colors"><X size={20} /></button>
                            </div>

                            <div className="flex-1 overflow-y-auto p-6">
                                <div className={onTechnicianClose ? "" : "grid grid-cols-1 lg:grid-cols-3 gap-8"}>
                                    {/* Left Side: Basic Info */}
                                    <div className="lg:col-span-1 space-y-5">
                                        <h4 className="font-bold text-gray-800 text-sm border-b pb-2 mb-4">{t('البيانات الأساسية', 'Account details', 'اکاؤنٹ کی تفصیلات')}</h4>
                                        {onTechnicianClose && <label className="block font-bold text-sm">
                                            {t('الموظف المرتبط بالحساب', 'Employee linked to account', 'اکاؤنٹ سے منسلک ملازم')}
                                            <select className="w-full p-3 border rounded-lg mt-1" required disabled={saving} value={technicianEmployee}
                                                onChange={e => {
                                                    const id = e.target.value;
                                                    setTechnicianEmployee(id);
                                                    setEditingUser({ ...editingUser, name: technicianEmployees.find(t => t.id === id)?.name || '' });
                                                }}>
                                                <option value="">{technicianEmployees.length ? t('اختر موظفاً نشطاً', 'Select active employee', 'فعال ملازم منتخب کریں') : t('لا يوجد فني مؤهل متاح للربط', 'No eligible technicians available', 'کوئی اہل ٹیکنیشن دستیاب نہیں')}</option>
                                                {technicianEmployees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                                            </select>
                                        </label>}
                                        <div>
                                            <label className="block text-xs font-bold text-gray-600 mb-1">{t('الاسم الكامل', 'Full name', 'پورا نام')}</label>
                                            <input title="الاسم الكامل" type="text" value={editingUser.name || ''} onChange={e => setEditingUser({ ...editingUser, name: e.target.value })} className="w-full p-2.5 border rounded-lg text-sm focus:ring-2 focus:ring-jilco-500 outline-none" />
                                        </div>

                                        <div>
                                            <label className="block text-xs font-bold text-gray-600 mb-1">{t('البريد الإلكتروني للمستخدم', 'Email', 'ای میل')}</label>
                                            <input title="البريد الإلكتروني للمستخدم" type="email" inputMode="email" autoComplete="email" placeholder="name@company.com" value={editingUser.username || ''} onChange={e => setEditingUser({ ...editingUser, username: e.target.value })} className="w-full p-2.5 border rounded-lg text-sm font-mono focus:ring-2 focus:ring-jilco-500 outline-none" dir="ltr" />
                                        </div>

                                        <div>
                                            <label className="block text-xs font-bold text-gray-600 mb-1">{t('كلمة المرور', 'Password', 'پاس ورڈ')}</label>
                                            <input title="كلمة المرور المؤقتة" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder={editingUser.id ? 'ترك فارغاً للإبقاء' : t('8 أحرف على الأقل', 'At least 8 characters', 'کم از کم 8 حروف')} autoComplete="new-password" className="w-full p-2.5 border rounded-lg text-sm font-mono focus:ring-2 focus:ring-jilco-500 outline-none" dir="ltr" />
                                            <p className="text-[10px] text-gray-400 mt-1">{t('لا تُحفظ كلمة المرور داخل المتصفح أو النسخ السحابية.', 'The app does not store passwords in browser storage or backups.', 'ایپ براؤزر یا بیک اپ میں پاس ورڈ محفوظ نہیں کرتی۔')}</p>
                                        </div>

                                        {!onTechnicianClose && <>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-600 mb-1">الصلاحية / الدور (Role)</label>
                                            <select
                                                disabled={editingUser.role === 'technician'} title="دور المستخدم"
                                                value={editingUser.role || 'sales'}
                                                onChange={e => {
                                                    const newRole = e.target.value as UserRole;
                                                    setEditingUser({ ...editingUser, role: newRole, customPermissions: undefined }); // Reset custom on role change
                                                    setSelectedPermissions(ROLE_PERMISSIONS[newRole] || []); // Reset UI checks
                                                }}
                                                className="w-full p-2.5 border rounded-lg text-sm bg-white focus:ring-2 focus:ring-jilco-500 outline-none"
                                            >
                                                {Object.entries(ROLE_LABELS).filter(([k]) => k !== 'technician' || editingUser.role === k).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                            </select>
                                            <p className="text-[10px] text-gray-400 mt-1">تغيير الدور سيقوم بإعادة ضبط الصلاحيات للافتراضي.</p>
                                        </div>

                                        <div>
                                            <label className="block text-xs font-bold text-gray-600 mb-1">حالة الحساب</label>
                                            <select disabled={editingUser.role === 'technician'} title="حالة الحساب" value={editingUser.status || 'active'} onChange={e => setEditingUser({ ...editingUser, status: e.target.value as any })} className="w-full p-2.5 border rounded-lg text-sm bg-white focus:ring-2 focus:ring-jilco-500 outline-none">
                                                <option value="active">نشط (يمكنه الدخول)</option>
                                                <option value="inactive">موقوف (ممنوع من الدخول)</option>
                                            </select>
                                        </div>
                                        </>}
                                    </div>

                                    {/* Right Side: Permissions Grid */}
                                    <div hidden={!!onTechnicianClose} className="lg:col-span-2">
                                        <div className="flex justify-between items-center mb-4 border-b pb-2">
                                            <h4 className="font-bold text-gray-800 text-sm flex items-center gap-2">
                                                <Key size={16} className="text-jilco-600" /> التحكم في الصلاحيات
                                            </h4>
                                            <div className="text-xs">
                                                {editingUser.role === 'admin' ? (
                                                    <span className="text-red-500 font-bold">المسؤول لديه كافة الصلاحيات تلقائياً</span>
                                                ) : (
                                                    <span className="text-gray-500">
                                                        تم تحديد <span className="font-bold text-jilco-600">{selectedPermissions.length}</span> صلاحية
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {editingUser.role === 'admin' ? (
                                            <div className="bg-red-50 p-8 rounded-xl border border-red-100 text-center">
                                                <ShieldCheck size={48} className="text-red-300 mx-auto mb-3" />
                                                <p className="font-bold text-red-700">حساب المدير العام (Admin)</p>
                                                <p className="text-sm text-red-500 mt-2">لا يمكن تقييد صلاحيات هذا الحساب. يمتلك وصولاً كاملاً للنظام.</p>
                                            </div>
                                        ) : (
                                            <div className="space-y-6">
                                                {/* View Permissions */}
                                                <div>
                                                    <h5 className="text-xs font-bold text-gray-500 uppercase mb-3 bg-gray-100 p-1.5 rounded inline-block">صلاحيات العرض والوصول (Pages)</h5>
                                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                                                        {viewPermissions.map(perm => (
                                                            <label key={perm.id} className={`flex items-center gap-2 p-2 rounded border cursor-pointer transition-all ${selectedPermissions.includes(perm.id) ? 'bg-blue-50 border-blue-200' : 'bg-white border-gray-200 hover:bg-gray-50'}`}>
                                                                <div className={`w-4 h-4 rounded border flex items-center justify-center ${selectedPermissions.includes(perm.id) ? 'bg-blue-600 border-blue-600' : 'bg-white border-gray-300'}`}>
                                                                    {selectedPermissions.includes(perm.id) && <Check size={12} className="text-white" />}
                                                                </div>
                                                                <input title={`صلاحية الوصول: ${perm.label}`} type="checkbox" className="hidden" checked={selectedPermissions.includes(perm.id)} onChange={() => togglePermission(perm.id)} />
                                                                <span className={`text-xs font-bold ${selectedPermissions.includes(perm.id) ? 'text-blue-800' : 'text-gray-600'}`}>{perm.label}</span>
                                                            </label>
                                                        ))}
                                                    </div>
                                                </div>

                                                {/* Action Permissions */}
                                                <div>
                                                    <h5 className="text-xs font-bold text-gray-500 uppercase mb-3 bg-gray-100 p-1.5 rounded inline-block">صلاحيات إدارية (Actions)</h5>
                                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                                                        {actionPermissions.map(perm => (
                                                            <label key={perm.id} className={`flex items-center gap-2 p-2 rounded border cursor-pointer transition-all ${selectedPermissions.includes(perm.id) ? 'bg-amber-50 border-amber-200' : 'bg-white border-gray-200 hover:bg-gray-50'}`}>
                                                                <div className={`w-4 h-4 rounded border flex items-center justify-center ${selectedPermissions.includes(perm.id) ? 'bg-amber-600 border-amber-600' : 'bg-white border-gray-300'}`}>
                                                                    {selectedPermissions.includes(perm.id) && <Check size={12} className="text-white" />}
                                                                </div>
                                                                <input title={`صلاحية إدارية: ${perm.label}`} type="checkbox" className="hidden" checked={selectedPermissions.includes(perm.id)} onChange={() => togglePermission(perm.id)} />
                                                                <span className={`text-xs font-bold ${selectedPermissions.includes(perm.id) ? 'text-amber-800' : 'text-gray-600'}`}>{perm.label}</span>
                                                            </label>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {saveError && <p role="alert" className="px-5 py-2 text-sm text-red-800 bg-red-50 break-words">{saveError}</p>}
                            <div className="flex flex-wrap justify-end gap-3 p-3 border-t border-gray-100 bg-gray-50">
                                <button title="إلغاء النافذة" disabled={saving} onClick={() => closeForm()} className="px-6 py-2.5 text-gray-600 hover:bg-gray-200 rounded-lg font-bold text-sm transition-colors">{t('إلغاء', 'Cancel', 'منسوخ کریں')}</button>
                                <button title="حفظ المستخدم" disabled={saving || (!!onTechnicianClose && !technicianEmployee)} onClick={handleSave} className="px-8 py-2.5 bg-jilco-900 text-white rounded-lg hover:bg-jilco-800 font-bold text-sm shadow-lg flex items-center gap-2 transition-colors disabled:opacity-50">
                                    <CheckCircle2 size={18} /> {saving ? t('جارٍ الحفظ...', 'Saving…', 'محفوظ ہو رہا ہے') : t('حفظ التغييرات', 'Save', 'محفوظ کریں')}
                                </button>
                            </div>
                        </div>
                    </div>, document.body
                )}

            </div>
        </div>
    );
};
