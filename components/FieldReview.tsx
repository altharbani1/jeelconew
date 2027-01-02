import React, { useEffect, useState } from 'react';
import { fieldText, fieldWork, proof, Report, Work } from '../lib/fieldWork';
import { downloadPdf } from '../lib/pdfShareService';

import { resetTechnicianPassword } from '../services/userAdminService';
import { useLanguage } from '../contexts/LanguageContext';
import { useConfirm } from './AppFeedback.tsx';

type Staff = {id: string; name: string}[];
type Run = (action?: string, payload?: object) => Promise<void>;
const control = 'border rounded-lg p-2 max-w-full bg-white';
const button = 'bg-sky-800 text-white rounded-lg px-4 py-2 disabled:opacity-40';

function Review({ report: r, logo, name, run }: { report: Report; logo?: string; name: string; run: Run }) {
  const confirmAction = useConfirm();
  const [images, setImages] = useState<string[]>([]);
  const [error, setError] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    let active = true;
    let urls: string[] = [];
    setError(false);
    setImages([]);
    const files = r.performed ? ['before.jpg','photo.jpg','signature.png'] : ['photo.jpg','signature.png'];
    Promise.all(files.map(async file => {
      const { data, error } = await proof().download(r.id + '/' + r.evidence + '/' + file);
      if (error) throw error;
      return data;
    })).then(files => {
      if (active) {
        urls = files.map(file => URL.createObjectURL(file));
        setImages(urls);
      }
    }).catch(() => setError(true));
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [r.id,r.evidence]);
  const id = 'report-' + r.id;
  return <div className="space-y-3">
    <article id={id} data-ticket-reference={r.visit} className="p-4 space-y-3 bg-white text-slate-900" style={{ overflowWrap: 'anywhere' }}>
      {logo ? <img alt="جيلكو" src={logo} className="h-16" /> : <b className="text-sky-800 text-2xl">JEELCO | جيلكو</b>}
      <h3 className="font-bold">تقرير فحص المصعد · {fieldText(r.assetName) || 'المصعد'} · {fieldText(r.number) || (r.ticket ? 'بلاغ' : 'زيارة')}</h3>
      <p>{name} · {new Date(r.started).toLocaleString('ar-SA')} — {new Date(r.finished).toLocaleString('ar-SA')}</p>
      {r.performed && <section>
        <p>الأعمال المنفذة · {fieldText(r.performed)}</p>
        <p>حالة المصعد · {r.condition === 'working' ? 'يعمل' : r.condition === 'limited' ? 'تشغيل محدود' : 'متوقف'}</p>
        {r.faults && <p>الأعطال · {fieldText(r.faults)}</p>}
        {r.notes && <p>الملاحظات · {fieldText(r.notes)}</p>}
      </section>}
      {r.answers.map((a,i) => <section className="border-t py-2" key={i}>
        <b>{r.items[i]} · {a.result === 'pass' ? 'سليم' : a.result === 'fail' ? 'خلل' : 'حرج'}</b>
        <p>{a.measure} {a.notes}</p>
      </section>)}
      {images.map((url,i) => <figure key={url}><figcaption>{i === images.length-1 ? 'توقيع العميل' : !r.performed ? 'صورة المصعد' : i ? 'بعد العمل' : 'قبل العمل'}</figcaption>
        <img src={url} className="max-h-72 max-w-full" alt="" onError={() => setError(true)} /></figure>)}
      {r.critical && <p className="text-red-800">خلل حرج · {r.remedy || 'يمنع التشغيل حتى المعالجة والمراجعة'}</p>}
      <strong>{r.approved ? 'اعتمد المهندس التقرير في ' + new Date(r.approved).toLocaleString('ar-SA') + ' · ' + fieldText(r.engineerName) : 'لم يُعتمد التشغيل'}</strong>
    </article>
    {error && <p role="alert">تعذر عرض الدليل أو إنشاء التقرير</p>}
    {!!images.length && !error && <div className="flex gap-2 flex-wrap">
      <button className={button} onClick={() => downloadPdf(id,id+'.pdf').catch(() => setError(true))}>PDF</button>
      {r.correction && <p>بانتظار تصحيح الفني · {fieldText(r.correction)}</p>}
      {r.completed ? <p>مكتمل</p> : r.approved && <button className={button} onClick={() => run('complete',{id:r.id})}>إكمال أمر العمل</button>}
      {!r.correction && !r.approved && r.performed && <ReturnReport id={r.id} run={run} />}
      {!r.correction && !r.approved && (r.critical && !r.remedy ? <>
        <textarea className={control} placeholder="تفاصيل المعالجة والتحقق الميداني" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} />
        <button className={button} disabled={note.trim().length<5} onClick={() => run('repair',{id:r.id,remedy:note})}>توثيق المعالجة</button>
      </> : <button className={button} onClick={async () => {
        if (await confirmAction({ title: 'اعتماد التقرير', message: 'تأكيد مراجعة الفحص والحالة النهائية واعتماد التقرير.', confirmLabel: 'اعتماد التقرير' })) void run('approve',{id:r.id});
      }}>اعتماد التقرير</button>)}
    </div>}
  </div>;
}

