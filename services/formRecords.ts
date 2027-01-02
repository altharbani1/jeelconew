import { supabase } from './supabaseClient';
import { fetchAllRangePages } from '../lib/syncGuards.mjs';

export type FormType = 'elevator-survey' | 'handover' | 'readiness' | 'maintenance' | 'delivery';
export type FormStatus = 'draft' | 'approved';

export interface FormRecord {
  id: string;
  formType: FormType;
  title: string;
  data: Record<string, unknown>;
  status: FormStatus;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

type FormRow = {
  id: string;
  form_type: FormType;
  title: string;
  data: Record<string, unknown>;
  status: FormStatus;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
};

const fromRow = (row: FormRow): FormRecord => ({
  id: row.id,
  formType: row.form_type,
  title: row.title,
  data: row.data,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by,
  updatedBy: row.updated_by,
});

export async function listFormRecords(): Promise<FormRecord[]> {
  const data = await fetchAllRangePages(async (from, to) => {
    const { data, error } = await supabase.from('form_records')
      .select('id,form_type,title,data,status,created_at,updated_at,created_by,updated_by')
      .order('updated_at', { ascending: false }).order('id', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return data || [];
  });
  return (data as FormRow[]).map(fromRow);
}

export async function saveFormRecord(input: {
  id?: string;
  formType: FormType;
  title: string;
  data: Record<string, unknown>;
  status?: FormStatus;
  expectedUpdatedAt?: string;
}): Promise<FormRecord> {
  const { data, error } = await supabase.rpc('save_form_record', {
    p_id: input.id ?? null,
    p_form_type: input.formType,
    p_title: input.title,
    p_data: input.data,
    p_status: input.status ?? 'draft',
    p_expected_updated_at: input.expectedUpdatedAt ?? null,
  });
  if (error) throw error;
  return fromRow(data as FormRow);
}

export async function deleteFormRecord(id: string): Promise<void> {
  const { data, error } = await supabase.from('form_records')
    .delete().eq('id', id).eq('status', 'draft').select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('لم تُحذف المسودة. قد تكون اعتُمدت أو حُذفت من جلسة أخرى. حدّث الأرشيف.');
}
