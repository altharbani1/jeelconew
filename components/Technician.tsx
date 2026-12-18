import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, CalendarDays, CheckCheck, ChevronRight, CircleAlert, ClipboardList,
  Clock3, Flag, Globe2, Inbox, LogOut, MapPin, RefreshCw, Search, SlidersHorizontal, ArrowUpDown, Wrench } from 'lucide-react';
import { supabase } from '../services/supabaseClient';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { fieldText, fieldWork, type Job, type Work } from '../lib/fieldWork';
import { appointment, jobNumber, locales, priorities, priorityLabel, stages, statusLabel } from '../lib/fieldLabels';
import TechnicianDetail from './TechnicianDetail';
import './technician.css';

const labels = {
  title: ['أوامر العمل','Work orders','کام کے احکامات'],
  leave: ['خروج','Sign out','لاگ آؤٹ'],
  refresh: ['تحديث','Refresh','تازہ کریں'],
  loading: ['جارٍ تحميل الأعمال','Loading work orders','کام لوڈ ہو رہا ہے'],
  empty: ['لا توجد أعمال مسندة إليك حالياً','No work assigned yet','فی الحال کوئی کام نہیں'],
  link: ['اطلب ربط حسابك بالموظف من مسؤول الصيانة','Ask your supervisor to link your employee record','اپنے نگران سے اکاؤنٹ منسلک کروائیں'],
  visit: ['صيانة دورية','Scheduled maintenance','معمول کی دیکھ بھال'],
  ticket: ['بلاغ عطل','Fault call','خرابی کی اطلاع'],
  error: ['تعذّر تحديث الأعمال. تحقق من الاتصال وأعد المحاولة.','Could not refresh. Check the connection and retry.','کنکشن چیک کریں اور دوبارہ کوشش کریں۔'],
  sent: ['أُرسل التقرير للمراجعة الهندسية','Submitted for engineering review','رپورٹ انجینئر کے جائزے کے لیے بھیج دی گئی'],
  online: ['متصل','Online','آن لائن'],
  offline: ['غير متصل','Offline','آف لائن'],
  synced: ['آخر تحديث','Updated','آخری تازہ کاری'],
  technician: ['فني الصيانة','Technician','ٹیکنیشن'],
  all: ['الإجمالي','Total','کل'],
  assigned: ['جديدة','New','نئے'],
  in_progress: ['قيد التنفيذ','In progress','جاری'],
  late: ['متأخرة','Overdue','تاخیر'],
  completed: ['مكتملة','Completed','مکمل'],
  search: ['ابحث برقم العمل أو العميل أو الموقع','Search reference, customer or site','نمبر، صارف یا جگہ تلاش کریں'],
  filter: ['تصفية','Filters','فلٹر'],
  type: ['نوع العمل','Job type','کام کی قسم'],
  status: ['الحالة','Status','حالت'],
  priority: ['الأولوية','Priority','ترجیح'],
  none: ['لا توجد نتائج مطابقة','No matching orders','کوئی نتیجہ نہیں'],
  clear: ['مسح التصفية','Clear filters','فلٹر صاف کریں'],
  customer: ['العميل غير محدد','Customer unavailable','صارف نامعلوم'],
  site: ['الموقع غير محدد','Site unavailable','مقام نامعلوم'],
  project: ['المشروع غير محدد','Project unavailable','منصوبہ نامعلوم'],
  lift: ['المصعد غير محدد','Lift unavailable','لفٹ نامعلوم'],
  details: ['عرض التفاصيل','View details','تفصیلات دیکھیں'],
  more: ['عرض المزيد','Show more','مزید دکھائیں'],
  lost: ['لم يعد العمل متاحاً لك','This job is no longer available','یہ کام اب دستیاب نہیں'],
};
type Translate = (key: keyof typeof labels) => string;
const keyOf = (j: Job) => (j.visit ? 'v' : 't') + j.id;
const stats = [['all',ClipboardList],['assigned',Inbox],['in_progress',Clock3],['late',CircleAlert],['completed',CheckCheck]] as const;
function overdue(job: Job, now: string) {
  if (!['assigned','in_progress','correction'].includes(job.status) || !/^\d{4}-\d\d-\d\d/.test(job.date)) return false;
  return job.date.slice(0,10)+'T'+(job.time?.match(/^\d\d:\d\d/)?.[0] || '23:59') < now;
}

