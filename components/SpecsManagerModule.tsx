
import React, { useState, useEffect, useRef } from 'react';
import { Database, Plus, Trash2, Save, RefreshCw, CheckCircle2, Pencil, ArrowUp, ArrowDown, X, Search } from 'lucide-react';
import { TechnicalSpecs, SpecsDatabase } from '../types';
import { DEFAULT_SPECS_DB, normalizeSpecsDatabase } from '../lib/specsDatabase';
import { useData } from '../contexts/DataContext.tsx';
import { useConfirm } from './AppFeedback.tsx';
import { VoucherStats, voucherFontStyle, voucherInputClass, voucherBtnClass, voucherBtnPrimaryClass } from './VoucherPrint.tsx';

const LABELS: Record<keyof TechnicalSpecs, string> = {
  elevatorType: 'نوع المصعد',
  capacity: 'الحمولة',
  speed: 'السرعة',
  stops: 'الوقفات',
  driveType: 'الماكينة (Drive)',
  controlSystem: 'الكنترول',
  powerSupply: 'الكهرباء',
  cabin: 'الكابينة',
  doors: 'الأبواب الداخلية',
  externalDoors: 'الأبواب الخارجية',
  machineRoom: 'غرفة الماكينة',
  rails: 'السكك (Guide Rails)',
  ropes: 'الحبال (Ropes)',
  safety: 'الأمان (Safety)',
  emergency: 'الطوارئ (Emergency)'
};

