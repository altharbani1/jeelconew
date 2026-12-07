import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, FolderOpen, Plus, Printer, Save, Search, Trash2, Truck, X } from 'lucide-react';
import { useInventory } from '../contexts/InventoryContext';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { analyzeTargetPrice, calculateCostEstimate, compareSupplierOffers, pricingScenarios } from '../lib/costCalculator';
import type { CostLine, SupplierOffer, SupplierComparisonResult } from '../lib/costCalculator';
import { deleteCostEstimate, listCostEstimates, saveCostEstimate } from '../services/costEstimates';
import type { CostEstimateRecord } from '../services/costEstimates';

type Line = CostLine & { unit?: string; productId?: string };
type Comparison = { id: string; name: string; quantity: number; unit: string; chosenId: string; offers: SupplierOffer[] };
type Draft = { customer: string; project: string; capacity: string; stops: number; elevatorCount: number; marginPercent: number; contingencyPercent: number; taxPercent: number; lines: Line[]; comparisons: Comparison[] };
type Tab = 'estimate' | 'suppliers' | 'saved';
const fresh = (): Draft => ({ customer: '', project: '', capacity: '450 كجم', stops: 3, elevatorCount: 1, marginPercent: 25, contingencyPercent: 5, taxPercent: 15, lines: [], comparisons: [] });
const money = (n: number) => n.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (value: string) => value.trim() === '' ? 0 : Number(value);
const makeId = () => crypto.randomUUID();
const inputClass = 'mt-1 w-full rounded-xl border border-slate-300 bg-white p-2.5 text-sm outline-none focus:border-jilco-600';
const labelClass = 'block min-w-0 text-xs font-bold text-slate-700';
const primary = 'inline-flex items-center justify-center gap-2 rounded-xl bg-jilco-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50';
const categoryName: Record<CostLine['category'], string> = { material: 'مواد', labor: 'عمالة', overhead: 'مصاريف غير مباشرة', other: 'أخرى' };

