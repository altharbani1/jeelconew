import React, { useRef, useState } from 'react';
import type { Project } from '../../types';

export function ProjectDetailsEditor({ project, people, onSave, onDelete }: {
    project: Project;
    people: { id: string; name: string }[];
    onSave: (patch: Partial<Project>) => Promise<boolean>;
    onDelete: () => Promise<string | null>;
}) {
    const [open, setOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const lock = useRef(false);
    const control = 'mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
    const save = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (lock.current) return;
        const fields = new FormData(event.currentTarget);
        const name = String(fields.get('name') || '').trim();
        const clientName = String(fields.get('clientName') || '').trim();
        const siteName = String(fields.get('siteName') || '').trim();
        const startDate = String(fields.get('startDate') || '');
        const endDate = String(fields.get('endDate') || '');
        const budget = Number(fields.get('budget'));
        const elevatorCount = Number(fields.get('elevatorCount'));
        const manager = people.find(person => person.id === fields.get('managerId'));
        if (!name || !clientName || !siteName || !startDate || !endDate || endDate < startDate
            || !Number.isFinite(budget) || budget < 0 || !Number.isInteger(elevatorCount)
            || elevatorCount < 1 || elevatorCount > 100 || !manager) {
            setError('راجع البيانات والتواريخ والميزانية وعدد المصاعد والمسؤول.');
            return;
        }
        lock.current = true;
        setPending(true);
        setError('');
        try {
            const saved = await onSave({ name, clientName, siteName, startDate, endDate,
                totalExpectedCost: budget, elevatorCount, managerId: manager.id, managerName: manager.name });
            if (saved) setOpen(false);
            else setError('تعذر تأكيد الحفظ. بقيت بياناتك هنا لإعادة المحاولة.');
        } catch {
            setError('تعذر حفظ البيانات. حاول مجدداً.');
        } finally {
            lock.current = false;
            setPending(false);
        }
    };
    const remove = async () => {
        if (lock.current || !window.confirm('حذف المشروع ومراحله نهائياً؟ يُسمح فقط بمشروع لم يبدأ ولا يرتبط بعقد أو سجلات مالية أو مواد أو مستندات.')) return;
        lock.current = true;
        setPending(true);
        setError('');
        try { setError(await onDelete() || ''); }
        catch { setError('تعذر حذف المشروع. حاول مجدداً.'); }
        finally { lock.current = false; setPending(false); }
    };
    return <div className="mb-4">
        <div className="flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={() => setOpen(value => !value)} className="rounded-md border bg-white px-3 py-2 text-sm font-bold">تعديل بيانات المشروع</button>
            {project.status === 'not_started' && <button type="button" disabled={pending} onClick={() => void remove()} className="rounded-md border border-red-200 bg-white px-3 py-2 text-sm font-bold text-red-800">{pending ? 'جارٍ التنفيذ…' : 'حذف المشروع'}</button>}
        </div>
        {open && <form onSubmit={save} className="mt-3 rounded-lg border bg-white p-4">
            <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-sm font-bold">اسم المشروع<input name="name" defaultValue={project.name} maxLength={140} required className={control} /></label>
                <label className="text-sm font-bold">العميل<input name="clientName" defaultValue={project.clientName} maxLength={140} required className={control} /></label>
                <label className="text-sm font-bold">الموقع<input name="siteName" defaultValue={project.siteName} maxLength={180} required className={control} /></label>
                <label className="text-sm font-bold">مدير المشروع<select name="managerId" defaultValue={project.managerId || ''} required className={control}><option value="">اختر المسؤول</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
                <label className="text-sm font-bold">البداية<input name="startDate" type="date" defaultValue={project.startDate} required className={control} /></label>
                <label className="text-sm font-bold">التسليم المستهدف<input name="endDate" type="date" defaultValue={project.endDate} required className={control} /></label>
                <label className="text-sm font-bold">الميزانية التقديرية<input name="budget" type="number" min={0} step="0.01" defaultValue={project.totalExpectedCost} required className={control} /></label>
                <label className="text-sm font-bold">عدد المصاعد<input name="elevatorCount" type="number" min={1} max={100} step={1} defaultValue={project.elevatorCount || 1} required className={control} /></label>
            </fieldset>
            <button disabled={pending} className="mt-4 rounded-md bg-jilco-900 px-4 py-2 text-sm font-bold text-white">{pending ? 'جارٍ الحفظ…' : 'حفظ البيانات'}</button>
        </form>}
        {error && <p role="alert" className="mt-2 text-sm font-bold text-red-800">{error}</p>}
    </div>;
}
