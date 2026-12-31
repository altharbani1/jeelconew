import React, { useEffect, useId, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { LogIn, Lock, User as UserIcon, AlertCircle, Eye, EyeOff, Mail, Smartphone, MessageCircle } from 'lucide-react';
import { browserSession, supabase } from '../services/supabaseClient';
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
    const phoneId = useId();
    const codeId = useId();
    const [tab, setTab] = useState<'email' | 'phone'>('email');
    const [phone, setPhone] = useState('');
    const [code, setCode] = useState('');
    const [codeSent, setCodeSent] = useState(false);
    const [notice, setNotice] = useState('');
    const [retryIn, setRetryIn] = useState(0);
    useEffect(() => {
        if (retryIn <= 0) return;
        const timer = window.setTimeout(() => setRetryIn(v => Math.max(0, v - 1)), 1000);
        return () => window.clearTimeout(timer);
    }, [retryIn]);
    const otpCall = async (body: Record<string, unknown>) => {
        const res = await fetch('/.netlify/functions/auth-otp', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) throw Object.assign(new Error(data?.error || 'تعذر إكمال الدخول برقم الجوال.'), { retryAfterSeconds: data?.retryAfterSeconds });
        return data;
    };
    const requestCode = async () => {
        setError(''); setNotice(''); setIsLoading(true);
        try {
            const data = await otpCall({ action: 'request', phone });
            setCodeSent(true); setCode(''); setNotice(data.message || 'إذا كان الرقم مسجلًا فسيصلك رمز عبر واتساب.');
            setRetryIn(Number(data.retryAfterSeconds) || 60);
        } catch (e: any) {
            setError(e?.message || 'تعذر إرسال الرمز.');
            if (e?.retryAfterSeconds) setRetryIn(Number(e.retryAfterSeconds));
        } finally { setIsLoading(false); }
    };
    const verifyCode = async (e: React.FormEvent) => {
        e.preventDefault(); setError(''); setNotice(''); setIsLoading(true);
        try {
            const data = await otpCall({ action: 'verify', phone, code });
            browserSession.allowLogin();
            const { error: verifyError } = await supabase.auth.verifyOtp({ token_hash: data.tokenHash, type: 'magiclink' });
            if (verifyError) throw new Error('تم التحقق من الرمز لكن تعذر فتح الجلسة. اطلب رمزًا جديدًا.');
        } catch (e: any) { setError(e?.message || 'رمز التحقق غير صحيح أو منتهٍ.'); }
        finally { setIsLoading(false); }
    };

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
                    <div role="tablist" aria-label="طريقة تسجيل الدخول" className="mt-4 grid grid-cols-2 rounded border border-slate-300 bg-slate-50 p-1">
                        <button type="button" role="tab" aria-selected={tab === 'email'} onClick={() => { setTab('email'); setError(''); setNotice(''); }}
                            className={`flex min-h-10 items-center justify-center gap-1.5 rounded px-2 font-black ${tab === 'email' ? 'bg-[#1b2b5b] text-white' : 'text-slate-600 hover:bg-white'}`}>
                            <Mail size={15} /> البريد الإلكتروني
                        </button>
                        <button type="button" role="tab" aria-selected={tab === 'phone'} onClick={() => { setTab('phone'); setError(''); setNotice(''); }}
                            className={`flex min-h-10 items-center justify-center gap-1.5 rounded px-2 font-black ${tab === 'phone' ? 'bg-[#087474] text-white' : 'text-slate-600 hover:bg-white'}`}>
                            <Smartphone size={15} /> رقم الجوال
                        </button>
                    </div>
                    {notice && <div role="status" className="mt-4 rounded border border-teal-200 bg-teal-50 px-3 py-2 font-bold text-teal-900">{notice}</div>}
                    {error && (
                        <div role="alert" className="mt-4 flex items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">
                            <AlertCircle size={16} className="mt-0.5 shrink-0" /> {error}
                        </div>
                    )}
                    {tab === 'email' ? (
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
                    ) : (
                    <form onSubmit={verifyCode} className="mt-4 space-y-3">
                        <div>
                            <label htmlFor={phoneId} className={voucherLabelClass}>رقم الجوال</label>
                            <div className="relative">
                                <input id={phoneId} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={phone}
                                    onChange={e => { setPhone(e.target.value); setCodeSent(false); setCode(''); }}
                                    className={`${voucherInputClass} pe-9 tabular-nums`} placeholder="05xxxxxxxx" required />
                                <Smartphone size={16} className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-slate-400" />
                            </div>
                            <p className="mb-0 mt-1 font-bold text-slate-500">يصل الرمز عبر واتساب إلى الرقم المسجل لدى مدير النظام.</p>
                        </div>
                        {codeSent && (
                            <div>
                                <label htmlFor={codeId} className={voucherLabelClass}>رمز التحقق</label>
                                <input id={codeId} type="text" inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={6} value={code}
                                    onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                    className={`${voucherInputClass} text-center text-lg font-black tracking-[0.35em] tabular-nums`} placeholder="------" required />
                            </div>
                        )}
                        {!codeSent ? (
                            <button type="button" disabled={isLoading || retryIn > 0} onClick={requestCode} className={`${voucherBtnPrimaryClass} w-full`}>
                                <MessageCircle size={16} /> {isLoading ? 'جارٍ الإرسال…' : retryIn > 0 ? `إعادة الإرسال بعد ${retryIn} ثانية` : 'إرسال رمز واتساب'}
                            </button>
                        ) : (
                            <>
                                <button type="submit" disabled={isLoading || code.length !== 6} className={`${voucherBtnPrimaryClass} w-full`}>
                                    <LogIn size={16} /> {isLoading ? 'جارٍ التحقق…' : 'دخول بالرمز'}
                                </button>
                                <button type="button" disabled={isLoading || retryIn > 0} onClick={requestCode}
                                    className="min-h-10 w-full rounded border border-slate-300 bg-white px-3 font-black text-[#087474] disabled:opacity-50">
                                    {retryIn > 0 ? `إعادة إرسال الرمز بعد ${retryIn} ثانية` : 'إعادة إرسال الرمز'}
                                </button>
                            </>
                        )}
                    </form>
                    )}
                </div>
                <footer className="border-t border-slate-200 bg-slate-50 px-5 py-3 text-center text-[11px] font-bold text-slate-500">
                    جميع الحقوق محفوظة © {new Date().getFullYear()} جيلكو المالية | JEELCO Finance
                </footer>
            </div>
        </main>
    );
};