function Card({job, late, t, lang, open, busy}: {busy:boolean; job: Job; late:boolean; t: Translate; lang:number; open:()=>void}) {
  const Icon = job.visit ? CalendarDays : Wrench;
  return <article className="tech-card">
    <div className="flex items-center justify-between gap-2 flex-wrap text-sm font-bold">
      <span className="inline-flex items-center gap-2 text-teal-800"><Icon size={17}/>{t(job.visit?'visit':'ticket')}</span>
      <bdi className="text-slate-500">{jobNumber(job, lang)}</bdi>
    </div>
    <h2 className="font-extrabold text-xl mt-3 mb-2" dir="auto">{job.customer || t('customer')}</h2>
    <div className="grid gap-2 text-slate-600 text-sm">
      <span><Building2/>{job.project || t('project')}</span>
      <span><MapPin/>{[job.building===job.project ? null : job.building,job.location].filter(Boolean).join(' · ') || t('site')}</span>
      <span><ArrowUpDown/>{[job.asset,job.assetNumber,job.assetType].filter(Boolean).join(' · ') || t('lift')}</span>
    </div>
    <div className="flex items-center gap-2 flex-wrap py-4 text-xs font-bold">
      <span className="tech-tag" data-stage={job.status}>{statusLabel(job,lang)}</span>
      <span className="inline-flex gap-1 items-center" data-priority={job.priority}><Flag size={14}/>{t('priority')} · {priorityLabel(job,lang)}</span>
    </div>
    <footer className="flex flex-wrap items-center justify-between gap-2 mt-auto border-t pt-3">
      <div className={'text-sm font-bold flex items-center gap-1 '+(late?'text-red-700':'text-slate-700')}>
        <Clock3 size={16}/><span>{appointment(job,lang)}{late && ' · '+t('late')}</span>
      </div>
      <button className="tech-primary" disabled={busy} onClick={open}>{t('details')}<ChevronRight size={16} className="rtl:rotate-180"/></button>
    </footer>
  </article>;
}