export function useFieldReview() {
  const [data,setData] = useState<Work>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const run: Run = async (action, payload) => {
    setBusy(true);
    setError('');
    try {
      if (action) await fieldWork(action,payload);
      setData(await fieldWork());
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setError(err.code === '23505' ? 'هذا الموظف مرتبط بحساب آخر. حدّث القائمة واختر موظفاً متاحاً.' : err.message === 'critical' ? 'توجد حالة حرجة للمصعد. عالج الحالات واعتمد الأقدم أولاً.' : 'تعذّر تنفيذ الطلب. تحقق من الربط والصلاحيات وحاول مجدداً.');
    } finally { setBusy(false); }
  };
  return {data, busy, error, run};
}

type PanelProps = { technicians: Staff; reportStaff?: Staff; logo?: string };

export function FieldReview(props: PanelProps) {
  const state = useFieldReview();
  return <ReviewPanel {...props} state={state} />;
}

export function ReviewPanel({ technicians, reportStaff = technicians, logo, state, employee, panel, links }: PanelProps & {
  state: ReturnType<typeof useFieldReview>; employee?: string;
  panel?: React.Ref<HTMLDetailsElement>; links?: React.Ref<HTMLDetailsElement>;
}) {
  const {data,busy,error,run} = state;
  const [selected,select] = useState('');
  const reports = data?.reports.filter(row => !employee || row.employee === employee) ?? [];
  const linkedEmployees = new Set(data?.users?.filter(u => u.role === 'technician' && u.status === 'active').map(u => u.employee));
  const available = technicians.filter(t => !linkedEmployees.has(t.id));
  const report = reports.find(r => r.id === selected);
  return <details ref={panel} className="bg-white rounded-xl p-4 mb-4" onToggle={e => {
    if (e.currentTarget.open && !data && !busy) void run();
  }}>
    <summary className="font-bold cursor-pointer">فحوص الفنيين والمراجعة الهندسية</summary>
    <fieldset disabled={busy} className="space-y-3 py-4 min-w-0">
      <button className={button} onClick={() => run()}>{busy ? '…' : 'تحديث'}</button>
      {error && <p role="alert">{error}</p>}
      {data?.users && <details ref={links}><summary>ربط الفنيين وتعيين المهندسين</summary>
        {data.users.map(u => u.role === 'technician'
          ? <React.Fragment key={[u.id,u.status,u.employee].join(":")}><TechnicianAccount user={u} run={run}
              choices={u.employee && u.status === 'active'
                ? technicians.filter(t => t.id === u.employee || !linkedEmployees.has(t.id)) : available} /></React.Fragment>
          : u.status !== 'inactive' && <div key={u.id} className="flex flex-wrap items-center gap-2 my-2">
            <span>{u.name} · {u.role}</span>
            <button className={control} onClick={() => run('assign',{account:u.id,mode:u.linked?'remove':'engineer'})}>
              {u.linked?'إلغاء تعيين المهندس':'تعيين مهندس مراجعة'}
            </button>
          </div>)}
      </details>}
      {(data?.users || data?.reviewer) && <details><summary>بنود الفحص للزيارات الجديدة</summary>
        <form onSubmit={e => {
          e.preventDefault();
          const items = String(new FormData(e.currentTarget).get('items')).split('\n').map(x=>x.trim()).filter(Boolean);
          void run('template',{items});
        }}>
          <textarea key={data.items.join('\n')} name="items" className={control+' w-full'} rows={6} defaultValue={data.items.join('\n')} />
          <button className={button}>حفظ · بند واحد بكل سطر</button>
        </form>
      </details>}
      {data && !data.reviewer && <p>تتطلب مراجعة التقارير تعيينك مهندساً من مسؤول النظام.</p>}
      {data?.reviewer && <select className={control} value={report?.id || ''} onChange={e => select(e.target.value)}>
        <option value="">اختر تقريراً ({reports.length})</option>
        {reports.map(r => <option key={r.id} value={r.id}>{fieldText(r.number) || (r.ticket?'بلاغ':'زيارة')} · {fieldText(r.assetName)} · {r.completed?'مكتمل':r.correction?'للتصحيح':r.approved?'معتمد':r.critical?'حرج':'للمراجعة'}</option>)}
      </select>}
      {report && <React.Fragment key={report.id}><Review report={report} name={reportStaff.find(t=>t.id===report.employee)?.name || 'فني'} logo={logo} run={run} /></React.Fragment>}
    </fieldset>
  </details>;
}

type Account = NonNullable<Work['users']>[number];

