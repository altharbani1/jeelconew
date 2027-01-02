import React, { useEffect, useMemo, useRef, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { Calculator, FolderOpen, Plus, Printer, Save, Search, Trash2, Truck, X } from 'lucide-react';
import { useInventory } from '../contexts/InventoryContext';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { analyzeTargetPrice, calculateCostEstimate, compareSupplierOffers, pricingScenarios } from '../lib/costCalculator';
import type { CostLine, SupplierOffer, SupplierComparisonResult } from '../lib/costCalculator';
import { deleteCostEstimate, listCostEstimates, saveCostEstimate } from '../services/costEstimates';
import type { CostEstimateRecord } from '../services/costEstimates';
import { VoucherStats, VoucherBadge, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';
import { Modal } from './ui.tsx';
import { useConfirm } from './AppFeedback.tsx';

type Line = CostLine & { unit?: string; productId?: string };
type Comparison = { id: string; name: string; quantity: number; unit: string; chosenId: string; offers: SupplierOffer[] };
type Draft = { customer: string; project: string; capacity: string; stops: number; elevatorCount: number; marginPercent: number; contingencyPercent: number; taxPercent: number; lines: Line[]; comparisons: Comparison[] };
type Tab = 'estimate' | 'suppliers' | 'saved';
const fresh = (): Draft => ({ customer: '', project: '', capacity: '450 كجم', stops: 3, elevatorCount: 1, marginPercent: 25, contingencyPercent: 5, taxPercent: 15, lines: [], comparisons: [] });
const money = (n: number) => n.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (value: string) => value.trim() === '' ? 0 : Number(value);
const makeId = () => crypto.randomUUID();
const inputClass = voucherInputClass + ' mt-1';
const labelClass = voucherLabelClass + ' min-w-0';
const primary = voucherBtnPrimaryClass;
const categoryName: Record<CostLine['category'], string> = { material: 'مواد', labor: 'عمالة', overhead: 'مصاريف غير مباشرة', other: 'أخرى' };

export const CostCalculatorModule: React.FC = () => {
    const confirmAction = useConfirm();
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
    const [savedQuery, setSavedQuery] = useState('');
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
    const open = async (item: CostEstimateRecord) => {
        if (dirty && !(await confirmAction({ title: 'فتح تقدير آخر', message: 'توجد تعديلات غير محفوظة ستفقدها عند فتح تقدير آخر.', confirmLabel: 'فقد التعديلات والفتح', danger: true }))) return;
        const data = item.data as Partial<Draft>;
        const loaded = { ...fresh(), ...data, lines: Array.isArray(data.lines) ? data.lines : [], comparisons: Array.isArray(data.comparisons) ? data.comparisons : [] };
        setDraft(loaded);
        setTitle(item.title); setRecord(item); setNotice(''); setTab('estimate'); setNegotiatedPrice('');
        baseline.current = JSON.stringify({ title: item.title, draft: loaded });
    };
    const start = async (force = false) => {
        if (!force && dirty && !(await confirmAction({ title: 'بدء تقدير جديد', message: 'توجد تعديلات غير محفوظة ستفقدها عند بدء تقدير جديد.', confirmLabel: 'فقد التعديلات والبدء', danger: true }))) return;
        setDraft(fresh()); setTitle('تقدير جديد'); setRecord(null); setNotice(''); setTab('estimate'); setNegotiatedPrice('');
        baseline.current = JSON.stringify({ title: 'تقدير جديد', draft: fresh() });
    };
    const remove = async (item: CostEstimateRecord) => {
        if (lock.current || !(await confirmAction({ title: 'حذف التقدير', message: 'سيُحذف التقدير «' + item.title + '» نهائياً ولا يمكن استعادته.', confirmLabel: 'حذف التقدير', danger: true })) || lock.current) return;
        lock.current = true; setBusy(true); setNotice('');
        try { await deleteCostEstimate(item.id, item.updatedAt); setRecords(previous => previous.filter(row => row.id !== item.id)); if (record?.id === item.id) void start(true); setNotice('حُذف التقدير.'); }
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

    return <><div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:hidden">
            <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><Calculator size={17} className="text-brand-teal" /> حاسبة التكاليف والأسعار</h1>
                <div className="ms-auto flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => void start()} className={voucherBtnClass}><Plus size={15}/> تقدير جديد</button>
                    {tab !== 'saved' && <>
                        <button type="button" title={dirty || !record ? 'احفظ التقدير أولًا لتفعيل الطباعة' : 'طباعة التقرير'} disabled={dirty || busy || !record || !estimate || !draft.lines.length || Boolean(error)} onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15}/> طباعة التقرير</button>
                        <button type="button" disabled={busy || loading} onClick={() => void save()} className={voucherBtnPrimaryClass}><Save size={15}/>{busy ? 'جارٍ الحفظ…' : 'حفظ التقدير'}</button>
                    </>}
                </div>
            </header>
            <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
            <nav aria-label="أقسام الحاسبة" className="flex flex-wrap gap-1.5">
                {([['estimate','التقدير',Calculator],['suppliers','مقارنة الموردين',Truck],['saved','المحفوظة',FolderOpen]] as const).map(([key,name,Icon]) => <button key={key} type="button" onClick={() => setTab(key)} className={'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded border px-3.5 py-1.5 text-[13px] font-extrabold transition sm:min-h-8 ' + (tab === key ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50')}><Icon size={15}/>{name}</button>)}
            </nav>
            {notice && <p role="status" className="rounded border border-brand-teal/40 bg-brand-teal-soft px-3 py-2 font-bold text-brand-teal-dark">{notice}</p>}
            {tab !== 'saved' && <p role="status" className={`rounded border px-3 py-1.5 text-xs font-bold ${dirty || !record ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{busy ? 'جارٍ حفظ التقدير…' : dirty || !record ? 'احفظ التقدير أولًا لتفعيل الطباعة.' : `التقدير محفوظ${record ? ' — آخر حفظ ' + new Date(record.updatedAt).toLocaleString('ar-SA') : ''}. الطباعة متاحة.`}</p>}
            <VoucherStats items={[
                { label: 'بنود التكلفة', value: String(draft.lines.length), tone: 'navy' },
                { label: 'إجمالي التكلفة (ر.س)', value: estimate ? money(estimate.totalCost) : '—', tone: 'red' },
                { label: 'المقترح شامل الضريبة (ر.س)', value: estimate ? money(estimate.grandTotal) : '—', tone: 'teal' },
                { label: 'التقديرات المحفوظة', value: String(records.length) },
            ]} />
            {tab !== 'saved' && <section className="grid gap-4 rounded-md border border-slate-300 bg-white p-3 md:grid-cols-3">
                <label className={labelClass}>اسم التقدير<input value={title} onChange={e => setTitle(e.target.value)} className={inputClass}/></label>
                <label className={labelClass}>العميل (اختياري)<input value={draft.customer} onChange={e => field('customer',e.target.value)} className={inputClass}/></label>
                <label className={labelClass}>المشروع (اختياري)<input value={draft.project} onChange={e => field('project',e.target.value)} className={inputClass}/></label>
            </section>}
            {tab === 'estimate' && <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_330px]">
                <div className="min-w-0 space-y-3">
                    <section className="rounded-md border border-slate-300 bg-white p-3"><h2 className={voucherSectionTitleClass}>نطاق التقدير</h2><div className="grid gap-4 sm:grid-cols-3">
                        <label className={labelClass}>عدد المصاعد<input type="number" min="1" step="1" value={draft.elevatorCount} onChange={e => field('elevatorCount',num(e.target.value))} className={inputClass}/></label>
                        <label className={labelClass}>عدد الوقفات<input type="number" min="1" max="30" step="1" value={draft.stops} onChange={e => field('stops',num(e.target.value))} className={inputClass}/></label>
                        <label className={labelClass}>الحمولة<input value={draft.capacity} onChange={e => field('capacity',e.target.value)} className={inputClass}/></label>
                    </div></section>
                    <section className="rounded-md border border-slate-300 bg-white p-3">
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className={voucherSectionTitleClass}>بنود التكلفة</h2><p className="text-xs text-slate-500">«لكل مصعد» تضرب الكمية بعدد المصاعد. «للمشروع» تحسب مرة واحدة.</p></div><div className="flex gap-2"><button type="button" onClick={() => setCatalog(true)} className={voucherBtnClass}>من المخزن</button><button type="button" onClick={() => addLine()} className={primary}><Plus size={16}/> بند جديد</button></div></div>
                        {!draft.lines.length && <p className="rounded border border-dashed border-slate-300 px-3 py-8 text-center font-bold text-slate-500">أضف مواد أو عمالة أو تكاليف أخرى لبدء الحساب.</p>}
                        <div className="space-y-3">{draft.lines.map(item => <div key={item.id} className="grid gap-3 rounded border border-slate-300 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-[minmax(130px,2fr)_100px_100px_85px_95px_32px]">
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
                <aside className="space-y-3 xl:sticky xl:top-5">
                    <section className="rounded-md border border-slate-300 bg-white p-3"><h2 className={voucherSectionTitleClass}>افتراضات التسعير</h2><div className="space-y-3">
                        {([['contingencyPercent','احتياطي المخاطر %'],['marginPercent','هامش الربح من سعر البيع %'],['taxPercent','ضريبة القيمة المضافة %']] as const).map(([key,name]) => <label key={key} className={labelClass}>{name}<input type="number" min="0" max="100" step="any" value={draft[key]} onChange={e => field(key,num(e.target.value))} className={inputClass}/></label>)}
                        <p className="text-xs leading-5 text-slate-500">هامش الربح محسوب من سعر البيع قبل الضريبة، وليس نسبة إضافة على التكلفة.</p>
                    </div></section>
                    <section className="rounded-md border border-slate-300 bg-white p-3"><h2 className={voucherSectionTitleClass}>ملخص التقدير</h2>{estimate ? <div className="space-y-2 text-sm">
                        {([['المواد',estimate.materialCost],['العمالة',estimate.laborCost],['غير المباشرة',estimate.overheadCost],['أخرى',estimate.otherCost],['الاحتياطي',estimate.contingencyAmount],['إجمالي التكلفة',estimate.totalCost],['الربح',estimate.marginAmount],['قبل الضريبة',estimate.priceBeforeTax],['الضريبة',estimate.taxAmount]] as const).map(([name,value]) => <div key={name} className="flex justify-between gap-2 border-b border-slate-200 py-1"><span>{name}</span><b>{money(value)}</b></div>)}
                        <div className="pt-4 text-center"><p className="text-xs font-extrabold text-slate-500">المقترح شامل الضريبة</p><p className="text-2xl font-black tabular-nums text-brand-teal">{money(estimate.grandTotal)} ر.س</p></div>
                    </div> : <p className="font-bold text-red-700">راجع البيانات لحساب الإجمالي.</p>}</section>
                </aside>
            </div>}
            {tab === 'estimate' && estimate && draft.lines.length > 0 && <section className="grid gap-3 lg:grid-cols-2">
                <div className="rounded-md border border-slate-300 bg-white p-3">
                    <h2 className={voucherSectionTitleClass}>سيناريوهات هامش الربح</h2>
                    <p className="mb-4 text-xs text-slate-500">التكلفة ثابتة؛ يتغير سعر البيع فقط. الأسعار قبل الضريبة وبعدها.</p>
                    <div className="overflow-x-auto"><table className="w-full min-w-[440px] text-right text-sm">
                        <thead><tr><th className={voucherThClass}>الهامش</th><th className={voucherThClass}>الربح</th><th className={voucherThClass}>قبل الضريبة</th><th className={voucherThClass}>شامل الضريبة</th></tr></thead>
                        <tbody>{scenarios.map(row => <tr key={row.marginPercent} className={row.marginPercent === draft.marginPercent ? 'bg-brand-teal-soft font-black' : ''}><td className={voucherTdClass + ' tabular-nums'}>{row.marginPercent}%</td><td className={voucherTdClass + ' tabular-nums'}>{money(row.profitAmount)}</td><td className={voucherTdClass + ' tabular-nums'}>{money(row.priceBeforeTax)}</td><td className={voucherTdClass + ' tabular-nums'}>{money(row.grandTotal)}</td></tr>)}</tbody>
                    </table></div>
                </div>
                <div className="rounded-md border border-slate-300 bg-white p-3">
                    <h2 className={voucherSectionTitleClass}>اختبار سعر تفاوضي</h2>
                    <p className="mb-4 text-xs text-slate-500">أدخل السعر المقترح للعميل قبل الضريبة لمعرفة الربح والهامش الفعلي. لا يغيّر هذا التقدير المحفوظ.</p>
                    <label className={labelClass}>سعر البيع قبل الضريبة<input type="number" min="0" step="any" value={negotiatedPrice} onChange={event => setNegotiatedPrice(event.target.value)} className={inputClass} placeholder="أدخل السعر" /></label>
                    {negotiated && <div className={'mt-4 grid gap-2 rounded-md p-4 text-sm sm:grid-cols-2 ' + (negotiated.belowCost ? 'bg-rose-50 text-rose-900' : 'bg-emerald-50 text-emerald-900')}>
                        <p>الربح: <b>{money(negotiated.profitAmount)} ر.س</b></p><p>الهامش الفعلي: <b>{negotiated.marginPercent}%</b></p><p>شامل الضريبة: <b>{money(negotiated.grandTotal)} ر.س</b></p>{negotiated.belowCost && <p className="font-black">السعر أقل من إجمالي التكلفة.</p>}
                    </div>}
                    {negotiatedPrice && !negotiated && <p role="alert" className="mt-3 text-sm font-bold text-rose-700">أدخل سعراً صحيحاً غير سالب.</p>}
                </div>
            </section>}
            {tab === 'suppliers' && <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-300 bg-white p-3"><div><h2 className={voucherSectionTitleClass}>مقارنة الموردين</h2><p className="text-sm text-slate-500">ترتيب حسب التكلفة الواصلة مع إظهار مدة التوريد. الاختيار يدوي.</p></div><button type="button" onClick={addComparison} className={primary}><Plus size={16}/> صنف للمقارنة</button></div>
                {!draft.comparisons.length && <p className="rounded-md border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">أضف صنفاً ثم عرضين أو أكثر للمقارنة.</p>}
                {draft.comparisons.map(item => { const result = supplierResult(item); return <article key={item.id} className="rounded-md border border-slate-300 bg-white p-3">
                    <div className="mb-4 flex flex-wrap items-end gap-3"><label className={labelClass + ' min-w-[180px] flex-1'}>الصنف<input value={item.name} onChange={e => comparison(item.id,{name:e.target.value})} className={inputClass}/></label><label className={labelClass + ' w-24'}>الكمية<input type="number" min="0.001" step="any" value={item.quantity} onChange={e => comparison(item.id,{quantity:num(e.target.value)})} className={inputClass}/></label><label className={labelClass + ' w-24'}>الوحدة<input value={item.unit} onChange={e => comparison(item.id,{unit:e.target.value,offers:item.offers.map(o => ({...o,unit:e.target.value}))})} className={inputClass}/></label><button type="button" onClick={() => addOffer(item)} className={voucherBtnClass}>+ عرض مورد</button><button type="button" aria-label="حذف الصنف" onClick={() => field('comparisons',draft.comparisons.filter(row => row.id !== item.id))} className="p-2 text-rose-600"><Trash2 size={18}/></button></div>
                    {item.chosenId && <button type="button" disabled={!result?.offers.some(entry => entry.id === item.chosenId && !entry.expired)} onClick={() => useChosenOffer(item,result)} className="mb-4 rounded-md bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">إضافة تكلفة المورد المختار للتقدير قبل ضريبته</button>}
                    <div className="space-y-3">{item.offers.map(o => { const r = result?.offers.find(row => row.id === o.id); return <div key={o.id} className={'rounded border p-3 ' + (item.chosenId === o.id ? 'border-brand-teal bg-brand-teal-soft' : 'border-slate-300 bg-slate-50')}>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <label className={labelClass}>المورد<input value={o.supplierName} onChange={e => offer(item.id,o.id,{supplierName:e.target.value})} className={inputClass}/></label>
                            <label className={labelClass}>سعر الوحدة<input type="number" min="0" step="any" value={o.unitPrice} onChange={e => offer(item.id,o.id,{unitPrice:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>الحد الأدنى<input type="number" min="0" step="any" value={o.minimumQuantity || 0} onChange={e => offer(item.id,o.id,{minimumQuantity:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>الشحن<input type="number" min="0" step="any" value={o.shippingCost || 0} onChange={e => offer(item.id,o.id,{shippingCost:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>الخصم %<input type="number" min="0" max="100" step="any" value={o.discountPercent || 0} onChange={e => offer(item.id,o.id,{discountPercent:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>الضريبة %<input type="number" min="0" max="100" step="any" value={o.taxPercent || 0} onChange={e => offer(item.id,o.id,{taxPercent:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>التوريد بالأيام<input type="number" min="0" step="1" value={o.leadDays} onChange={e => offer(item.id,o.id,{leadDays:num(e.target.value)})} className={inputClass}/></label>
                            <label className={labelClass}>صلاحية العرض<input type="date" value={o.validUntil || ''} onChange={e => offer(item.id,o.id,{validUntil:e.target.value || undefined})} className={inputClass}/></label>
                        </div><div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-bold">{r && <><span className="rounded border border-slate-300 bg-white px-2 py-1">الواصلة {money(r.landedTotal)} ر.س</span><span className="rounded border border-slate-300 bg-white px-2 py-1">للوحدة {money(r.effectiveUnitPrice)} ر.س</span>{result?.cheapestId === o.id && <span className="text-brand-teal-dark">أقل تكلفة</span>}{result?.fastestId === o.id && <span className="text-amber-800">أسرع توريد</span>}{r.expired && <span className="text-rose-700">منتهي</span>}</>}<button type="button" disabled={!r || r.expired} onClick={() => comparison(item.id,{chosenId:o.id})} className="rounded border border-brand-teal bg-white px-2 py-1 font-extrabold text-brand-teal-dark disabled:cursor-not-allowed disabled:opacity-50">{item.chosenId === o.id ? 'المورد المختار' : 'اختيار'}</button><button type="button" aria-label="حذف عرض المورد" onClick={() => comparison(item.id,{offers:item.offers.filter(row => row.id !== o.id),chosenId:item.chosenId === o.id ? '' : item.chosenId})} className="p-1 text-rose-600"><Trash2 size={16}/></button></div>
                    </div> })}</div>
                </article>; })}
            </section>}
            {tab === 'saved' && <section className="overflow-hidden rounded-md border border-slate-300 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-3 py-2">
                    <h2 className={voucherSectionTitleClass}>التقديرات المحفوظة</h2>
                    <div className="relative w-full sm:w-72"><Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input type="search" aria-label="بحث في التقديرات المحفوظة" placeholder="بحث باسم التقدير…" value={savedQuery} onChange={e => setSavedQuery(e.target.value)} className={`${voucherInputClass} pe-8`} /></div>
                </div>
                {loading ? <p role="status" className="px-3 py-8 text-center font-bold text-slate-500">جارٍ التحميل…</p>
                : records.filter(item => item.title.toLocaleLowerCase().includes(savedQuery.trim().toLocaleLowerCase())).length ? <>
                    <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[640px] border-collapse">
                        <thead><tr><th className={voucherThClass}>التقدير</th><th className={voucherThClass}>آخر تحديث</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراء</th></tr></thead>
                        <tbody>{records.filter(item => item.title.toLocaleLowerCase().includes(savedQuery.trim().toLocaleLowerCase())).map(item => (
                            <tr key={item.id} className="hover:bg-slate-50">
                                <td className={`${voucherTdClass} whitespace-normal font-bold text-brand-navy`}>{item.title}</td>
                                <td className={`${voucherTdClass} tabular-nums`}>{new Date(item.updatedAt).toLocaleString('ar-SA')}</td>
                                <td className={voucherTdClass}><VoucherBadge tone={record?.id === item.id ? 'ok' : 'neutral'}>{record?.id === item.id ? 'مفتوح الآن' : 'محفوظ'}</VoucherBadge></td>
                                <td className={`${voucherTdClass} whitespace-normal`}><div className="flex flex-wrap gap-1.5">
                                    <button type="button" onClick={() => void open(item)} className={voucherBtnNavyClass}>فتح</button>
                                    <button type="button" disabled={busy} onClick={() => void remove(item)} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8"><Trash2 size={15}/> حذف</button>
                                </div></td>
                            </tr>))}
                        </tbody></table></div>
                    <div className="divide-y divide-slate-200 md:hidden">{records.filter(item => item.title.toLocaleLowerCase().includes(savedQuery.trim().toLocaleLowerCase())).map(item => (
                        <article key={item.id} className="space-y-2 p-3">
                            <b className="break-words text-brand-navy">{item.title}</b>
                            <p className="text-xs font-bold text-slate-500">{new Date(item.updatedAt).toLocaleString('ar-SA')}</p>
                            <div className="flex flex-wrap gap-1.5">
                                <button type="button" onClick={() => void open(item)} className={voucherBtnNavyClass}>فتح</button>
                                <button type="button" disabled={busy} onClick={() => void remove(item)} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 disabled:opacity-45"><Trash2 size={15}/> حذف</button>
                            </div>
                        </article>))}
                    </div>
                </> : <p className="px-3 py-8 text-center font-bold text-slate-500">{records.length ? 'لا توجد تقديرات مطابقة للبحث.' : 'لا توجد تقديرات محفوظة.'}</p>}
            </section>}
            {tab !== 'saved' && <footer className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-300 bg-white p-3"><p className="text-xs font-extrabold text-slate-500">{dirty || !record ? 'احفظ التقدير أولًا لتفعيل الطباعة.' : 'آخر حفظ: ' + new Date(record.updatedAt).toLocaleString('ar-SA')}</p><div className="flex gap-2"><button type="button" disabled={dirty || busy || !record || !estimate || !draft.lines.length || Boolean(error)} title={dirty || !record ? 'احفظ التقدير أولًا لتفعيل الطباعة' : 'طباعة التقرير'} onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15}/> طباعة التقرير</button><button type="button" disabled={busy || loading} onClick={() => void save()} className={primary}><Save size={15}/>{busy ? 'جارٍ الحفظ…' : 'حفظ التقدير'}</button></div></footer>}
        </div>
        <nav aria-label="تنقل الحاسبة" className="fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
            {([['estimate','التقدير'],['suppliers','الموردون'],['saved','المحفوظة']] as const).map(([key,name]) => (
                <button key={key} type="button" aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)} className={`flex-1 px-1 py-3 text-xs font-extrabold ${tab === key ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>{name}</button>
            ))}
        </nav>
        {catalog && <Modal title="أصناف المخزن" onClose={() => setCatalog(false)} wide>
            <label className="relative block"><Search size={17} className="absolute right-3 top-3 text-slate-400"/><input aria-label="بحث في أصناف المخزن" value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث بالاسم أو رقم القطعة" className={`${voucherInputClass} pe-9`}/></label>
            <div className="mt-3 max-h-[60dvh] overflow-auto">{supplierProducts.filter(item => item.name.includes(search) || item.partNumber?.includes(search)).map(item => <button type="button" key={item.id} onClick={() => addProduct(item)} className="flex w-full items-center justify-between gap-3 border-b border-slate-200 px-2 py-2 text-right hover:bg-slate-50"><span><strong className="block text-sm">{item.name}</strong><small className="text-slate-500">{item.unit || 'حبة'} · رصيد {item.currentQuantity || 0}</small></span><b className="shrink-0 text-sm">{money(Number(item.purchasePrice))} ر.س</b></button>)}</div>
        </Modal>}
    </div>
    <div id="printable-area" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-cost-print relative mx-auto hidden w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:block print:max-w-none print:border-0 print:p-0">
        <style>{`@media print{.jf-cost-print th{white-space:normal!important}.jf-cost-print td{overflow-wrap:anywhere;padding-block:3px!important}}`}</style>
        {(!record || dirty) && <div className="jf-draft-banner mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">مسودة غير محفوظة — لا تُعتمد للتسعير أو الالتزام</div>}
        <header className="mb-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
            <b className="text-[17px] font-black">جيلكو للمصاعد</b>
            <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — حاسبة التكاليف والأسعار</div>
        </header>
        <div className="mb-3 text-center"><h1 className="m-0 text-[22px] font-black text-brand-navy">تقرير تقدير التكلفة</h1>
        <p className="font-extrabold text-slate-600">{title} · {new Date().toLocaleDateString('ar-SA')} · {record && !dirty ? 'نسخة محفوظة' : 'مسودة غير محفوظة'}</p></div>
        <div className="mb-4 grid grid-cols-1 gap-2 rounded border border-slate-300 bg-slate-50 p-3 font-bold sm:grid-cols-2"><p>العميل: {draft.customer || '—'}</p><p>المشروع: {draft.project || '—'}</p><p>عدد المصاعد: {draft.elevatorCount}</p><p>عدد الوقفات: {draft.stops}</p><p>الحمولة: {draft.capacity}</p><p>هامش الربح المستهدف: {draft.marginPercent}%</p></div>
        <h2 className={voucherSectionTitleClass}>تفصيل البنود</h2>
        <table className="mb-4 w-full border-collapse print:table-fixed"><colgroup><col className="w-[44%]" /><col className="w-[12%]" /><col className="w-[10%]" /><col className="w-[10%]" /><col className="w-[12%]" /><col className="w-[12%]" /></colgroup><thead><tr><th className={voucherThClass}>البند</th><th className={voucherThClass}>النوع</th><th className={voucherThClass}>النطاق</th><th className={voucherThClass}>الكمية المحسوبة</th><th className={voucherThClass}>تكلفة الوحدة</th><th className={voucherThClass}>الإجمالي</th></tr></thead><tbody>{estimate?.lines.map(item => <tr key={item.id}><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{item.name}</td><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{categoryName[item.category]}</td><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{item.scope === 'per_elevator' ? 'لكل مصعد' : 'للمشروع'}</td><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{item.effectiveQuantity}</td><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{money(item.unitCost)}</td><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{money(item.totalCost)}</td></tr>)}</tbody></table>
        {estimate && <div className="jf-keep ms-auto w-full max-w-72 space-y-1 rounded border border-slate-300 bg-slate-50 p-3 font-bold"><p className="flex justify-between"><span>إجمالي التكلفة</span><b>{money(estimate.totalCost)} ر.س</b></p><p className="flex justify-between"><span>الربح</span><b>{money(estimate.marginAmount)} ر.س</b></p><p className="flex justify-between"><span>السعر قبل الضريبة</span><b>{money(estimate.priceBeforeTax)} ر.س</b></p><p className="flex justify-between"><span>الضريبة</span><b>{money(estimate.taxAmount)} ر.س</b></p><p className="flex justify-between border-t-2 border-brand-teal pt-2 text-base font-black text-brand-navy"><span>الإجمالي</span><b>{money(estimate.grandTotal)} ر.س</b></p></div>}
        {draft.comparisons.length > 0 && <section className="mt-6"><h2 className={voucherSectionTitleClass}>الموردون المختارون</h2><table className="w-full border-collapse print:table-fixed"><colgroup><col className="w-[40%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[14%]" /></colgroup><thead><tr><th className={voucherThClass}>الصنف</th><th className={voucherThClass}>المورد</th><th className={voucherThClass}>التكلفة الواصلة</th><th className={voucherThClass}>مدة التوريد</th></tr></thead><tbody>{draft.comparisons.map(item => { const chosen = supplierResult(item)?.offers.find(entry => entry.id === item.chosenId); return chosen ? <tr key={item.id}><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{item.name}</td><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{chosen.supplierName}</td><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{money(chosen.landedTotal)} ر.س</td><td className={voucherTdClass + ' whitespace-normal tabular-nums'}>{chosen.leadDays} يوم</td></tr> : null; })}</tbody></table></section>}
        <p className="mt-6 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500">تقدير داخلي للتكلفة؛ يحتاج اعتماد الأسعار والتوفر قبل الالتزام بالشراء أو تقديم عرض تجاري.</p>
    </div></>;
};