export const CostCalculatorModule: React.FC = () => {
    const { user } = useSupabaseAuth();
    const { supplierProducts } = useInventory();
    const [tab, setTab] = useState<Tab>('estimate');
    const [draft, setDraft] = useState<Draft>(fresh);
    const [title, setTitle] = useState('تقدير جديد');
    const [record, setRecord] = useState<CostEstimateRecord | null>(null);
    const [records, setRecords] = useState<CostEstimateRecord[]>([]);
    const [catalog, setCatalog] = useState(false);
    const [search, setSearch] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [loading, setLoading] = useState(false);
    const [negotiatedPrice, setNegotiatedPrice] = useState('');
    const lock = useRef(false);
    const baseline = useRef(JSON.stringify({ title: 'تقدير جديد', draft: fresh() }));
    const dirty = JSON.stringify({ title, draft }) !== baseline.current;

    useEffect(() => {
        setDraft(fresh()); setTitle('تقدير جديد'); setRecord(null); setRecords([]);
        baseline.current = JSON.stringify({ title: 'تقدير جديد', draft: fresh() });
        if (!user?.id) return;
        let active = true;
        setLoading(true);
        listCostEstimates().then(items => { if (active) setRecords(items); })
            .catch(() => { if (active) setNotice('تعذر تحميل التقديرات المحفوظة.'); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [user?.id]);

    const field = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(previous => ({ ...previous, [key]: value }));
    const line = (lineId: string, patch: Partial<Line>) => field('lines', draft.lines.map(item => item.id === lineId ? { ...item, ...patch } : item));
    const comparison = (itemId: string, patch: Partial<Comparison>) => field('comparisons', draft.comparisons.map(item => item.id === itemId ? { ...item, ...patch } : item));
    const offer = (itemId: string, offerId: string, patch: Partial<SupplierOffer>) => field('comparisons', draft.comparisons.map(item => item.id === itemId ? { ...item, offers: item.offers.map(entry => entry.id === offerId ? { ...entry, ...patch } : entry) } : item));
    const addLine = (category: CostLine['category'] = 'material') => field('lines', [...draft.lines, { id: makeId(), name: '', category, quantity: 1, unitCost: 0, scope: 'per_elevator', unit: 'حبة' }]);
    const addProduct = (product: typeof supplierProducts[number]) => {
        field('lines', [...draft.lines, { id: makeId(), name: product.name, category: 'material', quantity: 1, unitCost: Number(product.purchasePrice) || 0, scope: 'per_elevator', unit: product.unit || 'حبة', productId: product.id }]);
        setCatalog(false); setSearch('');
    };
    const addComparison = () => field('comparisons', [...draft.comparisons, { id: makeId(), name: '', quantity: 1, unit: 'حبة', chosenId: '', offers: [] }]);
    const addOffer = (item: Comparison) => comparison(item.id, { offers: [...item.offers, { id: makeId(), supplierName: '', unit: item.unit, unitPrice: 0, leadDays: 0, shippingCost: 0, discountPercent: 0, taxPercent: 0 }] });
    const estimate = useMemo(() => { try { return calculateCostEstimate(draft); } catch { return null; } }, [draft]);
    const scenarios = useMemo(() => {
        if (!estimate) return [];
        const margins = [draft.marginPercent - 10, draft.marginPercent - 5, draft.marginPercent,
            draft.marginPercent + 5, draft.marginPercent + 10].filter(value => value >= 0 && value < 100);
        try { return pricingScenarios(draft, margins); } catch { return []; }
    }, [draft, estimate]);
    const negotiated = useMemo(() => {
        if (!estimate || negotiatedPrice.trim() === '') return null;
        try { return analyzeTargetPrice(estimate, Number(negotiatedPrice), draft.taxPercent); } catch { return null; }
    }, [estimate, negotiatedPrice, draft.taxPercent]);
    const error = useMemo(() => {
        if (!title.trim()) return 'اسم التقدير مطلوب.';
        if (!Number.isInteger(draft.elevatorCount) || draft.elevatorCount < 1) return 'عدد المصاعد يجب أن يكون عدداً صحيحاً موجباً.';
        if (!Number.isInteger(draft.stops) || draft.stops < 1 || draft.stops > 30) return 'عدد الوقفات يجب أن يكون من 1 إلى 30.';
        if (draft.marginPercent < 0 || draft.marginPercent >= 100 || !Number.isFinite(draft.marginPercent)) return 'هامش الربح يجب أن يكون من 0 إلى أقل من 100%.';
        if ([draft.taxPercent, draft.contingencyPercent].some(n => !Number.isFinite(n) || n < 0 || n > 100)) return 'راجع نسب الضريبة والاحتياطي.';
        if (draft.lines.some(item => !item.name.trim() || !Number.isFinite(item.quantity) || item.quantity <= 0 || !Number.isFinite(item.unitCost) || item.unitCost < 0)) return 'أكمل وصف البنود والكميات والتكاليف بقيم صحيحة.';
        if (draft.comparisons.some(item => !item.name.trim() || !item.unit.trim() || !Number.isFinite(item.quantity) || item.quantity <= 0 || item.offers.some(o => !o.supplierName.trim() || o.unit !== item.unit || !Number.isFinite(o.unitPrice) || o.unitPrice < 0 || !Number.isFinite(o.leadDays) || o.leadDays < 0))) return 'راجع أصناف المقارنة وعروض الموردين.';
        try { draft.comparisons.forEach(item => { if (item.offers.length) compareSupplierOffers(item.offers, item.quantity); }); } catch { return 'راجع الحد الأدنى والخصم والضريبة والشحن في عروض الموردين.'; }
        return '';
    }, [draft, title]);
    const save = async () => {
        if (lock.current) return;
        if (error) { setNotice(error); return; }
        lock.current = true; setBusy(true); setNotice('');
        try {
            const result = await saveCostEstimate({ id: record?.id, title: title.trim(), status: 'draft', data: draft as unknown as Record<string, unknown>, expectedUpdatedAt: record?.updatedAt || null });
            setRecord(result); setRecords(previous => [result, ...previous.filter(item => item.id !== result.id)]);
            baseline.current = JSON.stringify({ title: title.trim(), draft });
            setTitle(title.trim());
            setNotice('تم حفظ التقدير ومقارنات الموردين بنجاح.');
        } catch (e) { setNotice(e instanceof Error ? e.message : 'تعذر حفظ التقدير.'); }
        finally { lock.current = false; setBusy(false); }
    };
    const open = (item: CostEstimateRecord) => {
        if (dirty && !window.confirm('توجد تعديلات غير محفوظة. هل تريد فتح تقدير آخر وفقدها؟')) return;
        const data = item.data as Partial<Draft>;
        const loaded = { ...fresh(), ...data, lines: Array.isArray(data.lines) ? data.lines : [], comparisons: Array.isArray(data.comparisons) ? data.comparisons : [] };
        setDraft(loaded);
        setTitle(item.title); setRecord(item); setNotice(''); setTab('estimate'); setNegotiatedPrice('');
        baseline.current = JSON.stringify({ title: item.title, draft: loaded });
    };
    const start = (force = false) => {
        if (!force && dirty && !window.confirm('توجد تعديلات غير محفوظة. هل تريد بدء تقدير جديد وفقدها؟')) return;
        setDraft(fresh()); setTitle('تقدير جديد'); setRecord(null); setNotice(''); setTab('estimate'); setNegotiatedPrice('');
        baseline.current = JSON.stringify({ title: 'تقدير جديد', draft: fresh() });
    };
    const remove = async (item: CostEstimateRecord) => {
        if (lock.current || !window.confirm('حذف التقدير «' + item.title + '» نهائياً؟')) return;
        lock.current = true; setBusy(true); setNotice('');
        try { await deleteCostEstimate(item.id, item.updatedAt); setRecords(previous => previous.filter(row => row.id !== item.id)); if (record?.id === item.id) start(true); setNotice('حُذف التقدير.'); }
        catch (e) { setNotice(e instanceof Error ? e.message : 'تعذر حذف التقدير.'); }
        finally { lock.current = false; setBusy(false); }
    };
    const supplierResult = (item: Comparison): SupplierComparisonResult | null => { try { return item.offers.length ? compareSupplierOffers(item.offers, item.quantity) : null; } catch { return null; } };
    const useChosenOffer = (item: Comparison, result: SupplierComparisonResult | null) => {
        const chosen = result?.offers.find(entry => entry.id === item.chosenId && !entry.expired);
        if (!chosen) return;
        const procurementCost = chosen.subtotal - chosen.discountAmount + (chosen.shippingCost || 0);
        field('lines', [...draft.lines, { id: makeId(), name: item.name + ' — ' + chosen.supplierName,
            category: 'material', quantity: 1, unitCost: procurementCost, scope: 'project', unit: item.unit }]);
        setTab('estimate');
        setNotice('أضيفت تكلفة التوريد قبل ضريبة المورد إلى التقدير. راجع البند قبل الحفظ.');
    };

    return <><div dir="rtl" className="flex-1 min-h-0 overflow-auto bg-slate-50 p-4 print:hidden md:p-8">
        <div className="mx-auto max-w-7xl space-y-5 pb-12">
            <header className="flex flex-wrap items-end justify-between gap-4 rounded-3xl bg-jilco-900 p-6 text-white md:p-8">
                <div><h1 className="flex items-center gap-3 text-2xl font-black md:text-3xl"><Calculator className="text-gold-400" /> حاسبة التكاليف والأسعار</h1><p className="mt-2 text-sm text-slate-200">تقدير مستقل للتكلفة والربح ومقارنة عروض الموردين.</p></div>
                <button type="button" onClick={() => start()} className="inline-flex items-center gap-2 rounded-xl bg-gold-500 px-5 py-3 font-black text-jilco-900"><Plus size={18}/> تقدير جديد</button>
            </header>
            <nav aria-label="أقسام الحاسبة" className="flex gap-2 overflow-x-auto rounded-2xl bg-white p-2 shadow-sm">
                {([['estimate','التقدير',Calculator],['suppliers','مقارنة الموردين',Truck],['saved','المحفوظة',FolderOpen]] as const).map(([key,name,Icon]) => <button key={key} type="button" onClick={() => setTab(key)} className={'inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-3 text-sm font-bold ' + (tab === key ? 'bg-jilco-900 text-white' : 'text-slate-600 hover:bg-slate-100')}><Icon size={17}/>{name}</button>)}
            </nav>
            {notice && <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm font-bold text-blue-900">{notice}</p>}
            {tab !== 'saved' && <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-3">
                <label className={labelClass}>اسم التقدير<input value={title} onChange={e => setTitle(e.target.value)} className={inputClass}/></label>
                <label className={labelClass}>العميل (اختياري)<input value={draft.customer} onChange={e => field('customer',e.target.value)} className={inputClass}/></label>
                <label className={labelClass}>المشروع (اختياري)<input value={draft.project} onChange={e => field('project',e.target.value)} className={inputClass}/></label>
            </section>}
            {tab === 'estimate' && <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_330px]">
                <div className="min-w-0 space-y-5">
                    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 text-lg font-black">نطاق التقدير</h2><div className="grid gap-4 sm:grid-cols-3">
                        <label className={labelClass}>عدد المصاعد<input type="number" min="1" step="1" value={draft.elevatorCount} onChange={e => field('elevatorCount',num(e.target.value))} className={inputClass}/></label>
                        <label className={labelClass}>عدد الوقفات<input type="number" min="1" max="30" step="1" value={draft.stops} onChange={e => field('stops',num(e.target.value))} className={inputClass}/></label>
                        <label className={labelClass}>الحمولة<input value={draft.capacity} onChange={e => field('capacity',e.target.value)} className={inputClass}/></label>
                    </div></section>
                    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-black">بنود التكلفة</h2><p className="text-xs text-slate-500">«لكل مصعد» تضرب الكمية بعدد المصاعد. «للمشروع» تحسب مرة واحدة.</p></div><div className="flex gap-2"><button type="button" onClick={() => setCatalog(true)} className="rounded-xl bg-blue-50 px-3 py-2 text-sm font-bold text-blue-800">من المخزن</button><button type="button" onClick={() => addLine()} className={primary}><Plus size={16}/> بند جديد</button></div></div>
                        {!draft.lines.length && <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">أضف مواد أو عمالة أو تكاليف أخرى لبدء الحساب.</p>}
                        <div className="space-y-3">{draft.lines.map(item => <div key={item.id} className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-[minmax(130px,2fr)_100px_100px_85px_95px_32px]">
                            <label className={labelClass}>البند<input value={item.name} onChange={e => line(item.id,{name:e.target.value})} className={inputClass}/></label>
                            <label className={labelClass}>النوع<select value={item.category} onChange={e => line(item.id,{category:e.target.value as CostLine['category']})} className={inputClass}><option value="material">مواد</option><option value="labor">عمالة</option><option value="overhead">غير مباشرة</option><option value="other">أخرى</option></select></label>
                            <label className={labelClass}>النطاق<select value={item.scope} onChange={e => line(item.id,{scope:e.target.value as CostLine['scope']})} className={inputClass}><option value="per_elevator">لكل مصعد</option><option value="project">للمشروع</option></select></label>
                            <label className={labelClass}>الكمية<input type="number" min="0.001" step="any" value={item.quantity} onChange={e => line(item.id,{quantity:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>تكلفة الوحدة<input type="number" min="0" step="any" value={item.unitCost} onChange={e => line(item.id,{unitCost:num(e.target.value)})} className={inputClass}/></label>
                            <button type="button" aria-label={'حذف ' + item.name} onClick={() => field('lines',draft.lines.filter(row => row.id !== item.id))} className="self-end p-2 text-rose-600"><Trash2 size={18}/></button>
                            <p className="text-xs font-bold text-slate-600 sm:col-span-2 lg:col-span-6">الكمية المحسوبة: {estimate?.lines.find(row => row.id === item.id)?.effectiveQuantity ?? '—'} · إجمالي البند: {money(estimate?.lines.find(row => row.id === item.id)?.totalCost ?? 0)} ر.س</p>
                        </div>)}</div>
                    </section>
                </div>
                <aside className="space-y-5 xl:sticky xl:top-5">
                    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 text-lg font-black">افتراضات التسعير</h2><div className="space-y-3">
                        {([['contingencyPercent','احتياطي المخاطر %'],['marginPercent','هامش الربح من سعر البيع %'],['taxPercent','ضريبة القيمة المضافة %']] as const).map(([key,name]) => <label key={key} className={labelClass}>{name}<input type="number" min="0" max="100" step="any" value={draft[key]} onChange={e => field(key,num(e.target.value))} className={inputClass}/></label>)}
                        <p className="text-xs leading-5 text-slate-500">هامش الربح محسوب من سعر البيع قبل الضريبة، وليس نسبة إضافة على التكلفة.</p>
                    </div></section>
                    <section className="rounded-2xl bg-jilco-900 p-6 text-white"><h2 className="mb-3 text-lg font-black">ملخص التقدير</h2>{estimate ? <div className="space-y-2 text-sm">
                        {([['المواد',estimate.materialCost],['العمالة',estimate.laborCost],['غير المباشرة',estimate.overheadCost],['أخرى',estimate.otherCost],['الاحتياطي',estimate.contingencyAmount],['إجمالي التكلفة',estimate.totalCost],['الربح',estimate.marginAmount],['قبل الضريبة',estimate.priceBeforeTax],['الضريبة',estimate.taxAmount]] as const).map(([name,value]) => <div key={name} className="flex justify-between gap-2 border-b border-white/10 py-1"><span>{name}</span><b>{money(value)}</b></div>)}
                        <div className="pt-4 text-center"><p className="text-xs text-slate-300">المقترح شامل الضريبة</p><p className="text-3xl font-black text-gold-400">{money(estimate.grandTotal)} ر.س</p></div>
                    </div> : <p className="text-sm text-rose-200">راجع البيانات لحساب الإجمالي.</p>}</section>
                </aside>
            </div>}
            {tab === 'estimate' && estimate && draft.lines.length > 0 && <section className="grid gap-5 lg:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h2 className="text-lg font-black">سيناريوهات هامش الربح</h2>
                    <p className="mb-4 text-xs text-slate-500">التكلفة ثابتة؛ يتغير سعر البيع فقط. الأسعار قبل الضريبة وبعدها.</p>
                    <div className="overflow-x-auto"><table className="w-full min-w-[440px] text-right text-sm">
                        <thead><tr className="border-b border-slate-200 text-slate-500"><th className="p-2">الهامش</th><th className="p-2">الربح</th><th className="p-2">قبل الضريبة</th><th className="p-2">شامل الضريبة</th></tr></thead>
                        <tbody>{scenarios.map(row => <tr key={row.marginPercent} className={row.marginPercent === draft.marginPercent ? 'bg-amber-50 font-black' : 'border-b border-slate-100'}><td className="p-2">{row.marginPercent}%</td><td className="p-2">{money(row.profitAmount)}</td><td className="p-2">{money(row.priceBeforeTax)}</td><td className="p-2">{money(row.grandTotal)}</td></tr>)}</tbody>
                    </table></div>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h2 className="text-lg font-black">اختبار سعر تفاوضي</h2>
                    <p className="mb-4 text-xs text-slate-500">أدخل السعر المقترح للعميل قبل الضريبة لمعرفة الربح والهامش الفعلي. لا يغيّر هذا التقدير المحفوظ.</p>
                    <label className={labelClass}>سعر البيع قبل الضريبة<input type="number" min="0" step="any" value={negotiatedPrice} onChange={event => setNegotiatedPrice(event.target.value)} className={inputClass} placeholder="أدخل السعر" /></label>
                    {negotiated && <div className={'mt-4 grid gap-2 rounded-xl p-4 text-sm sm:grid-cols-2 ' + (negotiated.belowCost ? 'bg-rose-50 text-rose-900' : 'bg-emerald-50 text-emerald-900')}>
                        <p>الربح: <b>{money(negotiated.profitAmount)} ر.س</b></p><p>الهامش الفعلي: <b>{negotiated.marginPercent}%</b></p><p>شامل الضريبة: <b>{money(negotiated.grandTotal)} ر.س</b></p>{negotiated.belowCost && <p className="font-black">السعر أقل من إجمالي التكلفة.</p>}
                    </div>}
                    {negotiatedPrice && !negotiated && <p role="alert" className="mt-3 text-sm font-bold text-rose-700">أدخل سعراً صحيحاً غير سالب.</p>}
                </div>
            </section>}
            {tab === 'suppliers' && <section className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5"><div><h2 className="text-lg font-black">مقارنة الموردين</h2><p className="text-sm text-slate-500">ترتيب حسب التكلفة الواصلة مع إظهار مدة التوريد. الاختيار يدوي.</p></div><button type="button" onClick={addComparison} className={primary}><Plus size={16}/> صنف للمقارنة</button></div>
                {!draft.comparisons.length && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">أضف صنفاً ثم عرضين أو أكثر للمقارنة.</p>}
                {draft.comparisons.map(item => { const result = supplierResult(item); return <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="mb-4 flex flex-wrap items-end gap-3"><label className={labelClass + ' min-w-[180px] flex-1'}>الصنف<input value={item.name} onChange={e => comparison(item.id,{name:e.target.value})} className={inputClass}/></label><label className={labelClass + ' w-24'}>الكمية<input type="number" min="0.001" step="any" value={item.quantity} onChange={e => comparison(item.id,{quantity:num(e.target.value)})} className={inputClass}/></label><label className={labelClass + ' w-24'}>الوحدة<input value={item.unit} onChange={e => comparison(item.id,{unit:e.target.value,offers:item.offers.map(o => ({...o,unit:e.target.value}))})} className={inputClass}/></label><button type="button" onClick={() => addOffer(item)} className="rounded-xl bg-blue-50 px-3 py-2 text-sm font-bold text-blue-800">+ عرض مورد</button><button type="button" aria-label="حذف الصنف" onClick={() => field('comparisons',draft.comparisons.filter(row => row.id !== item.id))} className="p-2 text-rose-600"><Trash2 size={18}/></button></div>
                    {item.chosenId && <button type="button" disabled={!result?.offers.some(entry => entry.id === item.chosenId && !entry.expired)} onClick={() => useChosenOffer(item,result)} className="mb-4 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">إضافة تكلفة المورد المختار للتقدير قبل ضريبته</button>}
                    <div className="space-y-3">{item.offers.map(o => { const r = result?.offers.find(row => row.id === o.id); return <div key={o.id} className={'rounded-xl border p-4 ' + (item.chosenId === o.id ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200 bg-slate-50')}>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <label className={labelClass}>المورد<input value={o.supplierName} onChange={e => offer(item.id,o.id,{supplierName:e.target.value})} className={inputClass}/></label>
                            <label className={labelClass}>سعر الوحدة<input type="number" min="0" step="any" value={o.unitPrice} onChange={e => offer(item.id,o.id,{unitPrice:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>الحد الأدنى<input type="number" min="0" step="any" value={o.minimumQuantity || 0} onChange={e => offer(item.id,o.id,{minimumQuantity:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>الشحن<input type="number" min="0" step="any" value={o.shippingCost || 0} onChange={e => offer(item.id,o.id,{shippingCost:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>الخصم %<input type="number" min="0" max="100" step="any" value={o.discountPercent || 0} onChange={e => offer(item.id,o.id,{discountPercent:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>الضريبة %<input type="number" min="0" max="100" step="any" value={o.taxPercent || 0} onChange={e => offer(item.id,o.id,{taxPercent:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>التوريد بالأيام<input type="number" min="0" step="1" value={o.leadDays} onChange={e => offer(item.id,o.id,{leadDays:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>صلاحية العرض<input type="date" value={o.validUntil || ''} onChange={e => offer(item.id,o.id,{validUntil:e.target.value || undefined})} className={inputClass}/></label>
                        </div><div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-bold">{r && <><span className="rounded-lg bg-white px-2 py-1">الواصلة {money(r.landedTotal)} ر.س</span><span className="rounded-lg bg-white px-2 py-1">للوحدة {money(r.effectiveUnitPrice)} ر.س</span>{result?.cheapestId === o.id && <span className="text-blue-800">أقل تكلفة</span>}{result?.fastestId === o.id && <span className="text-amber-800">أسرع توريد</span>}{r.expired && <span className="text-rose-700">منتهي</span>}</>}<button type="button" disabled={!r || r.expired} onClick={() => comparison(item.id,{chosenId:o.id})} className="rounded-lg bg-emerald-100 px-2 py-1 text-emerald-900 disabled:cursor-not-allowed disabled:opacity-50">{item.chosenId === o.id ? 'المورد المختار' : 'اختيار'}</button><button type="button" aria-label="حذف عرض المورد" onClick={() => comparison(item.id,{offers:item.offers.filter(row => row.id !== o.id),chosenId:item.chosenId === o.id ? '' : item.chosenId})} className="p-1 text-rose-600"><Trash2 size={16}/></button></div>
                    </div> })}</div>
                </article>; })}
            </section>}
            {tab === 'saved' && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 text-lg font-black">التقديرات المحفوظة</h2>{loading ? <p role="status">جارٍ التحميل…</p> : records.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{records.map(item => <article key={item.id} className="rounded-xl border border-slate-200 p-4"><h3 className="font-black">{item.title}</h3><p className="mt-1 text-xs text-slate-500">{new Date(item.updatedAt).toLocaleString('ar-SA')}</p><div className="mt-4 flex gap-2"><button type="button" onClick={() => open(item)} className={primary + ' flex-1'}>فتح</button><button type="button" disabled={busy} onClick={() => void remove(item)} className="rounded-xl bg-rose-50 px-3 text-sm font-bold text-rose-800">حذف</button></div></article>)}</div> : <p className="py-8 text-center text-slate-500">لا توجد تقديرات محفوظة.</p>}</section>}
            {tab !== 'saved' && <footer className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{record ? 'آخر حفظ: ' + new Date(record.updatedAt).toLocaleString('ar-SA') : 'لم يحفظ هذا التقدير بعد.'}</p><div className="flex gap-2"><button type="button" disabled={!estimate || !draft.lines.length || Boolean(error)} onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold disabled:opacity-50"><Printer size={17}/> طباعة التقرير</button><button type="button" disabled={busy || loading} onClick={() => void save()} className={primary}><Save size={17}/>{busy ? 'جارٍ الحفظ…' : 'حفظ التقدير'}</button></div></footer>}
        </div>
        {catalog && <div role="dialog" aria-modal="true" aria-label="اختيار صنف من المخزن" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-3"><div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl bg-white p-4 shadow-xl"><div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-black">أصناف المخزن</h2><button type="button" aria-label="إغلاق" onClick={() => setCatalog(false)}><X size={20}/></button></div><label className="relative"><Search size={17} className="absolute right-3 top-3 text-slate-400"/><input autoFocus value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث بالاسم أو رقم القطعة" className="w-full rounded-xl border border-slate-300 py-2 pl-3 pr-10"/></label><div className="mt-3 overflow-auto">{supplierProducts.filter(item => item.name.includes(search) || item.partNumber?.includes(search)).map(item => <button type="button" key={item.id} onClick={() => addProduct(item)} className="flex w-full items-center justify-between gap-3 border-b border-slate-100 p-3 text-right hover:bg-slate-50"><span><strong className="block text-sm">{item.name}</strong><small className="text-slate-500">{item.unit || 'حبة'} · رصيد {item.currentQuantity || 0}</small></span><b className="shrink-0 text-sm">{money(Number(item.purchasePrice))} ر.س</b></button>)}</div></div></div>}
    </div>
    <div dir="rtl" className="hidden bg-white p-8 text-black print:block">
        <header className="mb-6 border-b-2 border-black pb-4"><h1 className="text-2xl font-black">تقرير تقدير التكلفة</h1><p>{title} · {new Date().toLocaleDateString('ar-SA')}</p><p className="text-sm">{record && !dirty ? 'نسخة محفوظة' : 'مسودة غير محفوظة'}</p></header>
        <div className="mb-6 grid grid-cols-2 gap-2 text-sm"><p>العميل: {draft.customer || '—'}</p><p>المشروع: {draft.project || '—'}</p><p>عدد المصاعد: {draft.elevatorCount}</p><p>عدد الوقفات: {draft.stops}</p><p>الحمولة: {draft.capacity}</p><p>هامش الربح المستهدف: {draft.marginPercent}%</p></div>
        <h2 className="mb-2 text-lg font-black">تفصيل البنود</h2>
        <table className="mb-6 w-full border-collapse text-right text-sm"><thead><tr><th className="border p-2">البند</th><th className="border p-2">النوع</th><th className="border p-2">النطاق</th><th className="border p-2">الكمية المحسوبة</th><th className="border p-2">تكلفة الوحدة</th><th className="border p-2">الإجمالي</th></tr></thead><tbody>{estimate?.lines.map(item => <tr key={item.id}><td className="border p-2">{item.name}</td><td className="border p-2">{categoryName[item.category]}</td><td className="border p-2">{item.scope === 'per_elevator' ? 'لكل مصعد' : 'للمشروع'}</td><td className="border p-2">{item.effectiveQuantity}</td><td className="border p-2">{money(item.unitCost)}</td><td className="border p-2">{money(item.totalCost)}</td></tr>)}</tbody></table>
        {estimate && <div className="mr-auto w-72 space-y-1 text-sm"><p className="flex justify-between"><span>إجمالي التكلفة</span><b>{money(estimate.totalCost)} ر.س</b></p><p className="flex justify-between"><span>الربح</span><b>{money(estimate.marginAmount)} ر.س</b></p><p className="flex justify-between"><span>السعر قبل الضريبة</span><b>{money(estimate.priceBeforeTax)} ر.س</b></p><p className="flex justify-between"><span>الضريبة</span><b>{money(estimate.taxAmount)} ر.س</b></p><p className="flex justify-between border-t-2 border-black pt-2 text-lg"><span>الإجمالي</span><b>{money(estimate.grandTotal)} ر.س</b></p></div>}
        {draft.comparisons.length > 0 && <section className="mt-8 break-inside-avoid"><h2 className="mb-2 text-lg font-black">الموردون المختارون</h2><table className="w-full border-collapse text-right text-sm"><thead><tr><th className="border p-2">الصنف</th><th className="border p-2">المورد</th><th className="border p-2">التكلفة الواصلة</th><th className="border p-2">مدة التوريد</th></tr></thead><tbody>{draft.comparisons.map(item => { const chosen = supplierResult(item)?.offers.find(entry => entry.id === item.chosenId); return chosen ? <tr key={item.id}><td className="border p-2">{item.name}</td><td className="border p-2">{chosen.supplierName}</td><td className="border p-2">{money(chosen.landedTotal)} ر.س</td><td className="border p-2">{chosen.leadDays} يوم</td></tr> : null; })}</tbody></table></section>}
        <p className="mt-8 text-xs">تقدير داخلي للتكلفة؛ يحتاج اعتماد الأسعار والتوفر قبل الالتزام بالشراء أو تقديم عرض تجاري.</p>
    </div></>;
};
