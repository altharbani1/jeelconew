import React, { useEffect, useRef, useState } from 'react';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { Answer, Job, Work, fieldWork, photograph, encode, proof } from '../lib/fieldWork';

const labels = {
  title: ['أعمال الصيانة', 'Maintenance', 'دیکھ بھال'],
  leave: ['خروج', 'Sign out', 'خروج'],
  refresh: ['تحديث', 'Refresh', 'تازہ کریں'],
  empty: ['لا توجد مهام مفتوحة', 'No open jobs', 'کوئی کام باقی نہیں'],
  link: ['اطلب ربط حسابك من المسؤول', 'Ask the administrator to link your account', 'منتظم سے اپنا اکاؤنٹ منسلک کروائیں'],
  visit: ['زيارة', 'Visit', 'دورہ'],
  ticket: ['بلاغ عطل', 'Fault', 'خرابی'],
  start: ['بدء الزيارة', 'Start visit', 'دورہ شروع کریں'],
  finish: ['إنهاء وإرسال للمراجعة', 'Finish and submit for review', 'مکمل کر کے جائزے کے لیے بھیجیں'],
  result: ['النتيجة', 'Result', 'نتیجہ'],
  pass: ['سليم', 'Pass', 'درست'],
  fail: ['خلل', 'Fault', 'خراب'],
  critical: ['حرج — يمنع التشغيل', 'Critical — do not operate', 'سنگین خرابی — استعمال منع ہے'],
  measure: ['القياس والوحدة', 'Measurement and unit', 'پیمائش اور اکائی'],
  notes: ['ملاحظات', 'Notes', 'تفصیلات'],
  photo: ['صورة المصعد', 'Elevator photo', 'لفٹ کی تصویر'],
  sign: ['توقيع العميل', 'Customer signature', 'صارف کے دستخط'],
  clear: ['مسح', 'Clear', 'صاف کریں'],
  error: ['تعذر الحفظ أو التحميل. تحقق من البيانات والاتصال وأعد المحاولة.', 'Could not save or load. Check inputs and connection and retry.', 'معلومات اور کنکشن چیک کر کے دوبارہ کوشش کریں۔'],
  sent: ['أُرسل للمراجعة ولم يُعتمد التشغيل بعد', 'Submitted. Operation pending approval.', 'جائزے کے لیے بھیج دیا گیا۔ استعمال کی منظوری باقی ہے۔']
};
type Translate = (key: keyof typeof labels) => string;
const button = 'rounded-xl bg-sky-800 text-white px-4 py-3 font-bold disabled:opacity-50';
const input = 'w-full min-w-0 border rounded-lg p-3 bg-white';

