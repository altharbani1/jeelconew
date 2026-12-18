import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Camera, CheckCircle2, Clock3, Phone, Play, Send } from 'lucide-react';
import { Answer, Job, fieldWork, photograph, encode, proof, fieldText } from '../lib/fieldWork';
import { statusLabel, priorityLabel, jobNumber, appointment } from '../lib/fieldLabels';

type Props = {
  job: Job;
  language: number;
  back: () => void;
  reload: (sent?: boolean) => Promise<void>;
  busy: boolean;
};
type Translate = (ar: string, en: string, ur: string) => string;
const card = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4 min-w-0';
const control = 'block w-full mt-1.5 min-w-0 border border-slate-300 rounded-xl p-3 font-normal bg-white text-base text-slate-900 focus:ring-2 focus:ring-teal-600';
const primary = 'flex gap-2 items-center justify-center w-full rounded-xl min-h-14 px-3 py-3 font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50';
const conditions = (t: Translate) => ({
  working: t('يعمل بشكل طبيعي','Operating normally','معمول کے مطابق کام کر رہی ہے'),
  limited: t('تشغيل محدود','Limited operation','محدود استعمال'),
  stopped: t('متوقف','Out of service','استعمال بند')
});

function Facts({rows, empty}: {rows: [string,string?][]; empty:string}) {
  return <dl className="grid sm:grid-cols-2 gap-4">
    {rows.map(([label,value]) => <div key={label}>
      <dt className="text-sm text-slate-500 mb-1">{label}</dt>
      <dd className={value ? 'font-semibold' : 'text-slate-400'}><bdi>{value || empty}</bdi></dd>
    </div>)}
  </dl>;
}

function Photo({label, name}: {label:string; name:string}) {
  const [file,setFile] = useState<File>();
  const [image,setImage] = useState('');
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setImage(url);
    return () => URL.revokeObjectURL(url);
  },[file]);
  return <label className="relative grid place-content-center text-center cursor-pointer min-h-32 rounded-xl border border-dashed border-teal-600 bg-teal-50 text-teal-900 p-2 gap-2 focus-within:ring-2 ring-teal-600">
    {file && image ? <img src={image} className="w-full h-28 object-contain" alt=""/> : <Camera className="mx-auto"/>}
    {label}
    <input type="file" name={name} required accept="image/*" aria-label={label}
      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onChange={e=>setFile(e.target.files?.[0])}/>
  </label>;
}

