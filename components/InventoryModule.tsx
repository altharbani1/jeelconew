
import React, { useMemo, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { useInventory } from '../contexts/InventoryContext.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { Package, Search, Plus, Minus, History, Printer, ArrowLeft, X, Save } from 'lucide-react';
import { InventoryTransaction, SupplierProduct } from '../types.ts';
import { ShareButton } from './ShareButton';
import { inventoryStockState, riyadhDateString } from '../lib/projectFinance.mjs';
import {
    voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass,
    voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass,
    voucherIconBtnClass, voucherThClass, voucherTdClass, VoucherStats, VoucherBadge,
} from './VoucherPrint.tsx';
import { ListPager, pageSlice } from './PagedList.tsx';
import { inventoryUnitCost, validateSerialNumbers } from '../lib/governance.mjs';

// One reorder rule with the manager dashboard: only an explicit
// reorderLevel alerts (no hidden default), negative stock is separate.
const reorderLevelOf = (p: SupplierProduct) =>
    p.reorderLevel != null && (p.reorderLevel as any) !== '' ? Number(p.reorderLevel) : null;
const money = (value: number) => `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ر.س`;
const sourceLabel = (source: InventoryTransaction['referenceSource']) =>
    source === 'purchase' ? 'فاتورة مشتريات' : source === 'project' ? 'صرف لمشروع' : 'تعديل يدوي';

export const InventoryModule: React.FC = () => {
    const { supplierProducts, inventoryTransactions, saveInventoryRecord } = useInventory();
    const { currentUser, hasPermission } = useAuth();
    const canAdjustStock = hasPermission('view_inventory')
        && (['admin', 'manager', 'accountant'].includes(currentUser?.role || '')
            || hasPermission('approve_payments') || hasPermission('manage_maintenance_parts'));
    const [searchTerm, setSearchTerm] = useState('');
    const [listPage, setListPage] = useState(1);
    const [activeTab, setActiveTab] = useState<'stock' | 'transactions'>('stock');
    const [stockFilter, setStockFilter] = useState<'all' | 'ok' | 'low' | 'out' | 'negative'>('all');
    const [typeFilter, setTypeFilter] = useState<'all' | 'in' | 'out'>('all');
    const [sourceFilter, setSourceFilter] = useState<'all' | InventoryTransaction['referenceSource']>('all');
    const [printView, setPrintView] = useState(false);

    const qty = (p: SupplierProduct) => p.currentQuantity || 0;
    const filteredProducts = useMemo(() => supplierProducts.filter(p =>
        (p.name.includes(searchTerm) || (p.partNumber || '').includes(searchTerm))
        && (stockFilter === 'all' || inventoryStockState(p) === stockFilter)
    ), [supplierProducts, searchTerm, stockFilter]);

    const filteredTransactions = useMemo(() => [...(inventoryTransactions || [])]
        .sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime())
        .filter(t => (t.productName || '').includes(searchTerm)
            && (typeFilter === 'all' || t.type === typeFilter)
            && (sourceFilter === 'all' || t.referenceSource === sourceFilter)),
    [inventoryTransactions, searchTerm, typeFilter, sourceFilter]);

    const lowStockItems = supplierProducts.filter(p => inventoryStockState(p) === 'low');
    const negativeStockItems = supplierProducts.filter(p => inventoryStockState(p) === 'negative');
    const noReorderLimitItems = supplierProducts.filter(p => reorderLevelOf(p) == null);
    const outOfStockItems = supplierProducts.filter(p => qty(p) === 0);
    const stockValue = supplierProducts.reduce((sum, p) => sum + qty(p) * inventoryUnitCost(p), 0);
    const monthPrefix = riyadhDateString().slice(0, 7);
    const monthMoves = inventoryTransactions.filter(t => (t.date || '').startsWith(monthPrefix)).length;

    // Manual stock adjustment
    const [isAdjusting, setIsAdjusting] = useState(false);
    const [adjustProduct, setAdjustProduct] = useState<SupplierProduct | null>(null);
    const [adjustType, setAdjustType] = useState<'in' | 'out'>('in');
    const [adjustQuantity, setAdjustQuantity] = useState<number>(0);
    const [adjustNotes, setAdjustNotes] = useState('');
    const [adjustSerials, setAdjustSerials] = useState('');
    const [adjustSaving, setAdjustSaving] = useState(false);
    const [adjustAttemptId, setAdjustAttemptId] = useState('');
    const [adjustError, setAdjustError] = useState('');
    const [reorderLevel, setReorderLevel] = useState<number>(0);
    // Visible entry points (live audit): adding an item used to live only
    // in Purchases > Products, and stock movement only as row icons.
    const [showAddItem, setShowAddItem] = useState(false);
    const [newItem, setNewItem] = useState({ name: '', partNumber: '', unit: 'حبة', purchasePrice: '', openingQuantity: '' });
    const [addItemSaving, setAddItemSaving] = useState(false);
    const [addItemError, setAddItemError] = useState('');
    // Stable per-modal ids: a retry after a partial failure re-saves the
    // same product/transaction instead of creating duplicates.
    const [addItemId, setAddItemId] = useState('');
    const handleAddItem = async () => {
        if (!canAdjustStock || addItemSaving) return;
        const name = newItem.name.trim();
        if (!name) return setAddItemError('اسم الصنف مطلوب.');
        if (supplierProducts.some(p => p.name.trim() === name && p.id !== addItemId)) return setAddItemError('يوجد صنف بنفس الاسم؛ عدّله أو حرّك رصيده بدل إنشاء مكرر.');
        const opening = Math.max(0, Number(newItem.openingQuantity) || 0);
        const price = Math.max(0, Number(newItem.purchasePrice) || 0);
        const product: SupplierProduct = {
            id: addItemId || `PRD-${Date.now()}`, supplierId: '', name,
            partNumber: newItem.partNumber.trim() || undefined,
            unit: newItem.unit.trim() || 'حبة', purchasePrice: price,
            averageCost: price, currentQuantity: opening,
            stockSyncKeys: opening > 0 ? [`opening:${addItemId || name}`] : [],
        } as SupplierProduct;
        setAddItemSaving(true); setAddItemError('');
        try {
            const saved = await saveInventoryRecord('jilco_supplier_products', product.id, product);
            if (!saved) return setAddItemError('تعذر حفظ الصنف. تحقق من الاتصال ثم أعد المحاولة.');
            if (opening > 0) {
                const trx: InventoryTransaction = {
                    id: `INV-TRX-opening-${product.id}`, productId: product.id, productName: name,
                    date: riyadhDateString(), type: 'in', quantity: opening, unitCost: price,
                    referenceSource: 'manual', adjustmentReason: 'رصيد افتتاحي عند إضافة الصنف',
                    approvedBy: currentUser?.id || '', notes: 'رصيد افتتاحي عند إضافة الصنف',
                };
                const savedTrx = inventoryTransactions.some(x => x.id === trx.id)
                    || await saveInventoryRecord('jilco_inventory_transactions', trx.id, trx);
                if (!savedTrx) return setAddItemError('حُفظ الصنف وتعذر تسجيل حركة الرصيد الافتتاحي. أعد المحاولة من هذه النافذة نفسها؛ لن يتكرر الصنف أو الحركة.');
            }
            setShowAddItem(false);
            setNewItem({ name: '', partNumber: '', unit: 'حبة', purchasePrice: '', openingQuantity: '' });
        } finally { setAddItemSaving(false); }
    };
    const openMovement = () => {
        if (!canAdjustStock || !supplierProducts.length) return;
        openAdjust(supplierProducts[0], 'in');
    };
    const [reorderQuantity, setReorderQuantity] = useState<number>(0);

    const openAdjust = (product: SupplierProduct, type: 'in' | 'out') => {
        if (!canAdjustStock) return;
        setAdjustProduct(product); setAdjustType(type); setAdjustQuantity(0); setAdjustNotes(''); setAdjustError(''); setAdjustAttemptId(`adj-${Date.now()}`); setReorderLevel(reorderLevelOf(product) ?? 0); setReorderQuantity(product.reorderQuantity ?? 0); setIsAdjusting(true);
    };
    const closeAdjust = () => { if (!adjustSaving) { setIsAdjusting(false); setAdjustProduct(null); } };

    const adjustInvalid = !adjustProduct || adjustQuantity < 0
        || (adjustType === 'out' && adjustQuantity > qty(adjustProduct));

    const handleAdjustStock = async () => {
        if (!canAdjustStock || !adjustProduct || adjustSaving) return;
        if (adjustQuantity < 0) return setAdjustError('أدخل كمية صحيحة.');
        if (adjustQuantity > 0 && !adjustNotes.trim()) return setAdjustError('سبب التسوية مصنّف وإلزامي (جرد/تلف/تصحيح…).');
        const serialList = adjustSerials.split(/[\n,،]/).map(s => s.trim()).filter(Boolean);
        const serialError = validateSerialNumbers(serialList,
            supplierProducts.flatMap((pr: any) => pr.serialNumbers || []));
        if (serialError) return setAdjustError(serialError);
        if (adjustType === 'out' && adjustQuantity > qty(adjustProduct)) {
            return setAdjustError(`لا يمكن صرف ${adjustQuantity} والرصيد الحالي ${qty(adjustProduct)} فقط.`);
        }
        const attemptKey = adjustAttemptId || `adj-${Date.now()}`;
        const transaction: InventoryTransaction = {
            id: `INV-TRX-${attemptKey}`,
            productId: adjustProduct.id,
            productName: adjustProduct.name,
            date: riyadhDateString(),
            type: adjustType,
            quantity: adjustQuantity,
            unitCost: inventoryUnitCost(adjustProduct),
            referenceSource: 'manual',
            adjustmentReason: adjustNotes.trim(),
            approvedBy: currentUser?.id || '',
            serialNumbers: serialList,
            notes: adjustNotes || 'تعديل يدوي للمخزون',
        };
        const newQuantity = adjustType === 'in' ? qty(adjustProduct) + adjustQuantity : qty(adjustProduct) - adjustQuantity;
        setAdjustSaving(true);
        setAdjustError('');
        try {
            // Idempotent like purchase stock deltas: the product carries the
            // attempt sync key and the transaction id is deterministic, so a
            // retry after a partial failure never double-applies.
            const appliedKeys: string[] = (adjustProduct as any).stockSyncKeys || [];
            const alreadyApplied = appliedKeys.includes(attemptKey);
            const savedProduct = alreadyApplied || await saveInventoryRecord('jilco_supplier_products', adjustProduct.id, { ...adjustProduct, currentQuantity: newQuantity, reorderLevel: Math.max(0, reorderLevel || 0), reorderQuantity: Math.max(0, reorderQuantity || 0),
                stockSyncKeys: [...appliedKeys, attemptKey].slice(-50),
                serialNumbers: adjustType === 'in'
                    ? [...((adjustProduct as any).serialNumbers || []), ...serialList]
                    : ((adjustProduct as any).serialNumbers || []).filter((s: string) => !serialList.includes(s)) });
            const savedTrx = savedProduct && (adjustQuantity === 0
                || inventoryTransactions.some(x => x.id === transaction.id)
                || await saveInventoryRecord('jilco_inventory_transactions', transaction.id, transaction));
            if (!savedTrx || !savedProduct) {
                setAdjustError('تعذر إكمال التسوية. أعد المحاولة من هذه النافذة نفسها؛ لن تُطبق الكمية مرتين.');
                return;
            }
            setIsAdjusting(false); setAdjustProduct(null); setAdjustQuantity(0); setAdjustNotes('');
        } finally {
            setAdjustSaving(false);
        }
    };

    const stockBadge = (p: SupplierProduct) => inventoryStockState(p) === 'negative'
        ? <VoucherBadge tone="out">رصيد سالب</VoucherBadge>
        : inventoryStockState(p) === 'out'
            ? <VoucherBadge tone="out">نافد</VoucherBadge>
            : inventoryStockState(p) === 'low'
                ? <VoucherBadge tone="draft">تحت حد الطلب ({reorderLevelOf(p)})</VoucherBadge>
                : <VoucherBadge tone="ok">متوفر</VoucherBadge>;

    const stockTable = (rows: SupplierProduct[], withActions: boolean) => (
        <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[820px] border-collapse text-right print:min-w-0 print:table-fixed print:[&_th]:whitespace-normal print:[&_td]:whitespace-normal print:[&_td]:break-words">
                <colgroup>{(withActions ? ['26%','16%','8%','12%','10%','13%','9%','6%'] : ['40%','13%','6%','12%','8%','13%','8%']).map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
                <thead>
                    <tr>
                        <th className={voucherThClass}>الصنف</th>
                        <th className={voucherThClass}>رقم القطعة (P/N)</th>
                        <th className={voucherThClass}>الوحدة</th>
                        <th className={voucherThClass}>متوسط التكلفة</th>
                        <th className={voucherThClass}>الرصيد الحالي</th>
                        <th className={voucherThClass}>قيمة الرصيد</th>
                        <th className={voucherThClass}>الحالة</th>
                        {withActions && <th className={voucherThClass}>تسوية يدوية</th>}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(product => (
                        <tr key={product.id} className="hover:bg-[#f4f8f8]">
                            <td className={`${voucherTdClass} whitespace-normal break-words font-black text-slate-900`}>{product.name}</td>
                            <td className={`${voucherTdClass} tabular-nums text-slate-500 print:whitespace-normal print:break-all`} dir="ltr">{product.partNumber || '—'}</td>
                            <td className={`${voucherTdClass} print:whitespace-normal`}>{product.unit || 'حبة'}</td>
                            <td className={`${voucherTdClass} tabular-nums print:whitespace-normal`} dir="ltr">{money(inventoryUnitCost(product))}</td>
                            <td className={`${voucherTdClass} font-black tabular-nums ${inventoryStockState(product) !== 'ok' ? 'text-red-700' : 'text-brand-teal-dark'}`} dir="ltr">{qty(product)}</td>
                            <td className={`${voucherTdClass} font-black tabular-nums text-brand-navy print:whitespace-normal`} dir="ltr">{money(qty(product) * inventoryUnitCost(product))}</td>
                            <td className={`${voucherTdClass} print:whitespace-normal`}>{stockBadge(product)}</td>
                            {withActions && (
                                <td className={voucherTdClass}>
                                    <div className="flex gap-1">
                                        <button title="إضافة رصيد (تسوية)" disabled={!canAdjustStock} onClick={() => openAdjust(product, 'in')} className={`${voucherIconBtnClass} text-brand-teal-dark disabled:opacity-40`}><Plus size={15} /></button>
                                        <button title="سحب رصيد (تسوية)" onClick={() => openAdjust(product, 'out')} disabled={!canAdjustStock || qty(product) <= 0} className={`${voucherIconBtnClass} text-red-700 disabled:cursor-not-allowed disabled:opacity-45`}><Minus size={15} /></button>
                                    </div>
                                </td>
                            )}
                        </tr>
                    ))}
                    {rows.length === 0 && (
                        <tr><td colSpan={withActions ? 8 : 7} className="p-10 text-center font-bold text-slate-400">لا توجد أصناف تطابق البحث والفلاتر. تُضاف الأصناف من شاشة المشتريات (المنتجات).</td></tr>
                    )}
                </tbody>
                {rows.length > 0 && (
                    <tfoot>
                        <tr className="bg-slate-50">
                            <td colSpan={5} className={`${voucherTdClass} text-left font-black text-brand-navy`}>إجمالي قيمة الأصناف المعروضة</td>
                            <td className={`${voucherTdClass} font-black tabular-nums text-brand-navy print:whitespace-normal`} dir="ltr">{money(rows.reduce((s, p) => s + qty(p) * inventoryUnitCost(p), 0))}</td>
                            <td colSpan={withActions ? 2 : 1} className={voucherTdClass} />
                        </tr>
                    </tfoot>
                )}
            </table>
        </div>
    );

    const shell = (title: string, children: React.ReactNode) => (
        <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
            <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><Package size={17} className="text-brand-teal" /> {title}</h1>
                <div className="hidden max-w-[420px] flex-1 sm:block">
                    <input title="بحث المخزون" type="text" placeholder="بحث بالصنف أو رقم القطعة…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={voucherInputClass} />
                </div>
                {currentUser?.name && (
                    <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
                        <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-teal font-black text-white">{currentUser.name.trim().charAt(0) || 'م'}</span>
                        <span className="hidden sm:inline">{currentUser.name}</span>
                    </div>
                )}
            </header>
            <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3 print:block print:max-w-none print:p-0">{children}</div>
            <nav aria-label="تنقل المخزون" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                <button onClick={() => { setActiveTab('stock'); setPrintView(false); }} className={`min-h-12 flex-1 px-1 py-3 text-xs font-extrabold ${activeTab === 'stock' && !printView ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>المستودع (الأرصدة)</button>
                <button onClick={() => { setActiveTab('transactions'); setPrintView(false); }} className={`min-h-12 flex-1 px-1 py-3 text-xs font-extrabold ${activeTab === 'transactions' && !printView ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>سجل الحركات</button>
            </nav>
        </div>
    );

    if (printView) {
        return shell('طباعة تقرير المخزون', (
            <>
                <div className="no-print flex flex-wrap items-center gap-2">
                    <button title="رجوع للمخزون" onClick={() => setPrintView(false)} className={voucherBtnClass}><ArrowLeft size={15} /> رجوع للمخزون</button>
                    <span className="flex-1" />
                    <button title="طباعة تقرير المخزون" onClick={() => { void printDocument(); }} disabled={filteredProducts.length === 0} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
                    <ShareButton disabled={filteredProducts.length === 0} disabledTitle="لا توجد أصناف للطباعة" elementId="printable-area" fileName="تقرير_المخزون" documentTitle="تقرير المخزون" className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
                </div>
                <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className="jf-print-doc relative mx-auto w-full max-w-[980px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
                    <header className="flex items-center justify-between gap-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
                        <div>
                            <b className="text-[17px] font-black">جيلكو للمصاعد</b>
                            <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div>
                        </div>
                        <div className="text-left text-[11px] font-bold text-brand-navy-soft">التاريخ<br /><b dir="ltr" className="text-[13px] text-white">{riyadhDateString()}</b></div>
                    </header>
                    <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">تقرير المخزون</h2></div>
                    <p className="mb-3 text-center font-extrabold text-slate-600">
                        الأصناف المعروضة: {filteredProducts.length} · تحت حد الطلب المضبوط: {lowStockItems.length} · نافدة: {outOfStockItems.length} · سالبة: {negativeStockItems.length} · بلا حد طلب: {noReorderLimitItems.length}
                    </p>
                    {stockTable(filteredProducts, false)}
                    <div className="jf-keep mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600">
                        {['أمين المستودع', 'مراجعة', 'اعتماد'].map(s => <div key={s} className="border-t border-slate-400 pt-1.5">{s}</div>)}
                    </div>
                </div>
            </>
        ));
    }

    const tabBtn = (tab: 'stock' | 'transactions', label: string, icon: React.ReactNode) => (
        <button aria-pressed={activeTab === tab} onClick={() => setActiveTab(tab)}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded border px-3.5 py-1.5 font-extrabold transition sm:min-h-8 ${activeTab === tab ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
            {icon} {label}
        </button>
    );

    return shell('إدارة المخزون', (
        <>
            <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1.5">
                    {tabBtn('stock', 'المستودع (الأرصدة)', <Package size={15} />)}
                    {tabBtn('transactions', 'سجل الحركات', <History size={15} />)}
                </div>
                <span className="flex-1" />
                <button title={canAdjustStock ? 'إضافة صنف جديد للمخزون' : 'صلاحيتك للعرض فقط؛ الإضافة تتطلب صلاحية إجراء'} onClick={() => { setAddItemError(''); setAddItemId(`PRD-${Date.now()}`); setShowAddItem(true); }} disabled={!canAdjustStock} className={`${voucherBtnPrimaryClass} disabled:opacity-40`}>
                    <Plus size={15} /> إضافة صنف
                </button>
                <button title={!canAdjustStock ? 'صلاحيتك للعرض فقط؛ الحركة تتطلب صلاحية إجراء' : supplierProducts.length ? 'تسجيل حركة إدخال/صرف لصنف' : 'لا توجد أصناف بعد؛ أضف صنفًا أولًا'} onClick={openMovement} disabled={!canAdjustStock || supplierProducts.length === 0} className={`${voucherBtnClass} disabled:opacity-40`}>
                    <History size={15} /> حركة مخزون
                </button>
                <button title={filteredProducts.length ? 'طباعة تقرير المخزون' : 'لا توجد أصناف للطباعة'} onClick={() => setPrintView(true)} disabled={filteredProducts.length === 0} className={voucherBtnNavyClass}>
                    <Printer size={15} /> طباعة / PDF
                </button>
            </div>
            {!canAdjustStock && <p role="status" className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">صلاحيتك في المخزون للعرض فقط؛ التسوية تتطلب صلاحية إجراء.</p>}
            <p className="m-0 font-bold text-slate-600">تتبع مستويات المخزون وصرف المواد وتنظيم المستودع. التنبيه عند النزول إلى حد الطلب المضبوط لكل صنف؛ الصنف بلا حد لا ينبّه.</p>

            <VoucherStats items={[
                { label: 'إجمالي الأصناف', value: String(supplierProducts.length) },
                { label: 'قيمة المخزون بسعر الشراء', value: money(stockValue), tone: 'teal' },
                { label: 'أصناف تحت حد الطلب', value: String(lowStockItems.length), tone: 'red' },
                { label: 'أصناف نافدة / حركات هذا الشهر', value: `${outOfStockItems.length} / ${monthMoves}` },
            ]} />

            <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>الفلاتر</h2>
                <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
                    <div className="col-span-2 lg:col-span-1">
                        <label className={voucherLabelClass} htmlFor="inventory-search">بحث</label>
                        <div className="relative">
                            <Search className="absolute right-2 top-2.5 text-slate-400" size={16} />
                            <input id="inventory-search" title="بحث المخزون" type="text" placeholder="الصنف أو رقم القطعة…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={`${voucherInputClass} pr-8`} />
                        </div>
                    </div>
                    {activeTab === 'stock' ? (
                        <div>
                            <label className={voucherLabelClass} htmlFor="inventory-stock-filter">حالة الرصيد</label>
                            <select id="inventory-stock-filter" title="تصفية بحالة الرصيد" value={stockFilter} onChange={e => setStockFilter(e.target.value as typeof stockFilter)} className={voucherInputClass}>
                                <option value="all">الكل</option>
                                <option value="ok">متوفر (فوق حد الطلب)</option>
                                <option value="low">تحت حد الطلب المضبوط</option>
                                <option value="out">نافد (0)</option>
                                <option value="negative">رصيد سالب</option>
                            </select>
                        </div>
                    ) : (
                        <>
                            <div>
                                <label className={voucherLabelClass} htmlFor="inventory-type-filter">نوع الحركة</label>
                                <select id="inventory-type-filter" title="تصفية بنوع الحركة" value={typeFilter} onChange={e => setTypeFilter(e.target.value as typeof typeFilter)} className={voucherInputClass}>
                                    <option value="all">الكل</option>
                                    <option value="in">إدخال</option>
                                    <option value="out">صرف</option>
                                </select>
                            </div>
                            <div>
                                <label className={voucherLabelClass} htmlFor="inventory-source-filter">المصدر</label>
                                <select id="inventory-source-filter" title="تصفية بالمصدر" value={sourceFilter} onChange={e => setSourceFilter(e.target.value as typeof sourceFilter)} className={voucherInputClass}>
                                    <option value="all">الكل</option>
                                    <option value="purchase">فاتورة مشتريات</option>
                                    <option value="project">صرف لمشروع</option>
                                    <option value="manual">تعديل يدوي</option>
                                </select>
                            </div>
                        </>
                    )}
                </div>
                <p role="status" className="mb-0 mt-2 font-bold text-slate-500">
                    {activeTab === 'stock' ? `الأصناف المعروضة: ${filteredProducts.length} من ${supplierProducts.length}` : `الحركات المعروضة: ${filteredTransactions.length} من ${inventoryTransactions.length}`}
                </p>
            </section>

            <section className="overflow-hidden rounded-md border border-slate-300 bg-white">
                {activeTab === 'stock' ? <>{stockTable(pageSlice<any>(filteredProducts, listPage), true)}<ListPager total={filteredProducts.length} page={listPage} onPage={setListPage} /></> : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[820px] border-collapse text-right print:min-w-0 print:table-fixed">
                            <colgroup>{['30%','14%','12%','10%','14%','20%'].map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
                            <thead>
                                <tr>
                                    <th className={voucherThClass}>الصنف</th>
                                    <th className={voucherThClass}>التاريخ</th>
                                    <th className={voucherThClass}>الحركة</th>
                                    <th className={voucherThClass}>الكمية</th>
                                    <th className={voucherThClass}>المصدر</th>
                                    <th className={voucherThClass}>المرجع / الملاحظات</th>
                                </tr>
                            </thead>
                            <tbody>
                                {pageSlice<any>(filteredTransactions, listPage).map(trx => (
                                    <tr key={trx.id} className="hover:bg-[#f4f8f8]">
                                        <td className={`${voucherTdClass} whitespace-normal break-words font-black text-slate-900`}>{trx.productName}</td>
                                        <td className={`${voucherTdClass} tabular-nums text-slate-500`} dir="ltr">{trx.date}</td>
                                        <td className={voucherTdClass}>
                                            {trx.type === 'in' ? <VoucherBadge tone="in">إدخال</VoucherBadge> : <VoucherBadge tone="out">صرف</VoucherBadge>}
                                        </td>
                                        <td className={`${voucherTdClass} font-black tabular-nums ${trx.type === 'in' ? 'text-brand-teal-dark' : 'text-red-700'}`} dir="ltr">{trx.type === 'in' ? '+' : '-'}{trx.quantity}</td>
                                        <td className={voucherTdClass}>{sourceLabel(trx.referenceSource)}</td>
                                        <td className={`${voucherTdClass} whitespace-normal break-words font-bold text-slate-600`}>{trx.referenceName || trx.referenceId || trx.notes || '—'}</td>
                                    </tr>
                                ))}
                                {filteredTransactions.length === 0 && (
                                    <tr><td colSpan={6} className="p-10 text-center font-bold text-slate-400">لا توجد حركات مخزنية تطابق البحث والفلاتر.</td></tr>
                                )}
                            </tbody>
                        </table>
                        <ListPager total={filteredTransactions.length} page={listPage} onPage={setListPage} />
                    </div>
                )}
            </section>

            {showAddItem && (
                <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="inventory-add-title">
                    <div style={voucherFontStyle} className="flex max-h-[95dvh] w-full max-w-md flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] sm:rounded-md">
                        <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                            <h2 id="inventory-add-title" className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy"><Plus size={16} className="text-brand-teal" /> إضافة صنف للمخزون</h2>
                            <span className="flex-1" />
                            <button title="حفظ الصنف" onClick={handleAddItem} disabled={addItemSaving || !newItem.name.trim()} className={voucherBtnPrimaryClass}><Save size={15} /> {addItemSaving ? 'جارٍ الحفظ…' : 'حفظ الصنف'}</button>
                            <button title="إغلاق النافذة" onClick={() => !addItemSaving && setShowAddItem(false)} disabled={addItemSaving} className={voucherIconBtnClass}><X size={16} /></button>
                        </div>
                        <div className="grid gap-3 overflow-y-auto p-3">
                            {addItemError && <p role="alert" className="m-0 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 font-bold text-red-800">{addItemError}</p>}
                            <div><label className={voucherLabelClass} htmlFor="inventory-new-name">اسم الصنف *</label>
                                <input id="inventory-new-name" title="اسم الصنف" autoFocus value={newItem.name} onChange={e => setNewItem({ ...newItem, name: e.target.value })} className={voucherInputClass} placeholder="مثال: سكة T90" /></div>
                            <div className="grid grid-cols-2 gap-2">
                                <div><label className={voucherLabelClass} htmlFor="inventory-new-part">رقم القطعة (P/N)</label>
                                    <input id="inventory-new-part" title="رقم القطعة" dir="ltr" value={newItem.partNumber} onChange={e => setNewItem({ ...newItem, partNumber: e.target.value })} className={voucherInputClass} /></div>
                                <div><label className={voucherLabelClass} htmlFor="inventory-new-unit">الوحدة</label>
                                    <input id="inventory-new-unit" title="الوحدة" value={newItem.unit} onChange={e => setNewItem({ ...newItem, unit: e.target.value })} className={voucherInputClass} /></div>
                                <div><label className={voucherLabelClass} htmlFor="inventory-new-price">سعر الشراء (ر.س)</label>
                                    <input id="inventory-new-price" title="سعر الشراء" type="number" min="0" step="any" dir="ltr" value={newItem.purchasePrice} onChange={e => setNewItem({ ...newItem, purchasePrice: e.target.value })} className={voucherInputClass} /></div>
                                <div><label className={voucherLabelClass} htmlFor="inventory-new-opening">رصيد افتتاحي</label>
                                    <input id="inventory-new-opening" title="الرصيد الافتتاحي" type="number" min="0" step="any" dir="ltr" value={newItem.openingQuantity} onChange={e => setNewItem({ ...newItem, openingQuantity: e.target.value })} className={voucherInputClass} /></div>
                            </div>
                            <p className="m-0 text-xs font-bold text-slate-500">الرصيد الافتتاحي أكبر من صفر يُسجَّل حركة إدخال يدوية موثقة. ربط الصنف بمورد يبقى من المشتريات (المنتجات).</p>
                        </div>
                        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2">
                            <button title="إلغاء الإضافة" onClick={() => setShowAddItem(false)} disabled={addItemSaving} className={voucherBtnClass}>إلغاء</button>
                            <button title="حفظ الصنف" onClick={handleAddItem} disabled={addItemSaving || !newItem.name.trim()} className={voucherBtnPrimaryClass}><Save size={15} /> {addItemSaving ? 'جارٍ الحفظ…' : 'حفظ الصنف'}</button>
                        </div>
                    </div>
                </div>
            )}
            {isAdjusting && adjustProduct && (
                <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="inventory-adjust-title">
                    <div style={voucherFontStyle} className="flex max-h-[95dvh] w-full max-w-md flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] sm:rounded-md">
                        <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                            <h2 id="inventory-adjust-title" className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy">
                                {adjustType === 'in' ? <Plus size={16} className="text-brand-teal" /> : <Minus size={16} className="text-red-700" />}
                                {adjustType === 'in' ? 'إضافة رصيد (إدخال تسوية)' : 'سحب رصيد (صرف تسوية)'}
                            </h2>
                            <span className="flex-1" />
                            <button title="حفظ التسوية" onClick={handleAdjustStock} disabled={adjustSaving || adjustInvalid} className={voucherBtnPrimaryClass}>
                                <Save size={15} /> {adjustSaving ? 'جارٍ الحفظ…' : 'حفظ التسوية'}
                            </button>
                            <button title="إغلاق النافذة" onClick={closeAdjust} disabled={adjustSaving} className={voucherIconBtnClass}><X size={16} /></button>
                        </div>
                        <div className="grid gap-3 overflow-y-auto p-3">
                            <div>
                                <label className={voucherLabelClass} htmlFor="inventory-adjust-product">الصنف</label>
                                <select id="inventory-adjust-product" title="اختر الصنف" value={adjustProduct.id}
                                    onChange={e => { const p = supplierProducts.find(item => item.id === e.target.value); if (p) openAdjust(p, adjustType); }}
                                    className={voucherInputClass}>
                                    {supplierProducts.map(p => <option key={p.id} value={p.id}>{p.name} — الرصيد {qty(p)}</option>)}
                                </select>
                            </div>
                            <div className="flex gap-1.5" role="group" aria-label="نوع الحركة">
                                <button type="button" aria-pressed={adjustType === 'in'} onClick={() => setAdjustType('in')} className={adjustType === 'in' ? voucherBtnPrimaryClass : voucherBtnClass}><Plus size={15} /> إدخال</button>
                                <button type="button" aria-pressed={adjustType === 'out'} disabled={qty(adjustProduct) <= 0} title={qty(adjustProduct) <= 0 ? 'الرصيد صفر؛ لا صرف' : 'صرف من الرصيد'} onClick={() => setAdjustType('out')} className={`${adjustType === 'out' ? voucherBtnNavyClass : voucherBtnClass} disabled:opacity-40`}><Minus size={15} /> صرف</button>
                            </div>
                            <div className="flex items-center justify-between rounded border border-slate-300 bg-slate-50 px-3 py-2">
                                <span className="font-extrabold text-slate-600">الرصيد الحالي</span>
                                <b className="text-xl font-black tabular-nums text-brand-navy" dir="ltr">{qty(adjustProduct)}</b>
                            </div>
                            {adjustError && <p role="alert" className="m-0 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 font-bold text-red-800">{adjustError}</p>}
                            <div>
                                <label className={voucherLabelClass} htmlFor="inventory-adjust-qty">الكمية المراد {adjustType === 'in' ? 'إضافتها' : 'سحبها'}</label>
                                <input id="inventory-adjust-qty" title="كمية التسوية" type="number" min="0" step="any" autoFocus
                                    max={adjustType === 'out' ? qty(adjustProduct) : undefined}
                                    value={adjustQuantity || ''} onChange={e => { setAdjustQuantity(parseFloat(e.target.value) || 0); setAdjustError(''); }}
                                    className={`${voucherInputClass} text-center text-lg`} />
                                {adjustType === 'out' && adjustQuantity > qty(adjustProduct) && (
                                    <p role="alert" className="mb-0 mt-1 font-bold text-red-700">الكمية أكبر من الرصيد الحالي ({qty(adjustProduct)}).</p>
                                )}
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                    <label className={voucherLabelClass} htmlFor="inventory-reorder-level">حد الطلب (تنبيه عند النزول إليه)</label>
                                    <input id="inventory-reorder-level" title="حد الطلب" type="number" min="0" step="any"
                                        value={reorderLevel} onChange={e => setReorderLevel(parseFloat(e.target.value) || 0)}
                                        className={voucherInputClass} dir="ltr" />
                                </div>
                                <div>
                                    <label className={voucherLabelClass} htmlFor="inventory-reorder-qty">كمية الطلب المقترحة</label>
                                    <input id="inventory-reorder-qty" title="كمية الطلب" type="number" min="0" step="any"
                                        value={reorderQuantity || ''} onChange={e => setReorderQuantity(parseFloat(e.target.value) || 0)}
                                        className={voucherInputClass} dir="ltr" />
                                </div>
                            </div>
                            <div>
                                <label className={voucherLabelClass} htmlFor="inventory-adjust-notes">السبب المصنّف (إلزامي)</label>
                                <input id="inventory-adjust-notes" title="سبب التسوية" type="text" placeholder="مثال: تلف، جرد، تسوية…" value={adjustNotes} onChange={e => setAdjustNotes(e.target.value)} className={voucherInputClass} />
                            </div>
                            <div>
                                <label className={voucherLabelClass} htmlFor="inventory-adjust-serials">أرقام تسلسلية (اختياري، سطر لكل رقم)</label>
                                <textarea id="inventory-adjust-serials" title="الأرقام التسلسلية" placeholder="SN-001" value={adjustSerials} onChange={e => setAdjustSerials(e.target.value)} className={voucherInputClass} dir="ltr" />
                            </div>
                            {adjustQuantity > 0 && !adjustInvalid && (
                                <p className="m-0 text-center font-bold text-slate-600">
                                    الرصيد بعد العملية:{' '}
                                    <b className={`text-xl font-black tabular-nums ${adjustType === 'in' ? 'text-brand-teal-dark' : 'text-red-700'}`} dir="ltr">
                                        {adjustType === 'in' ? qty(adjustProduct) + adjustQuantity : qty(adjustProduct) - adjustQuantity}
                                    </b>
                                </p>
                            )}
                        </div>
                        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2">
                            <button title="إلغاء التسوية" onClick={closeAdjust} disabled={adjustSaving} className={voucherBtnClass}>إلغاء</button>
                            <button title="حفظ التسوية" onClick={handleAdjustStock} disabled={adjustSaving || adjustInvalid} className={voucherBtnPrimaryClass}>
                                <Save size={15} /> {adjustSaving ? 'جارٍ الحفظ…' : 'تأكيد العملية'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    ));
};
