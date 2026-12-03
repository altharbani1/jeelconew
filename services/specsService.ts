import { supabase } from './supabaseClient';
import { SpecsDatabase } from '../types';

export interface SpecsSnapshot { recordId: string; raw: unknown; }

export async function loadSpecsSnapshot(companyId: string): Promise<SpecsSnapshot | null> {
    const recordId = 'singleton_specs:' + companyId;
    const { data, error } = await supabase.from('jilco_realtime_data').select('record_id,data')
        .eq('collection', 'jilco_specs_db').eq('company_id', companyId)
        .in('record_id', [recordId, 'singleton_specs']);
    if (error) throw error;
    const row = data?.find(item => item.record_id === recordId) ?? data?.[0];
    return row ? { recordId: row.record_id, raw: row.data } : null;
}

export async function saveSpecsSnapshot(companyId: string, snapshot: SpecsSnapshot | null, data: SpecsDatabase): Promise<SpecsSnapshot> {
    const recordId = snapshot?.recordId ?? 'singleton_specs:' + companyId;
    const payload = { collection: 'jilco_specs_db', record_id: recordId, company_id: companyId, data, updated_at: new Date().toISOString() };
    if (!snapshot) {
        const { error } = await supabase.from('jilco_realtime_data').insert(payload);
        if (error) throw error;
    } else {
        const { data: saved, error } = await supabase.from('jilco_realtime_data').update(payload)
            .eq('collection', 'jilco_specs_db').eq('record_id', recordId).eq('company_id', companyId)
            .eq('data', JSON.stringify(snapshot.raw)).select('record_id').maybeSingle();
        if (error) throw error;
        if (!saved) throw new Error('تغيرت المواصفات في جلسة أخرى. حدّث البيانات ثم أعد تطبيق تعديلاتك.');
    }
    return { recordId, raw: data };
}