function Inspection({job,t,language,done}: {job:Job;t:Translate;language:number;done:()=>Promise<void>}) {
  const report = job.report!;
  const canvas = useRef<HTMLCanvasElement>(null);
  // Reuse confirmed uploads only for this inspection and this exact set of photos/signature.
  const upload = useRef<{folder:string; sent:Set<string>} | null>(null);
  const [signed,setSigned] = useState(false);
  const [answers,setAnswers] = useState<Answer[]>(()=>report.items.map((_,i)=>report.answers?.[i] ?? { result:'', notes:'', measure:'' }));
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [condition,setCondition] = useState<string>(report.condition || '');
  const critical = report.critical || answers.some(x=>x.result==='critical');
  const choices = conditions(t);
  const results = {
    pass:t('سليم','Pass','درست'),
    fail:t('خلل','Fault','خرابی'),
    critical:t('حرج — يمنع التشغيل','Critical — do not operate','سنگین خرابی — استعمال منع ہے')
  };

  async function submit(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !signed) return;
    const fields = new FormData(event.currentTarget);
    const value = (name:string) => String(fields.get(name) || '').trim();
    if (!value('performed') || answers.some(x=>x.result!=='pass' && !x.notes.trim())) {
      setMessage(t('دوّن الأعمال المنفذة وملاحظات كل خلل','Describe the work and each failed check','کام اور ہر خرابی کی تفصیل درج کریں'));
      return;
    }
    setBusy(true);
    setMessage('');
    let failure = t('تعذرت قراءة الصور. اختر صوراً صالحة.','Choose valid image files.','درست تصاویر منتخب کریں۔');
    try {
      const batch = upload.current ??= {folder:crypto.randomUUID(),sent:new Set<string>()};
      const evidence=batch.folder;
      const files = {
        'before.jpg': () => photograph(fields.get('before') as File),
        'photo.jpg': () => photograph(fields.get('after') as File),
        'signature.png': () => encode(canvas.current!)
      };
      const decodeFailure=failure;
      for (const [name,encodeFile] of Object.entries(files)) {
        if (batch.sent.has(name)) continue;
        failure=decodeFailure;
        const blob=await encodeFile();
        failure = t('تعذر رفع المرفقات. تحقق من الاتصال وأعد المحاولة.','Upload failed. Check your connection and retry.','اپ لوڈ ناکام ہوا۔ کنکشن چیک کر کے دوبارہ کوشش کریں۔');
        const {error} = await proof().upload(report.id+'/'+evidence+'/'+name,blob);
        if (error) {
          // A lost success response can make retrying this path conflict. Never overwrite proof.
          if ('statusCode' in error && String(error.statusCode)==='409') upload.current=null;
          throw error;
        }
        batch.sent.add(name);
      }
      failure = t('تعذر إرسال التقرير. تحقق من الإسناد والحقول المطلوبة.','Submission failed. Check assignment and required fields.','رپورٹ جمع نہیں ہوئی۔ تفویض اور مطلوبہ معلومات چیک کریں۔');
      await fieldWork('finish',{visit:job.id,ticket:!job.visit,id:report.id,answers,evidence,
        condition:critical?'stopped':condition,performed:value('performed'),faults:value('faults'),notes:value('notes')});
      failure=t('تم الإرسال. حدّث القائمة.','Submitted. Refresh the list.','رپورٹ جمع ہو گئی۔ فہرست تازہ کریں۔');
      await done();
    } catch {
      setBusy(false);
      setMessage(failure);
    }
  }

  function draw(e: React.PointerEvent<HTMLCanvasElement>) {
    if (busy || !e.isPrimary) return;
    const el=e.currentTarget;
    const ctx=el.getContext('2d')!;
    const rect=el.getBoundingClientRect();
    const x=(e.clientX-rect.left)*el.width/rect.width;
    const y=(e.clientY-rect.top)*el.height/rect.height;
    if (e.type==='pointerdown') {
      el.setPointerCapture(e.pointerId);
      ctx.beginPath();
      ctx.moveTo(x,y);
    } else if (el.hasPointerCapture(e.pointerId)) {
      upload.current=null;
      ctx.lineWidth=3;
      ctx.lineTo(x,y);
      ctx.stroke();
      setSigned(true);
    }
  }

  const count=answers.filter(x=>x.result).length;
  const signature=t('توقيع العميل','Customer signature','صارف کے دستخط');
  return <form onSubmit={submit} onChange={event=>{
    if (event.target instanceof HTMLInputElement && event.target.type==='file') upload.current=null;
  }}>
    <fieldset disabled={busy} className="space-y-4 min-w-0">
      <section className={card}>
        <div className="flex justify-between gap-2 font-bold">
          <h3>{t('الفحص الفني','Technical inspection','تکنیکی معائنہ')}</h3>
          <bdi className="text-teal-800">{count} / {answers.length}</bdi>
        </div>
        <progress className="w-full h-2 accent-teal-700" max={answers.length} value={count}/>
        {report.items.map((item,i)=>{
          const update=(patch:Partial<Answer>)=>setAnswers(old=>old.map((row,j)=>j===i?{...row,...patch}:row));
          const parts=fieldText(item).split(' / ');
          const title=(parts.length===3 ? parts[language] : fieldText(item)) || t('بند فحص','Check','جانچ');
          return <div key={i} className="border-t pt-4">
            <strong>{i+1}. <bdi>{title}</bdi></strong>
            <div className="grid sm:grid-cols-2 gap-x-3">
              <select className={control} required aria-label={title} value={answers[i].result} onChange={e=>update({result:e.target.value})}>
                <option value="">{t('اختر النتيجة','Choose result','نتیجہ منتخب کریں')}</option>
                {Object.entries(results).map(([k,v])=><option key={k} value={k}>{v}</option>)}
              </select>
              <input className={control} placeholder={t('القياس والوحدة','Measurement and unit','پیمائش اور اکائی')} value={answers[i].measure} maxLength={80} onChange={e=>update({measure:e.target.value})}/>
            </div>
            <textarea value={answers[i].notes} className={control} placeholder={answers[i].result && answers[i].result!=='pass'?t('وصف الخلل مطلوب','Fault description required','خرابی کی تفصیل ضروری ہے'):t('ملاحظات','Notes','نوٹس')} maxLength={800} required={answers[i].result!=='pass'} onChange={e=>update({notes:e.target.value})}/>
          </div>;
        })}
      </section>
      <section className={card}>
        <h3 className="font-bold">{t('تقرير العمل','Service report','کام کی رپورٹ')}</h3>
        <label className="block">{t('الأعطال','Faults','خرابیاں')}<textarea className={control} name="faults" defaultValue={report.faults || ''} maxLength={2000}/></label>
        <label className="block">{t('الأعمال المنفذة','Work performed','کیا گیا کام')} *
          <textarea className={control} required name="performed" defaultValue={report.performed || ''} maxLength={2000} minLength={1}/>
        </label>
        <label className="block">{t('ملاحظات إضافية','Additional notes','اضافی نوٹس')}<textarea className={control} name="notes" defaultValue={report.notes || ''} maxLength={2000}/></label>
        <label className="block">{t('حالة المصعد بعد العمل','Elevator after service','کام کے بعد لفٹ کی حالت')} *
          <select required className={control} value={critical?'stopped':condition} disabled={critical} onChange={e=>setCondition(e.target.value)}>
            <option value="">{t('اختر الحالة','Choose condition','حالت منتخب کریں')}</option>
            {Object.entries(choices).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {critical && <strong className="block text-red-800">{results.critical}</strong>}
      </section>
      <section className={card}>
        <h3 className="font-bold">{t('توثيق العمل','Evidence','ثبوت')}</h3>
        <div className="grid grid-cols-2 gap-3">
          <Photo label={t('صورة قبل','Before','پہلے کی تصویر')} name="before"/>
          <Photo label={t('صورة بعد','After','بعد کی تصویر')} name="after"/>
        </div>
        <div className="flex items-center justify-between">{signature} *
          <button type="button" className="p-3 text-teal-800" onClick={()=>{
            canvas.current!.getContext('2d')!.clearRect(0,0,640,240);
            setSigned(false);
          }}>{t('مسح','Clear','صاف کریں')}</button>
        </div>
        <canvas ref={canvas} width={640} height={240} className="w-full touch-none rounded-xl border border-slate-300 bg-slate-50" aria-label={signature} onPointerDown={draw} onPointerMove={draw}/>
      </section>
      <button className={primary} disabled={!signed || busy}><Send size={19}/>{busy?t('جارٍ الإرسال…','Submitting…','جمع ہو رہا ہے…'):t('إنهاء وإرسال للمراجعة','Finish and submit for review','مکمل کر کے جائزے کے لیے بھیجیں')}</button>
      {message && <p role="alert" className="text-red-800">{message}</p>}
    </fieldset>
  </form>;
}