function Inspection({ job, t, done }: { job: Job; t: Translate; done: () => void }) {
  const report = job.report!;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [signed, setSigned] = useState(false);
  const [answers, setAnswers] = useState<Answer[]>(() => report.items.map(() => ({ result: '', notes: '', measure: '' })));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('photo') as File;
    if (busy || !signed) return;
    setBusy(true);
    setFailed(false);
    try {
      const evidence = crypto.randomUUID();
      const files = { 'photo.jpg': await photograph(file), 'signature.png': await encode(canvas.current!) };
      for (const [name, blob] of Object.entries(files)) {
        const { error } = await proof().upload(report.id + '/' + evidence + '/' + name, blob);
        if (error) throw error;
      }
      await fieldWork('finish', { visit: job.id, id: report.id, answers, evidence });
      done();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  function draw(event: React.PointerEvent<HTMLCanvasElement>) {
    const el = event.currentTarget;
    const ctx = el.getContext('2d')!;
    const rect = el.getBoundingClientRect();
    const x = (event.clientX - rect.left) * el.width / rect.width;
    const y = (event.clientY - rect.top) * el.height / rect.height;
    if (event.type === 'pointerdown') {
      el.setPointerCapture(event.pointerId);
      ctx.beginPath();
      ctx.moveTo(x, y);
    } else if (el.hasPointerCapture(event.pointerId)) {
      ctx.lineWidth = 3;
      ctx.lineTo(x, y);
      ctx.stroke();
      setSigned(true);
    }
  }

  return <form onSubmit={submit}>
    <fieldset disabled={busy} className="min-w-0 grid gap-4">
      {report.items.map((item, i) => {
        const update = (patch: Partial<Answer>) => setAnswers(old => old.map((row, j) => j === i ? { ...row, ...patch } : row));
        return <section key={i} className="border-t pt-4 grid gap-2 min-w-0">
          <strong>{i + 1}. {item}</strong>
          <select className={input} required aria-label={t('result')} value={answers[i].result} onChange={e => update({ result: e.target.value })}>
            <option value="">{t('result')}</option>
            {(['pass','fail','critical'] as const).map(k => <option key={k} value={k}>{t(k)}</option>)}
          </select>
          <input className={input} placeholder={t('measure')} maxLength={80} onChange={e => update({ measure: e.target.value })} />
          <textarea className={input} placeholder={t('notes')} maxLength={800} required={answers[i].result === 'critical'} onChange={e => update({ notes: e.target.value })} />
        </section>;
      })}
      <label className="min-w-0">{t('photo')}<input className={input} type="file" name="photo" required accept="image/*" capture="environment" /></label>
      <div>{t('sign')} <button type="button" className="p-3 text-sky-800" onClick={() => {
        canvas.current!.getContext('2d')!.clearRect(0, 0, 640, 240);
        setSigned(false);
      }}>{t('clear')}</button></div>
      <canvas ref={canvas} width={640} height={240} className="w-full touch-none border rounded-lg bg-slate-50"
        aria-label={t('sign')} onPointerDown={draw} onPointerMove={draw} />
      {answers.some(x => x.result === 'critical') && <strong className="text-red-800">{t('critical')}</strong>}
      {failed && <p role="alert">{t('error')}</p>}
      <button disabled={!signed || busy} className={button}>{busy ? '…' : t('finish')}</button>
    </fieldset>
  </form>;
}

export default function Technician() {
  const { signOut, user } = useSupabaseAuth();
  const [language, change] = useState(0);
  const t: Translate = key => labels[key][language];
  const [work, setWork] = useState<Work>();
  const [busy, setBusy] = useState(false);
  const [message, notify] = useState<'error'|'sent'>();
  async function load(visit?: string, sent = false) {
    setBusy(true);
    notify(sent ? 'sent' : undefined);
    try {
      if (visit) await fieldWork('start', { visit });
      setWork(await fieldWork());
    } catch { notify('error'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  return <main dir={language === 1 ? 'ltr' : 'rtl'} lang={['ar','en','ur'][language]} className="bg-slate-100 min-h-screen text-slate-900">
    <div className="max-w-xl mx-auto p-4 space-y-4" style={{ overflowWrap: 'anywhere' }}>
      <header className="flex gap-3 flex-wrap items-center justify-between">
        <strong className="text-sky-900 text-xl">JEELCO</strong>
        <select aria-label="Language" className="p-3 rounded-lg" value={language} onChange={e => change(+e.target.value)}>
          {['العربية','English','اردو'].map((x,i) => <option key={x} value={i}>{x}</option>)}
        </select>
        <button onClick={signOut} className="p-3">{t('leave')}</button>
      </header>
      <div className="flex items-center justify-between gap-2">
        <div><h1 className="text-xl font-bold">{t('title')}</h1>{user?.full_name}</div>
        <button className={button} disabled={busy} onClick={() => load()}>{busy ? '…' : t('refresh')}</button>
      </div>
      {message && <p role="status">{t(message)}</p>}
      {work && !work.jobs.length && <p>{t(work.linked ? 'empty' : 'link')}</p>}
      {work?.jobs.map(job => <article key={String(job.visit)+job.id} className="p-4 rounded-2xl shadow-sm bg-white space-y-3">
        <h2 className="font-bold text-sky-900">{t(job.visit ? 'visit' : 'ticket')} · {job.id}</h2>
        <p>{job.location} {job.asset}</p>
        <p dir="auto">{job.description || [job.date,job.time].join(' ')}</p>
        {job.visit && (job.report ? <React.Fragment key={job.report.id}><Inspection job={job} t={t} done={() => {
          setWork(old => old && ({ ...old, jobs: old.jobs.filter(x => x !== job) }));
          void load(undefined, true);
        }} /></React.Fragment> : <button className={button} disabled={busy} onClick={() => load(job.id)}>{t('start')}</button>)}
      </article>)}
    </div>
  </main>;
}
