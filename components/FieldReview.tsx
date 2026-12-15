import React, { useEffect, useState } from 'react';
import { fieldWork, proof, Report, Work } from '../lib/fieldWork';
import { downloadPdf } from '../lib/pdfShareService';

type Staff = {id: string; name: string}[];
type Run = (action?: string, payload?: object) => Promise<void>;
const control = 'border rounded-lg p-2 max-w-full bg-white';
const button = 'bg-sky-800 text-white rounded-lg px-4 py-2 disabled:opacity-40';

function Review({ report: r, logo, name, run }: { report: Report; logo?: string; name: string; run: Run }) {
  const [images, setImages] = useState<string[]>([]);
  const [error, setError] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    let active = true;
    let urls: string[] = [];
    Promise.all(['photo.jpg','signature.png'].map(async file => {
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
  }, [r.id]);
  const id = 'report-' + r.id;
  return <div className="space-y-3">
    <article id={id} data-ticket-reference={r.visit} className="p-4 space-y-3 bg-white text-slate-900" style={{ overflowWrap: 'anywhere' }}>
      {logo ? <img alt="جيلكو" src={logo} className="h-16" /> : <b className="text-sky-800 text-2xl">JEELCO | جيلكو</b>}
      <h3 className="font-bold">تقرير فحص المصعد · {r.asset} · زيارة {r.visit}</h3>
      <p>{name} · {new Date(r.started).toLocaleString('ar-SA')} — {new Date(r.finished).toLocaleString('ar-SA')}</p>
      {r.answers.map((a,i) => <section className="border-t py-2" key={i}>
        <b>{r.items[i]} · {a.result === 'pass' ? 'سليم' : a.result === 'fail' ? 'خلل' : 'حرج'}</b>
        <p>{a.measure} {a.notes}</p>
      </section>)}
      {images.map((url,i) => <figure key={url}><figcaption>{i ? 'توقيع العميل' : 'صورة المصعد'}</figcaption>
        <img src={url} className="max-h-72 max-w-full" alt="" onError={() => setError(true)} /></figure>)}
      {r.critical && <p className="text-red-800">خلل حرج · {r.remedy || 'يمنع التشغيل حتى المعالجة والمراجعة'}</p>}
      <strong>{r.approved ? 'اعتمد المهندس التشغيل في ' + new Date(r.approved).toLocaleString('ar-SA') + ' · ' + r.engineer : 'لم يُعتمد التشغيل'}</strong>
    </article>
    {error && <p role="alert">تعذر عرض الدليل أو إنشاء التقرير</p>}
    {!!images.length && !error && <div className="flex gap-2 flex-wrap">
      <button className={button} onClick={() => downloadPdf(id,id+'.pdf').catch(() => setError(true))}>PDF</button>
      {!r.approved && (r.critical && !r.remedy ? <>
        <textarea className={control} placeholder="تفاصيل المعالجة والتحقق الميداني" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} />
        <button className={button} disabled={note.trim().length<5} onClick={() => run('repair',{id:r.id,remedy:note})}>توثيق المعالجة</button>
      </> : <button className={button} onClick={() => {
        if (confirm('هل راجعت الفحص والمعالجة وتؤكد صلاحية التشغيل؟')) void run('approve',{id:r.id});
      }}>اعتماد التشغيل</button>)}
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
      setError(e.message === 'critical' ? 'توجد حالة حرجة للمصعد. عالج الحالات واعتمد الأقدم أولاً.' : 'تعذّر تنفيذ الطلب. تحقق من الربط والصلاحيات وحاول مجدداً.');
    } finally { setBusy(false); }
  };
  return {data, busy, error, run};
}

type PanelProps = { technicians: Staff; logo?: string };

export function FieldReview(props: PanelProps) {
  const state = useFieldReview();
  return <ReviewPanel {...props} state={state} />;
}

export function ReviewPanel({ technicians, logo, state, employee, panel, links }: PanelProps & {
  state: ReturnType<typeof useFieldReview>; employee?: string;
  panel?: React.Ref<HTMLDetailsElement>; links?: React.Ref<HTMLDetailsElement>;
}) {
  const {data,busy,error,run} = state;
  const [selected,select] = useState('');
  const reports = data?.reports.filter(row => !employee || row.employee === employee) ?? [];
  const report = reports.find(r => r.id === selected);
  return <details ref={panel} className="bg-white rounded-xl p-4 mb-4" onToggle={e => {
    if (e.currentTarget.open && !data && !busy) void run();
  }}>
    <summary className="font-bold cursor-pointer">فحوص الفنيين والمراجعة الهندسية</summary>
    <fieldset disabled={busy} className="space-y-3 py-4 min-w-0">
      <button className={button} onClick={() => run()}>{busy ? '…' : 'تحديث'}</button>
      {error && <p role="alert">{error}</p>}
      {data?.users && <details ref={links}><summary>ربط الفنيين وتعيين المهندسين</summary>
        {data.users.map(u => <div className="flex flex-wrap items-center gap-2 my-2" key={u.id}>
          <span>{u.name} · {u.role}</span>
          {u.role === 'technician' ? <select className={control} value={u.employee || ''} onChange={e =>
            run('assign',{account:u.id,employee:e.target.value,mode:e.target.value ? 'link':'remove'})}>
            <option value="">غير مرتبط</option>
            {technicians.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select> : <button className={control} onClick={() => run('assign',{account:u.id,mode:u.linked?'remove':'engineer'})}>
            {u.linked?'إلغاء تعيين المهندس':'تعيين مهندس مراجعة'}
          </button>}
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
        {reports.map(r => <option key={r.id} value={r.id}>{r.visit} · {r.asset} · {r.approved?'معتمد':r.critical?'حرج':'للمراجعة'}</option>)}
      </select>}
      {report && <React.Fragment key={report.id}><Review report={report} name={technicians.find(t=>t.id===report.employee)?.name || report.employee} logo={logo} run={run} /></React.Fragment>}
    </fieldset>
  </details>;
}