export default function Technician() {
  const { signOut, user } = useSupabaseAuth();
  const [language, change] = useState(() => Math.max(0,['ar','en','ur'].indexOf(localStorage.getItem('field-lang') || 'ar')));
  const t: Translate = key => labels[key][language];
  const [work, setWork] = useState<Work>();
  const [busy,setBusy] = useState(true);
  const [online,setOnline] = useState(navigator.onLine);
  const [updated,sync] = useState<Date>();
  const [message,notify] = useState<'error'|'sent'|'lost'>();
  const [selected,select] = useState('');
  const [query,search] = useState('');
  const [status,setStatus] = useState('');
  const [type,setType] = useState('');
  const [priority,setPriority] = useState('');
  const [filters,expand] = useState(false);
  const [limit,setLimit] = useState(24);
  const pending = useRef<Promise<void> | null>(null);
  const revision = useRef<string | undefined>(undefined);
  const checking = useRef(false);
  const lastRefresh = useRef(0);
  useEffect(()=>setLimit(24),[query,status,type,priority]);
  const scroll = useRef(0);
  function back() {
    select('');
    requestAnimationFrame(()=>window.scrollTo(0,scroll.current));
  }
  function failure(error: unknown) {
    if (error && typeof error==='object' && 'code' in error &&
        ['42501','PGRST301','PGRST303','P0002'].includes(String(error.code))) {
      setWork(undefined);
      revision.current=undefined;
      select('');
    }
    notify('error');
  }
  function reload(sent=false):Promise<void> {
    if (pending.current) return pending.current;
    setBusy(true);
    notify(sent?'sent':undefined);
    if (sent) back();
    pending.current=fieldWork().then(result=>{
      revision.current=(result as Work & {revision?:string}).revision;
      lastRefresh.current=Date.now();
      setWork(result);
      sync(new Date());
      if (!sent && selected && !result.jobs.some(j=>keyOf(j)===selected)) { back(); notify('lost'); }
    }).catch(error=>{
      failure(error);
      if (selected && !sent) throw error;
    }).finally(()=>{
      pending.current=null;
      setBusy(false);
    });
    return pending.current;
  }
  useEffect(()=>{
    void reload();
    const connect = () => setOnline(navigator.onLine);
    window.addEventListener('online',connect);
    window.addEventListener('offline',connect);
    return ()=>{ window.removeEventListener('online',connect); window.removeEventListener('offline',connect); };
  },[]);
  useEffect(()=>{
    // Never replace an inspection while the technician is editing or uploading.
    if (selected) return;
    let disposed=false;
    const visible=()=>navigator.onLine && !document.hidden;
    const refresh=()=>{
      if (visible() && Date.now()-lastRefresh.current>750) void reload();
    };
    const check=async()=>{
      if (!visible() || pending.current || checking.current) return;
      if (!revision.current) return refresh();
      checking.current=true;
      const before=revision.current;
      try {
        const result=await fieldWork('changes') as Work & {revision?:string};
        if (!disposed && !pending.current && before===revision.current) {
          if (result.revision!==before) await reload();
          else notify(previous=>previous==='error'?undefined:previous);
        }
      } catch (error) {
        if (!disposed && !pending.current) failure(error);
      } finally {checking.current=false;}
    };
    refresh();
    // Realtime carries no work data. Re-read only the authenticated user's queue.
    let wake: number | undefined;
    const signal = () => {
      window.clearTimeout(wake);
      wake = window.setTimeout(() => {
        if (disposed || !visible()) return;
        if (pending.current || checking.current) { signal(); return; }
        void check();
      },250);
    };
    const channel = user?.id ? supabase.channel('dispatch-'+user.id)
      .on('postgres_changes',{ event:'*', schema:'public', table:'maintenance_invalidation',
        filter:'account=eq.'+user.id },signal)
      .subscribe(status => { if (status === 'SUBSCRIBED') signal(); }) : undefined;
    const timer=window.setInterval(check,10000);
    window.addEventListener('online',refresh);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{
      disposed=true;
      window.clearTimeout(wake);
      if (channel) void supabase.removeChannel(channel);
      window.clearInterval(timer);
      window.removeEventListener('online',refresh);
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[selected,user?.id]);
  const jobs=useMemo(()=>work?.jobs ?? [],[work]);
  const active=selected?jobs.find(j=>keyOf(j)===selected):undefined;
  const now=new Date().toLocaleString('sv-SE',{timeZone:'Asia/Riyadh'}).slice(0,16).replace(' ','T');
  const totals=useMemo(()=>{
    const counts={all:jobs.length,assigned:0,in_progress:0,late:0,completed:0};
    for (const job of jobs) {
      if (job.status==='assigned'||job.status==='in_progress'||job.status==='completed') counts[job.status]++;
      if (overdue(job,now)) counts.late++;
    }
    return counts;
  },[jobs,now]);
  const visible=useMemo(()=>{
    const needle=query.trim().toLowerCase();
    return jobs.filter(j=>(!status || (status==='late'?overdue(j,now):j.status===status)) &&
      (!type || type===(j.visit?'visit':'ticket')) && (!priority || priority===j.priority) &&
      (!needle || [j.customer,j.number,j.project,j.location,j.building,j.asset,j.assetNumber,j.description]
        .join(' ').toLowerCase().includes(needle)));
  },[jobs,status,now,type,priority,query]);
  const filterCount=[status,type,priority].filter(Boolean).length;
  const languageCode=['ar','en','ur'][language];
  const logo=work?.logo;
  return <main dir={language===1?'ltr':'rtl'} lang={languageCode} className="tech-portal">
    <header className="bg-white border-b">
      <div className="tech-width flex items-center gap-2 py-3 flex-wrap">
        {logo && /^(data:image\/(png|jpeg|webp);base64,|https:\/\/)/i.test(logo) ?
          <img src={logo} alt="JEELCO" className="max-w-24 h-11 object-contain" referrerPolicy="no-referrer"/> :
          <strong className="text-lg text-sky-950 font-black tracking-tight" dir="ltr">JEELCO</strong>}
        <label className="ms-auto inline-flex items-center gap-1 text-sm font-bold"><Globe2 size={16}/>
          <select aria-label="Language" value={language} onChange={e=>{change(+e.target.value);localStorage.setItem('field-lang',['ar','en','ur'][+e.target.value]);}}>
            {['العربية','English','اردو'].map((x,i)=><option key={i} value={i}>{x}</option>)}
          </select>
        </label>
        <button className="inline-flex items-center gap-1 text-sm font-bold px-2" onClick={signOut}><LogOut size={16}/>{t('leave')}</button>
      </div>
    </header>
    <div className="tech-width py-4">
      {message && <div className="rounded-xl bg-white border p-3 mb-3 font-bold" role="status">{t(message)}</div>}
      {active ? <TechnicianDetail job={active} language={language} back={back} busy={busy} reload={reload}/> : <>
        <section className="tech-banner">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h1 className="text-2xl font-extrabold">{t('title')}</h1>
            <button className="rounded-xl bg-white/10 px-3 flex items-center gap-2 text-sm font-bold" disabled={busy} onClick={()=>void reload()}>
              <RefreshCw size={16} className={busy?'animate-spin':''}/>{t('refresh')}</button>
          </div>
          <div className="flex justify-between gap-2 items-center flex-wrap mt-2">
            <bdi className="font-bold">{fieldText(work?.technicianName)||fieldText(user?.full_name)||t('technician')}</bdi>
            <span className="flex gap-2 items-center text-xs"><i className={'w-2 h-2 rounded-full '+(online?'bg-teal-300':'bg-orange-300')}/>
              {t(online?'online':'offline')}{updated && ' · '+t('synced')+' '+updated.toLocaleTimeString(locales[language],{hour:'2-digit',minute:'2-digit'})}</span>
          </div>
        </section>
        {work && <div className="tech-stats">
          {stats.map(([value,Icon])=><button key={value} aria-pressed={(status||'all')===value} onClick={()=>setStatus(value==='all'||status===value?'':value)}>
            <strong><Icon size={16}/>{totals[value]}</strong>{t(value)}
          </button>)}
        </div>}
        {busy && !work && <div role="status" className="animate-pulse py-5 space-y-3">{t('loading')}<div className="bg-slate-200 rounded-xl h-24"/><div className="bg-white rounded-xl h-56"/></div>}
        {work && !!jobs.length && <>
          <div className="tech-toolbar">
            <label className="flex items-center gap-2 px-3 flex-1 min-w-0"><Search size={18} className="shrink-0 text-slate-500"/>
              <input type="search" className="w-full min-w-0" aria-label={t('search')} placeholder={t('search')} value={query} onChange={e=>search(e.target.value)}/>
            </label>
            <button aria-expanded={filters} className="flex items-center gap-2 px-3 bg-slate-100 text-sm rounded-xl font-bold" onClick={()=>expand(!filters)}>
              <SlidersHorizontal size={16}/>{t('filter')}{filterCount>0 && ' ('+filterCount+')'}</button>
            {filters && <div className="grid sm:grid-cols-3 gap-2 w-full">
              <select aria-label={t('type')} value={type} onChange={e=>setType(e.target.value)}><option value="">{t('type')}</option>
                <option value="visit">{t('visit')}</option><option value="ticket">{t('ticket')}</option></select>
              <select aria-label={t('status')} value={status} onChange={e=>setStatus(e.target.value)}><option value="">{t('status')}</option>
                {Object.entries(stages).map(([k,v])=><option key={k} value={k}>{v[language]}</option>)}<option value="late">{t('late')}</option></select>
              <select aria-label={t('priority')} value={priority} onChange={e=>setPriority(e.target.value)}><option value="">{t('priority')}</option>
                {Object.entries(priorities).map(([k,v])=><option key={k} value={k}>{v[language]}</option>)}</select>
            </div>}
            {(filterCount>0||query) && <button className="px-2 text-teal-800 font-bold text-sm" onClick={()=>{search('');setStatus('');setType('');setPriority('');}}>{t('clear')}</button>}
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.slice(0,limit).map(job=><React.Fragment key={keyOf(job)}><Card busy={busy} job={job} lang={language} t={t} late={overdue(job,now)}
              open={()=>{scroll.current=window.scrollY;notify(undefined);select(keyOf(job));window.scrollTo(0,0);}}/></React.Fragment>)}
          </div>
          {visible.length>limit && <button className="block mx-auto my-4 px-5 py-3 rounded-xl bg-teal-800 text-white font-bold"
            onClick={()=>setLimit(n=>n+24)}>{t('more')} ({limit}/{visible.length})</button>}
        </>}
        {work && !visible.length && <div role="status" className="text-center py-14 font-bold text-slate-600"><Inbox className="mx-auto mb-3" size={36}/>{t(!work.linked?'link':jobs.length?'none':'empty')}</div>}
      </>}
    </div>
  </main>;
}
