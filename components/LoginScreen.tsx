import React, { useId, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { LogIn, Lock, User as UserIcon, AlertCircle, Eye, EyeOff } from 'lucide-react';
import { voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnPrimaryClass } from './VoucherPrint.tsx';

export const LoginScreen: React.FC = () => {
    const { login } = useAuth();
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const usernameId = useId();
    const passwordId = useId();

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);
        try {
            const success = await login(username.trim(), password.trim());
            if (!success) setError('اسم المستخدم أو كلمة المرور غير صحيحة.');
        } catch (e: any) {
            setError(e?.message || 'حدث خطأ أثناء تسجيل الدخول.');
        }
        setIsLoading(false);
    };

    return (
        <main dir="rtl" style={voucherFontStyle} className="flex min-h-dvh items-center justify-center bg-[#eef1f3] p-3 text-[13px] text-[#14202e] sm:p-6">
            <div className="w-full max-w-md overflow-hidden rounded-md border border-slate-300 bg-white">
                <header className="border-b-[3px] border-[#087474] bg-[#1b2b5b] px-5 py-4 text-white">
                    <div className="flex items-center gap-3">
                        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded bg-[#087474] text-lg font-black">J</span>
                        <div className="min-w-0">
                            <h1 className="truncate text-[17px] font-black">جيلكو المالية</h1>
                            <p className="text-[11px] font-bold text-[#b9c6e4]">JEELCO Finance — جيلكو للمصاعد</p>
                        </div>
                    </div>
                </header>
                <div className="p-5">
                    <h2 className="text-[15px] font-black text-[#1b2b5b]">تسجيل الدخول</h2>
                    <p className="mt-1 text-xs font-bold text-slate-500">أدخل بياناتك للوصول إلى النظام.</p>
                    {error && (
                        <div role="alert" className="mt-4 flex items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">
                            <AlertCircle size={16} className="mt-0.5 shrink-0" /> {error}
                        </div>
                    )}
                    <form onSubmit={handleSubmit} className="mt-4 space-y-3">
                        <div>
                            <label htmlFor={usernameId} className={voucherLabelClass}>اسم المستخدم</label>
                            <div className="relative">
                                <input id={usernameId} type="text" value={username} onChange={e => setUsername(e.target.value)}
                                    className={`${voucherInputClass} pe-9`} placeholder="اسم المستخدم" autoComplete="username" required />
                                <UserIcon size={16} className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-slate-400" />
                            </div>
                        </div>
                        <div>
                            <label htmlFor={passwordId} className={voucherLabelClass}>كلمة المرور</label>
                            <div className="relative">
                                <input id={passwordId} type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}
                                    className={`${voucherInputClass} pe-9 ps-10`} placeholder="••••••••" autoComplete="current-password" required dir="ltr" />
                                <Lock size={16} className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                <button type="button" aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} onClick={() => setShowPassword(v => !v)}
                                    className="absolute start-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded text-slate-500 hover:bg-slate-100">
                                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                </button>
                            </div>
                        </div>
                        <button type="submit" disabled={isLoading} className={`${voucherBtnPrimaryClass} w-full`}>
                            <LogIn size={16} /> {isLoading ? 'جارٍ التحقق…' : 'تسجيل الدخول'}
                        </button>
                    </form>
                </div>
                <footer className="border-t border-slate-200 bg-slate-50 px-5 py-3 text-center text-[11px] font-bold text-slate-500">
                    جميع الحقوق محفوظة © {new Date().getFullYear()} جيلكو المالية | JEELCO Finance
                </footer>
            </div>
        </main>
    );
};