export const SpecsManagerModule: React.FC = () => {
  const confirmAction = useConfirm();
  const { specsDb, saveSpecsDb, specsError, reloadSpecsDb } = useData();

  const [db, setDb] = useState<SpecsDatabase>(DEFAULT_SPECS_DB);
  const [selectedCategory, setSelectedCategory] = useState<keyof TechnicalSpecs>('elevatorType');
  const [newItem, setNewItem] = useState('');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const savingRef = useRef(false);
  const [message, setMessage] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [itemQuery, setItemQuery] = useState('');
  const busy = saveStatus === 'saving';

  useEffect(() => {
    const normalized = { ...DEFAULT_SPECS_DB, ...normalizeSpecsDatabase(specsDb) };
    setDb(normalized);
  }, [specsDb]);

  const persistSpecs = async (nextDb: SpecsDatabase) => {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaveStatus('saving');
    setMessage('');
    try {
      const success = await saveSpecsDb(nextDb);
      if (!success) throw new Error('تعذر تأكيد الحفظ. بقي الإدخال كما هو؛ حدّث البيانات إذا عدّلها مستخدم آخر ثم أعد المحاولة.');
      setDb(nextDb);
      setSaveStatus('saved');
      setMessage('تم حفظ الخيارات في السحابة.');
      return true;
    } catch (error) {
      setSaveStatus('error');
      setMessage(error instanceof Error ? error.message : 'تعذر الحفظ. أعد المحاولة.');
      return false;
    } finally {
      savingRef.current = false;
    }
  };

  const checkValue = (value: string, excludeIndex?: number) => {
    if (!value) { setMessage('أدخل نص الخيار.'); return false; }
    if (db[selectedCategory].some((item, index) => index !== excludeIndex && item.trim().normalize('NFKC').toLocaleLowerCase() === value.normalize('NFKC').toLocaleLowerCase())) {
      setMessage('هذا الخيار موجود بالفعل في التصنيف.');
      return false;
    }
    return true;
  };

  const addItem = async () => {
    if (savingRef.current) return;
    const value = newItem.trim();
    if (!checkValue(value)) return;
    if (await persistSpecs({ ...db, [selectedCategory]: [...db[selectedCategory], value] })) setNewItem('');
  };

  const renameItem = async () => {
    if (editingIndex === null || savingRef.current) return;
    const value = editingValue.trim();
    if (!checkValue(value, editingIndex)) return;
    const next = db[selectedCategory].map((item, index) => index === editingIndex ? value : item);
    if (await persistSpecs({ ...db, [selectedCategory]: next })) setEditingIndex(null);
  };

  const deleteItem = async (index: number) => {
    if (savingRef.current || !(await confirmAction({ title: 'حذف الخيار من القائمة', message: 'سيُحذف الخيار من القائمة، وتبقى قيمته في المستندات المحفوظة.', confirmLabel: 'حذف الخيار', danger: true })) || savingRef.current) return;
    await persistSpecs({ ...db, [selectedCategory]: db[selectedCategory].filter((_, itemIndex) => itemIndex !== index) });
  };

  const moveItem = async (index: number, offset: number) => {
    if (savingRef.current) return;
    const next = [...db[selectedCategory]];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    await persistSpecs({ ...db, [selectedCategory]: next });
  };

  const resetToDefaults = async () => {
    if (savingRef.current) return;
    if ((await confirmAction({ title: 'استعادة الخيارات الافتراضية', message: 'ستُستعاد الخيارات الافتراضية لجميع التصنيفات، وسيستبدل ذلك القوائم الحالية.', confirmLabel: 'استعادة الافتراضية', danger: true })) && !savingRef.current) await persistSpecs(DEFAULT_SPECS_DB);
  };

  return (
    <div dir="rtl" style={voucherFontStyle} className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-brand-surface text-[13px] text-brand-ink">
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
          <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><Database size={17} className="text-brand-teal" /> قاعدة بيانات المواصفات</h1>
          <div className="ms-auto flex flex-wrap gap-1.5">
            <button title="استعادة الإعدادات الافتراضية" disabled={busy} onClick={resetToDefaults} className={voucherBtnClass}>
              <RefreshCw size={14} /> استعادة الافتراضي
            </button>
            <button
              title="حفظ التغييرات"
              onClick={() => void persistSpecs(db)}
              disabled={saveStatus === 'saving'}
              className={saveStatus === 'error' ? 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-red-700 bg-red-700 px-3 py-1.5 text-[13px] font-extrabold text-white disabled:opacity-45 sm:min-h-8' : voucherBtnPrimaryClass}
            >
              {saveStatus === 'saved' ? <CheckCircle2 size={15} /> : <Save size={15} />}
              {saveStatus === 'saving' ? 'جاري الحفظ...' : saveStatus === 'saved' ? 'تم الحفظ في السحابة' : saveStatus === 'error' ? 'تعذر الحفظ — أعد المحاولة' : 'حفظ التغييرات'}
            </button>
          </div>
      </header>
      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
        <VoucherStats items={[
          { label: 'التصنيفات', value: String(Object.keys(LABELS).length), tone: 'navy' },
          { label: 'إجمالي الخيارات', value: String((Object.keys(LABELS) as Array<keyof TechnicalSpecs>).reduce((sum, key) => sum + (db[key]?.length || 0), 0)), tone: 'teal' },
          { label: `خيارات ${LABELS[selectedCategory]}`, value: String(db[selectedCategory]?.length || 0) },
          { label: 'حالة الحفظ', value: saveStatus === 'saving' ? 'جارٍ الحفظ' : saveStatus === 'saved' ? 'محفوظ' : saveStatus === 'error' ? 'خطأ' : 'جاهز' },
        ]} />
        <nav aria-label="تصنيفات المواصفات" className="flex gap-1.5 overflow-x-auto pb-1 lg:hidden">
          {(Object.keys(LABELS) as Array<keyof TechnicalSpecs>).map(key => (
            <button key={key} type="button" disabled={busy} aria-pressed={selectedCategory === key}
              onClick={() => { setSelectedCategory(key); setEditingIndex(null); setMessage(''); setItemQuery(''); }}
              className={`min-h-10 shrink-0 rounded border px-3 py-1.5 text-[13px] font-extrabold ${selectedCategory === key ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600'}`}>
              {LABELS[key]} ({db[key]?.length || 0})
            </button>
          ))}
        </nav>
        {specsError && <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800"><p>{specsError}</p><button type="button" disabled={busy} onClick={() => void reloadSpecsDb()} className={`${voucherBtnClass} mt-2`}>تحديث البيانات من السحابة</button></div>}
        {message && <p role={saveStatus === 'error' ? 'alert' : 'status'} className={`rounded border px-3 py-2 font-bold ${saveStatus === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{message}</p>}
        <div className="flex min-h-0 flex-col gap-3 lg:flex-row">

          {/* Categories Sidebar */}
          <div className="hidden w-64 shrink-0 overflow-hidden rounded-md border border-slate-300 bg-white lg:block">
            <div className="border-b border-slate-300 bg-slate-100 px-3 py-2">
              <h3 className="text-xs font-black text-slate-600">التصنيفات</h3>
            </div>
            <div>
              {(Object.keys(LABELS) as Array<keyof TechnicalSpecs>).map(key => (
                <button
                  title={`تحديد تصنيف ${LABELS[key]}`}
                  key={key}
                  disabled={busy} onClick={() => { setSelectedCategory(key); setEditingIndex(null); setMessage(''); setItemQuery(''); }}
                  className={`flex min-h-10 w-full items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 text-start text-[13px] transition ${selectedCategory === key ? 'border-r-4 border-r-[#087474] bg-brand-teal-soft font-black text-brand-navy' : 'font-bold text-slate-600 hover:bg-slate-50'}`}
                >
                  {LABELS[key]}
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-black text-slate-700">
                    {db[key]?.length || 0}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Items Editor */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-slate-100 px-3 py-2">
              <h3 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">{LABELS[selectedCategory]}</h3>
              <span className="text-xs font-extrabold text-slate-500">إضافة الخيارات وتعديلها وترتيبها — يُحفظ كل تعديل فورًا</span>
            </div>

            <div className="space-y-2 border-b border-slate-300 bg-white p-3">
              {selectedCategory === 'capacity' && <p className="text-xs font-bold text-slate-500">ابدأ الحمولة بوزن الكيلوغرام، مثل 630 كجم، حتى تظهر في نموذج المقايسة.</p>}
              <div className="relative">
                <Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input type="search" aria-label={`بحث في خيارات ${LABELS[selectedCategory]}`} value={itemQuery} onChange={e => setItemQuery(e.target.value)}
                  placeholder={`بحث في خيارات ${LABELS[selectedCategory]}…`} className={`${voucherInputClass} pe-8`} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <input
                  title={`إضافة خيار جديد لـ ${LABELS[selectedCategory]}`}
                  type="text"
                  value={newItem}
                  onChange={(e) => setNewItem(e.target.value)}
                  disabled={busy} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addItem(); } }}
                  placeholder={`إضافة خيار جديد لـ ${LABELS[selectedCategory]}...`}
                  className={`${voucherInputClass} min-w-0 flex-1`}
                />
                <button
                  title="إضافة الخيار"
                  onClick={addItem}
                  disabled={busy || !newItem.trim()}
                  className={voucherBtnPrimaryClass}
                >
                  <Plus size={15} /> إضافة وحفظ
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto bg-brand-surface p-3">
              <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                {(db[selectedCategory]?.length === 0 || (itemQuery.trim() && !db[selectedCategory]?.some(item => item.toLocaleLowerCase().includes(itemQuery.trim().toLocaleLowerCase())))) && (
                  <div className="px-3 py-10 text-center font-black text-slate-500">{db[selectedCategory]?.length === 0 ? 'لا توجد خيارات مضافة.' : 'لا توجد خيارات مطابقة للبحث.'}</div>
                )}
                {db[selectedCategory]?.map((item, index) => ({ item, index })).filter(({ item }) => !itemQuery.trim() || item.toLocaleLowerCase().includes(itemQuery.trim().toLocaleLowerCase())).map(({ item, index }) => (
                  <div key={index} className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 last:border-b-0 hover:bg-slate-50">
                    {editingIndex === index ? <>
                      <input aria-label="تعديل الخيار" value={editingValue} onChange={event => setEditingValue(event.target.value)} disabled={busy} onKeyDown={event => { if (event.key === 'Enter') void renameItem(); }} className={`${voucherInputClass} min-w-0 flex-1`} autoFocus />
                      <button type="button" title="حفظ التعديل" disabled={busy} onClick={() => void renameItem()} className={voucherBtnPrimaryClass}><Save size={15} /></button>
                      <button type="button" title="إلغاء التعديل" disabled={busy} onClick={() => setEditingIndex(null)} className={voucherBtnClass}><X size={15} /></button>
                    </> : <>
                      <span className="min-w-0 flex-1 break-words font-bold text-slate-800"><span className="me-2 text-[11px] font-black text-slate-400">{index + 1}</span>{item}</span>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" title="نقل لأعلى" disabled={busy || index === 0} onClick={() => void moveItem(index, -1)} className="grid h-9 w-9 place-items-center rounded border border-slate-300 bg-white text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"><ArrowUp size={15} /></button>
                        <button type="button" title="نقل لأسفل" disabled={busy || index === db[selectedCategory].length - 1} onClick={() => void moveItem(index, 1)} className="grid h-9 w-9 place-items-center rounded border border-slate-300 bg-white text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"><ArrowDown size={15} /></button>
                        <button type="button" title="تعديل الخيار" disabled={busy} onClick={() => { setEditingIndex(index); setEditingValue(item); }} className="grid h-9 w-9 place-items-center rounded border border-slate-300 bg-white text-brand-teal transition hover:bg-brand-teal-soft disabled:cursor-not-allowed disabled:opacity-40"><Pencil size={15} /></button>
                        <button type="button" title="حذف الخيار" disabled={busy} onClick={() => void deleteItem(index)} className="grid h-9 w-9 place-items-center rounded border border-red-200 bg-white text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"><Trash2 size={15} /></button>
                      </div>
                    </>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

      </div>
      <nav aria-label="تنقل المواصفات" className="fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
        <span className="flex-1 bg-brand-teal/40 px-1 py-3 text-center text-xs font-extrabold text-white">{LABELS[selectedCategory]}</span>
        <button type="button" disabled={busy} onClick={() => void persistSpecs(db)} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale disabled:opacity-50">{saveStatus === 'saving' ? 'جارٍ الحفظ…' : 'حفظ التغييرات'}</button>
      </nav>
    </div>
  );
};
