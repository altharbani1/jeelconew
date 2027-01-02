import React, { useRef, useState } from 'react';
import { PackageMinus } from 'lucide-react';
import { useInventory } from '../../contexts/InventoryContext';
import { supabase } from '../../services/supabaseClient';
import type { InventoryTransaction, Project, SupplierProduct } from '../../types';

export function ProjectMaterials({ project }: { project: Project }) {
    const { supplierProducts, setSupplierProducts, setInventoryTransactions } = useInventory();
    const [productId, setProductId] = useState('');
    const [quantity, setQuantity] = useState('');
    const [note, setNote] = useState('');
    const [pending, setPending] = useState(false);
    const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
    const request = useRef<{ id: string; fingerprint: string } | undefined>(undefined);
    const busy = useRef(false);
    const product = supplierProducts.find(item => item.id === productId);

    const issue = async (event: React.FormEvent) => {
        event.preventDefault();
        if (busy.current || !product || Number(quantity) <= 0) return;
        const fingerprint = JSON.stringify([productId, quantity, note]);
        if (request.current?.fingerprint !== fingerprint) {
            request.current = { id: 'INV-TRX-PRJ-' + crypto.randomUUID(), fingerprint };
        }
        busy.current = true;
        setPending(true);
        setFeedback(undefined);
        try {
            const { data, error } = await supabase.rpc('issue_project_material', {
                p_project_id: project.id, p_product_id: product.id, p_quantity: Number(quantity),
                p_note: note.trim(), p_transaction_id: request.current.id
            });
            if (error || !data?.product || !data?.transaction) throw error || new Error('Missing inventory result');
            const updatedProduct = data.product as SupplierProduct;
            const transaction = data.transaction as InventoryTransaction;
            setSupplierProducts(previous => previous.map(item => item.id === updatedProduct.id ? updatedProduct : item));
            setInventoryTransactions(previous => [transaction, ...previous.filter(item => item.id !== transaction.id)]);
            request.current = undefined;
            setProductId('');
            setQuantity('');
            setNote('');
            setFeedback({ error: false, text: 'تم صرف المواد وتسجيل تكلفتها للمشروع.' });
        } catch (error) {
            console.error('Project inventory issue failed', error);
            setFeedback({ error: true, text: 'تعذر تأكيد الصرف. راجع الكمية المتاحة والصلاحيات، ثم أعد المحاولة.' });
        } finally {
            busy.current = false;
            setPending(false);
        }
    };

    return <details className="relative">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-brand-navy"><PackageMinus size={16} aria-hidden="true" /> صرف مواد</summary>
        <form onSubmit={issue} className="relative z-20 mt-2 w-full max-w-sm sm:absolute sm:start-0 sm:w-72 space-y-3 rounded-md border border-slate-200 bg-white p-4 shadow-lg">
            <label className="block text-sm font-bold">الصنف
                <select required disabled={pending} value={productId} onChange={event => setProductId(event.target.value)} className="mt-1 w-full rounded border border-slate-300 p-2">
                    <option value="">اختر صنفًا</option>
                    {supplierProducts.filter(item => (item.currentQuantity || 0) > 0).map(item => <option key={item.id} value={item.id}>{item.name} · المتاح {item.currentQuantity}</option>)}
                </select>
            </label>
            <label className="block text-sm font-bold">الكمية <input className="mt-1 w-full rounded border border-slate-300 p-2" required type="number" min="0.001" step="any" max={product?.currentQuantity} disabled={pending} value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
            <label className="block text-sm font-bold">ملاحظة <input className="mt-1 w-full rounded border border-slate-300 p-2" maxLength={250} disabled={pending} value={note} onChange={event => setNote(event.target.value)} /></label>
            <button disabled={pending || !product} className="rounded-md bg-brand-teal px-3 py-2 text-sm font-bold text-white disabled:opacity-60">{pending ? 'جارٍ الصرف…' : 'تأكيد الصرف'}</button>
            {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-sm text-red-800' : 'text-sm text-emerald-800'}>{feedback.text}</p>}
        </form>
    </details>;
}