export default function TechnicianDetail({job, language, back, reload, busy}:Props) {
  const t: Translate=(ar,en,ur)=>[ar,en,ur][language];
  const [starting,setStarting]=useState(false);
  const [failed,setFailed]=useState(false);
  const empty=t('غير متوفر','Not provided','دستیاب نہیں');
  const report=job.report;
  const phone=fieldText(job.phone).replace(/[\s()-]/g,'');
  const events: [string,string?][]=[
    [t('الإسناد','Assigned','تفویض'),job.assignedAt],
    [t('بدء العمل','Started','آغاز'),report?.started],
    [t('إنهاء العمل والإرسال','Finished and submitted','کام مکمل اور رپورٹ جمع'),report?.finished],
    [t('طلب تصحيح','Correction requested','اصلاح کی درخواست'),report?.corrected_at],
    [t('اعتماد المهندس','Approved','منظوری'),report?.approved],
    [t('الإغلاق','Completed','تکمیل'),report?.completed]
  ];
  function stamp(value?:string) {
    if (!value || !Number.isFinite(Date.parse(value))) return empty;
    return new Date(value).toLocaleString(['ar-SA-u-ca-gregory-nu-latn','en-GB','ur-PK'][language],{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Riyadh'});
  }
  return <article className="space-y-4 text-slate-900 text-start mx-auto max-w-3xl pb-12" style={{overflowWrap:'anywhere'}}>
    <button className="inline-flex items-center gap-2 text-teal-800 min-h-12 font-bold" onClick={back}>
      <ArrowLeft size={18} className="rtl:rotate-180"/>{t('جميع الأعمال','All jobs','تمام کام')}
    </button>
    <section className="rounded-2xl bg-slate-900 text-white p-5 space-y-3">
      <div className="flex gap-3 flex-wrap justify-between items-center">
        <strong>{job.visit?t('صيانة دورية','Scheduled maintenance','باقاعدہ دیکھ بھال'):t('بلاغ عطل','Fault call','خرابی کی اطلاع')}</strong>
        <bdi className="text-teal-200">{jobNumber(job,language)}</bdi>
      </div>
      <h1 className="text-xl font-bold"><bdi>{job.customer || empty}</bdi></h1>
      <div className="flex gap-2 items-center"><Clock3 size={17}/>{appointment(job,language)}</div>
      <div className="flex flex-wrap gap-2 text-sm"><span className="rounded-full bg-teal-100 text-teal-900 px-3 py-1">{statusLabel(job,language)}</span>
        <span className="rounded-full bg-white/15 px-3 py-1">{t('الأولوية','Priority','ترجیح')} · {priorityLabel(job,language)}</span>
      </div>
    </section>
    {job.status==='assigned' && <button className={primary} disabled={busy || starting} onClick={async()=>{
      setStarting(true);
      setFailed(false);
      try {
        await fieldWork('start',{visit:job.id,ticket:!job.visit});
        await reload();
      } catch {setFailed(true);} finally {setStarting(false);}
    }}><Play size={19}/>{starting?'…':t('بدء العمل','Start work','کام شروع کریں')}</button>}
    {failed && <p role="alert" className="text-red-800">{t('تعذّر تأكيد بدء العمل. حدّث القائمة وتحقق من الإسناد.','Could not confirm start. Refresh and check your assignment.','آغاز کی تصدیق نہیں ہوئی۔ فہرست تازہ کریں اور تفویض چیک کریں۔')}</p>}
    <section className={card}>
      <h2 className="font-bold">{t('الموقع والمصعد','Site and elevator','مقام اور لفٹ')}</h2>
      <Facts empty={empty} rows={[
        [t('المشروع','Project','منصوبہ'),job.project],[t('المبنى','Building','عمارت'),job.building],
        [t('الموقع','Location','مقام'),job.location],[t('المصعد','Elevator','لفٹ'),job.asset],
        [t('الرقم التشغيلي','Unit number','یونٹ نمبر'),job.assetNumber],[t('النوع','Type','قسم'),job.assetType]
      ]}/>
      {/^[+]?\d{5,15}$/.test(phone) && <a className="inline-flex gap-2 items-center p-3 rounded-xl bg-teal-50 text-teal-800" href={'tel:'+phone}><Phone size={17}/>{t('اتصال','Call','کال')} <bdi>{phone}</bdi></a>}
    </section>
    <section className={card}>
      <Facts empty={empty} rows={[[t('وصف العمل','Work description','کام کی تفصیل'),job.description],[t('تعليمات المهندس','Engineer instructions','انجینئر کی ہدایات'),job.instructions]]}/>
    </section>
    <section className={card}>
      <h2 className="font-bold">{t('سجل المهمة','Job history','کام کی تاریخ')}</h2>
      {events.filter(([,v],i)=>!i || v).sort((a,b)=>(Date.parse(a[1]!)||0)-(Date.parse(b[1]!)||0)).map(([label,value])=>
        <div key={label} className="flex gap-2 items-center flex-wrap text-sm"><CheckCircle2 size={16} className="text-teal-700"/>{label}<span className="ms-auto text-slate-600">{stamp(value)}</span></div>)}
    </section>
    {job.status==='correction' && <div className="p-4 bg-amber-50 text-amber-900 rounded-xl"><strong>{statusLabel(job,language)}</strong><p>{job.correction || report?.correction || empty}</p></div>}
    {report && (job.status==='in_progress' || job.status==='correction') &&
      <React.Fragment key={report.id}><Inspection job={job} t={t} language={language} done={()=>reload(true)}/></React.Fragment>}
    {report?.finished && job.status!=='correction' && <section className={card}>
      <h2 className="font-bold">{t('تقرير العمل','Service report','کام کی رپورٹ')}</h2>
      <Facts empty={empty} rows={[
        [t('الأعمال المنفذة','Work performed','کیا گیا کام'),report.performed],
        [t('حالة المصعد','Elevator condition','لفٹ کی حالت'),report.condition && conditions(t)[report.condition]],
        [t('الأعطال','Faults','خرابیاں'),report.faults],[t('ملاحظات','Notes','نوٹس'),report.notes]
      ]}/>
    </section>}
  </article>;
}
