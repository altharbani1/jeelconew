import React, { useRef, useState } from 'react';
import { ArrowRight, ClipboardList } from 'lucide-react';
import { Project, ProjectType } from '../../types';

type ContractOption = { id: string; number: string; clientName: string; siteName?: string; elevatorCount?: number };
type Person = { id: string; name: string };

export function ProjectCreateForm({ contracts, people, today, onSave, onBack }: {
    contracts: ContractOption[];
    people: Person[];
    today: string;
    onSave: (project: Project) => Promise<boolean>;
    onBack: () => void;
}) {
    const [contractId, setContractId] = useState('');
    const [clientName, setClientName] = useState('');
    const [siteName, setSiteName] = useState('');
    const [count, setCount] = useState(1);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const savingRef = useRef(false);
    const id = useRef('');
    const control = 'w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-jilco-600';

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (savingRef.current) return;
        const fields = new FormData(event.currentTarget);
        const name = String(fields.get('name') || '').trim();
        const startDate = String(fields.get('startDate') || '');
        const endDate = String(fields.get('endDate') || '');
        const manager = people.find(person => person.id === fields.get('manager'));
        if (!name || !clientName.trim() || !siteName.trim() || !manager || !startDate || !endDate || endDate < startDate) {
            setError('أكمل بيانات المشروع وحدد موعد تسليم في تاريخ البداية أو بعده.');
            return;
        }
        const contract = contracts.find(item => item.id === contractId);
        if (!id.current) id.current = 'PRJ-' + crypto.randomUUID();
        const project: Project = {
            id: id.current, name, clientName: clientName.trim(), siteName: siteName.trim(), elevatorCount: count,
            managerId: manager.id, managerName: manager.name, contractId: contract?.id, contractNumber: contract?.number,
            type: fields.get('template') === 'modernization' ? 'modernization' : 'residential',
            startDate, endDate, status: 'not_started', progress: 0, totalActualCost: 0,
            totalExpectedCost: Number(fields.get('budget')) || 0, notes: '',
            checklist: [
                { id: 'operation', title: 'توثيق نتيجة اختبارات التشغيل والسلامة', completed: false },
                { id: 'punch-list', title: 'إغلاق الملاحظات الحرجة', completed: false },
                { id: 'handover', title: 'إرفاق محضر التسليم الموقّع بصيغة PDF', completed: false }
            ],
            approvals: [{ id: 'handover', title: 'اعتماد التسليم', kind: 'delivery', status: 'pending' }]
        };
        savingRef.current = true;
        setSaving(true);
        setError('');
        try {
            if (!await onSave(project)) setError('تعذر حفظ المشروع وخطته. تحقق من الاتصال والصلاحيات ثم أعد المحاولة.');
        } catch {
            setError('تعذر تأكيد الحفظ. أعد المحاولة للتحقق من المشروع نفسه.');
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    return <section dir="rtl" className="min-h-0 flex-1 overflow-auto bg-slate-50 px-6 py-6">
        <div className="mx-auto max-w-4xl">
            <button type="button" onClick={onBack} disabled={saving} className="mb-5 inline-flex items-center gap-2 text-sm font-bold text-jilco-800"><ArrowRight size={16} aria-hidden="true" /> محفظة المشاريع</button>
            <h1 className="text-2xl font-black text-jilco-950">إنشاء مشروع</h1>
            <p className="mt-1 text-sm text-slate-600">حدد العقد والمسؤول والمواعيد لإعداد خطة التنفيذ.</p>
            <form className="mt-5 rounded-xl border border-slate-200 bg-white p-6" onSubmit={submit}>
                <fieldset disabled={saving} className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="space-y-1 text-sm font-bold md:col-span-2">العقد المرتبط <select className={control} value={contractId} onChange={event => {
                        setContractId(event.target.value);
                        const contract = contracts.find(item => item.id === event.target.value);
                        if (contract) {
                            setClientName(contract.clientName);
                            setSiteName(contract.siteName || '');
                            setCount(Math.max(1, Math.min(100, Math.trunc(contract.elevatorCount || 1))));
                        }
                    }}><option value="">بدون عقد مرتبط</option>{contracts.map(contract => <option key={contract.id} value={contract.id}>{contract.number} · {contract.clientName}</option>)}</select></label>
                    <label className="space-y-1 text-sm font-bold">اسم المشروع <input className={control} name="name" maxLength={140} required /></label>
                    <label className="space-y-1 text-sm font-bold">العميل <input className={control} value={clientName} onChange={event => setClientName(event.target.value)} maxLength={140} required /></label>
                    <label className="space-y-1 text-sm font-bold">الموقع <input className={control} value={siteName} onChange={event => setSiteName(event.target.value)} maxLength={180} required /></label>
                    <label className="space-y-1 text-sm font-bold">مدير المشروع <select className={control} name="manager" required><option value="">اختر المسؤول</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
                    <label className="space-y-1 text-sm font-bold">قالب التنفيذ <select className={control} name="template"><option value="residential">تركيب جديد</option><option value="modernization">تحديث مصعد قائم</option></select></label>
                    <label className="space-y-1 text-sm font-bold">عدد المصاعد <input className={control} type="number" value={count || ''} onChange={event => setCount(Number(event.target.value))} min={1} max={100} required /></label>
                    <label className="space-y-1 text-sm font-bold">تاريخ البداية <input className={control} type="date" name="startDate" defaultValue={today} required /></label>
                    <label className="space-y-1 text-sm font-bold">موعد التسليم المستهدف <input className={control} type="date" name="endDate" required /></label>
                    <label className="space-y-1 text-sm font-bold">الميزانية التقديرية (ر.س) <input className={control} type="number" name="budget" min={0} step="0.01" /></label>
                </fieldset>
                {error && <p className="mt-4 text-sm font-bold text-red-800" role="alert">{error}</p>}
                <div className="mt-6 flex gap-3 border-t border-slate-200 pt-4">
                    <button className="inline-flex items-center gap-2 rounded-md bg-jilco-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60" disabled={saving}><ClipboardList size={16} aria-hidden="true" /> {saving ? 'جارٍ حفظ الخطة…' : 'إنشاء المشروع وخطته'}</button>
                    <button type="button" onClick={onBack} disabled={saving} className="rounded-md border border-slate-300 px-4 py-2.5 text-sm font-bold">إلغاء</button>
                </div>
            </form>
        </div>
    </section>;
}
