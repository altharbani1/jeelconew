
import React, { useState, useEffect, useRef } from 'react';
import { Database, Plus, Trash2, Save, RefreshCw, CheckCircle2, Pencil, ArrowUp, ArrowDown, X } from 'lucide-react';
import { TechnicalSpecs, SpecsDatabase } from '../types';
import { DEFAULT_SPECS_DB, normalizeSpecsDatabase } from '../lib/specsDatabase';
import { useData } from '../contexts/DataContext.tsx';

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
  const { specsDb, saveSpecsDb, specsError, reloadSpecsDb } = useData();

  const [db, setDb] = useState<SpecsDatabase>(DEFAULT_SPECS_DB);
  const [selectedCategory, setSelectedCategory] = useState<keyof TechnicalSpecs>('elevatorType');
  const [newItem, setNewItem] = useState('');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const savingRef = useRef(false);
  const [message, setMessage] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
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
    if (savingRef.current || !window.confirm('حذف الخيار من القائمة؟ تبقى قيمته في المستندات المحفوظة.')) return;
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
    if (window.confirm('استعادة الخيارات الافتراضية لجميع التصنيفات؟ سيستبدل ذلك القوائم الحالية.')) await persistSpecs(DEFAULT_SPECS_DB);
  };

  return (
    <div className="flex-1 bg-gray-100 h-full min-w-0 overflow-y-auto animate-fade-in p-3 sm:p-6 lg:p-8">
      <div className="max-w-6xl mx-auto min-h-full flex flex-col">

        <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-jilco-900 flex items-center gap-2">
              <Database className="text-gold-500" /> قاعدة بيانات المواصفات
            </h1>
            <p className="text-gray-500 text-sm mt-1">إدارة القوائم المنسدلة للمواصفات الفنية</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button title="استعادة الإعدادات الافتراضية" disabled={busy} onClick={resetToDefaults} className="px-4 py-2 rounded text-gray-600 bg-white border border-gray-300 hover:bg-gray-50 text-xs font-bold flex items-center gap-2">
              <RefreshCw size={14} /> استعادة الافتراضي
            </button>
            <button
              title="حفظ التغييرات"
              onClick={() => void persistSpecs(db)}
              disabled={saveStatus === 'saving'}
              className={`px-6 py-2 rounded-lg font-bold flex items-center gap-2 shadow-md transition-all text-white disabled:opacity-60 ${saveStatus === 'saved' ? 'bg-green-600' : saveStatus === 'error' ? 'bg-red-600' : 'bg-jilco-900 hover:bg-jilco-800'}`}
            >
              {saveStatus === 'saved' ? <CheckCircle2 size={18} /> : <Save size={18} />}
              {saveStatus === 'saving' ? 'جاري الحفظ...' : saveStatus === 'saved' ? 'تم الحفظ في السحابة' : saveStatus === 'error' ? 'تعذر الحفظ — أعد المحاولة' : 'حفظ التغييرات'}
            </button>
          </div>
        </div>

        {specsError && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><p>{specsError}</p><button type="button" disabled={busy} onClick={() => void reloadSpecsDb()} className="mt-2 rounded border px-3 py-2 font-bold disabled:opacity-50">تحديث البيانات من السحابة</button></div>}
        {message && <p role={saveStatus === 'error' ? 'alert' : 'status'} className="mb-4 rounded-lg border bg-white p-3 text-sm">{message}</p>}
        <div className="flex-1 flex flex-col gap-4 lg:flex-row lg:gap-6">

          {/* Categories Sidebar */}
          <div className="w-full shrink-0 lg:w-64 bg-white rounded-xl border border-gray-200 shadow-sm overflow-y-auto">
            <div className="p-4 border-b border-gray-100 bg-gray-50">
              <h3 className="font-bold text-gray-700 text-sm">التصنيفات</h3>
            </div>
            <div>
              {(Object.keys(LABELS) as Array<keyof TechnicalSpecs>).map(key => (
                <button
                  title={`تحديد تصنيف ${LABELS[key]}`}
                  key={key}
                  disabled={busy} onClick={() => { setSelectedCategory(key); setEditingIndex(null); setMessage(''); }}
                  className={`w-full text-right px-4 py-3 text-sm font-medium border-b border-gray-50 transition-colors flex justify-between items-center ${selectedCategory === key ? 'bg-jilco-50 text-jilco-800 border-r-4 border-r-jilco-600' : 'text-gray-600 hover:bg-gray-50'}`}
                >
                  {LABELS[key]}
                  <span className="text-xs bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded-full">
                    {db[key]?.length || 0}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Items Editor */}
          <div className="min-w-0 flex-1 bg-white rounded-xl border border-gray-200 shadow-sm flex flex-col overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-gray-100 bg-gray-50 flex flex-wrap gap-2 justify-between items-center">
              <h3 className="font-bold text-lg text-jilco-900">{LABELS[selectedCategory]}</h3>
              <span className="text-xs text-gray-500">إضافة الخيارات وتعديلها وترتيبها</span>
            </div>

            <div className="p-6 border-b border-gray-100 bg-white">
              {selectedCategory === 'capacity' && <p className="mb-3 text-xs text-gray-600">ابدأ الحمولة بوزن الكيلوغرام، مثل 630 كجم، حتى تظهر في نموذج المقايسة.</p>}
              <div className="flex gap-2">
                <input
                  title={`إضافة خيار جديد لـ ${LABELS[selectedCategory]}`}
                  type="text"
                  value={newItem}
                  onChange={(e) => setNewItem(e.target.value)}
                  disabled={busy} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addItem(); } }}
                  placeholder={`إضافة خيار جديد لـ ${LABELS[selectedCategory]}...`}
                  className="min-w-0 flex-1 p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-jilco-500 outline-none"
                />
                <button
                  title="إضافة الخيار"
                  onClick={addItem}
                  disabled={busy || !newItem.trim()}
                  className="bg-green-600 text-white px-6 rounded-lg font-bold hover:bg-green-700 disabled:opacity-50 flex items-center gap-2"
                >
                  <Plus size={18} /> إضافة
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 bg-gray-50/30">
              <div className="space-y-2">
                {db[selectedCategory]?.length === 0 && (
                  <div className="text-center py-10 text-gray-400">لا توجد خيارات مضافة.</div>
                )}
                {db[selectedCategory]?.map((item, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white p-3">
                    {editingIndex === index ? <>
                      <input aria-label="تعديل الخيار" value={editingValue} onChange={event => setEditingValue(event.target.value)} disabled={busy} onKeyDown={event => { if (event.key === 'Enter') void renameItem(); }} className="min-w-0 flex-1 rounded border p-2" autoFocus />
                      <button type="button" title="حفظ التعديل" disabled={busy} onClick={() => void renameItem()} className="rounded border p-2 text-green-700"><Save size={18} /></button>
                      <button type="button" title="إلغاء التعديل" disabled={busy} onClick={() => setEditingIndex(null)} className="rounded border p-2"><X size={18} /></button>
                    </> : <>
                      <span className="min-w-0 flex-1 break-words font-medium text-gray-800">{item}</span>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" title="نقل لأعلى" disabled={busy || index === 0} onClick={() => void moveItem(index, -1)} className="rounded p-2 disabled:opacity-30"><ArrowUp size={18} /></button>
                        <button type="button" title="نقل لأسفل" disabled={busy || index === db[selectedCategory].length - 1} onClick={() => void moveItem(index, 1)} className="rounded p-2 disabled:opacity-30"><ArrowDown size={18} /></button>
                        <button type="button" title="تعديل الخيار" disabled={busy} onClick={() => { setEditingIndex(index); setEditingValue(item); }} className="rounded p-2 text-blue-700 disabled:opacity-30"><Pencil size={18} /></button>
                        <button type="button" title="حذف الخيار" disabled={busy} onClick={() => void deleteItem(index)} className="rounded p-2 text-red-600 disabled:opacity-30"><Trash2 size={18} /></button>
                      </div>
                    </>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