function TechnicianAccount({ user, choices, run }: { user: Account; choices: Staff; run: Run }) {
  const confirmAction = useConfirm();
  const { language } = useLanguage();
  const t = (ar: string, en: string, ur: string) => ({ ar, en, ur }[language] || ar);
  const active = user.status === 'active';
  const current = choices.find(t => t.id === user.employee);
  const [employee, choose] = useState(current?.id || '');
  const [editing, edit] = useState(false);
  const [saving, save] = useState(false);
  const [message, show] = useState('');
  const resetLabel = t('إعادة تعيين كلمة المرور','Reset password','پاس ورڈ تبدیل کریں');
  const unlink = async (mode: 'disable' | 'remove') => {
    if (await confirmAction({
      title: t('تعطيل الحساب وفك الربط', 'Disable and unlink account', 'اکاؤنٹ غیر فعال اور منقطع کریں'),
      message: t('سيُعطل الحساب ويُفك الربط مع حفظ السجل.',
        'This account will be disabled and unlinked. History will be kept.',
        'اکاؤنٹ غیر فعال اور منقطع ہو جائے گا۔ ریکارڈ محفوظ رہے گا۔'),
      confirmLabel: t('تعطيل وفك الربط', 'Disable and unlink', 'غیر فعال اور منقطع کریں'),
      cancelLabel: t('إلغاء', 'Cancel', 'منسوخ کریں'),
      danger: true,
    })) {
      void run('assign', { account: user.id, mode });
    }
  };
  return <fieldset disabled={saving} className="rounded-xl border p-3 my-3 space-y-3 min-w-0">
    <div className="flex flex-wrap gap-2 items-center">
      <strong className="break-all">{user.name}</strong>
      <span className="rounded bg-slate-100 px-2">{active ? t('نشط','Active','فعال') : t('معطل','Disabled','غیر فعال')}</span>
      <span>{user.linked ? current?.name || t('موظف غير مؤهل','Ineligible employee','نااہل ملازم') : t('غير مرتبط','Unlinked','غیر منسلک')}</span>
    </div>
    <div className="flex gap-2 flex-wrap">
      <select className={control + ' min-w-0 min-h-11'} aria-label={t('الموظف','Employee','ملازم')+' '+user.name}
        value={employee} onChange={e => choose(e.target.value)}>
        <option value="">{t('اختر موظفاً','Choose employee','ملازم منتخب کریں')}</option>
        {choices.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
      </select>
      <button className={button} disabled={!choices.some(c => c.id === employee) || (active && employee === user.employee)}
        onClick={() => run('assign',{ account:user.id, employee, mode:active?'link':'activate' })}>
        {!active ? t('ربط وتفعيل','Link and activate','منسلک اور فعال کریں') :
          user.linked ? t('تعديل الربط','Change link','ربط تبدیل کریں') : t('ربط','Link','منسلک کریں')}
      </button>
      {user.linked && <button className={control} onClick={() => void unlink('remove')}>{t('فك الربط','Unlink','ربط ختم کریں')}</button>}
      {active && <button className={control} onClick={() => void unlink('disable')}>{t('تعطيل الحساب','Disable account','اکاؤنٹ غیر فعال کریں')}</button>}
      <button className={control} aria-expanded={editing} onClick={() => { edit(!editing); show(''); }}>{resetLabel}</button>
    </div>
    {editing && <form className="flex flex-wrap gap-2" onSubmit={async e => {
      e.preventDefault();
      const form = e.currentTarget;
      const fields = new FormData(form);
      const password = String(fields.get('newPassword') || '');
      if (password !== fields.get('repeatPassword')) {
        show(t('كلمتا المرور غير متطابقتين','Passwords do not match','پاس ورڈ مختلف ہیں'));
        return;
      }
      save(true);
      show('');
      try {
        await resetTechnicianPassword(user.id,password);
        form.reset();
        edit(false);
        show(t('تم تغيير كلمة المرور','Password changed','پاس ورڈ تبدیل ہو گیا'));
      } catch {
        show(t('تعذر تغيير كلمة المرور. تحقق من الصلاحيات وحاول مجدداً.','Could not reset password. Check permissions and retry.','پاس ورڈ تبدیل نہیں ہوا۔ دوبارہ کوشش کریں۔'));
      } finally { save(false); }
    }}>
      {['newPassword','repeatPassword'].map((name,i) => {
        const hint = i ? t('تأكيد كلمة المرور','Confirm password','پاس ورڈ کی تصدیق') : t('كلمة مرور جديدة (١٢ حرفًا على الأقل مع أحرف وأرقام)','New password (12+ characters, letters and digits)','نیا پاس ورڈ (کم از کم ۱۲ حروف)');
        return <input key={name} name={name} type="password" required minLength={12} className={control} autoComplete="new-password" placeholder={hint} aria-label={hint} />;
      })}
      <button className={button}>{t('حفظ','Save','محفوظ کریں')}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </fieldset>;
}

function ReturnReport({id,run}:{id:string;run:Run}) {
  const [reason,setReason]=useState('');
  return <details className="w-full">
    <summary>طلب تصحيح من الفني</summary>
    <textarea className={control} aria-label="التصحيح المطلوب" value={reason} maxLength={2000} onChange={e=>setReason(e.target.value)} />
    <button className={button} disabled={!reason.trim()} onClick={()=>run('correction',{id,correction:reason.trim()})}>إرجاع للتصحيح</button>
  </details>;
}
