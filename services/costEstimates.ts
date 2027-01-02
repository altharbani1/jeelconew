import { supabase } from './supabaseClient';
import { fetchAllRangePages } from '../lib/syncGuards.mjs';

export interface CostEstimateRecord {
  id: string;
  title: string;
  status: 'draft' | 'final';
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SaveCostEstimateInput {
  id?: string;
  title: string;
  status?: 'draft' | 'final';
  data: Record<string, unknown>;
  expectedUpdatedAt?: string | null;
}

interface CostEstimateRow {
  id: string;
  title: string;
  status: 'draft' | 'final';
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

const fromRow = (row: CostEstimateRow): CostEstimateRecord => ({
  id: row.id,
  title: row.title,
  status: row.status,
  data: row.data,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export async function listCostEstimates(): Promise<CostEstimateRecord[]> {
  const data = await fetchAllRangePages(async (from, to) => {
    const { data, error } = await supabase
      .from('calculator_estimates')
      .select('id,title,status,data,created_at,updated_at')
      .order('updated_at', { ascending: false }).order('id', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return data || [];
  });
  return (data as CostEstimateRow[]).map(fromRow);
}

export async function saveCostEstimate(input: SaveCostEstimateInput): Promise<CostEstimateRecord> {
  if (!input.title.trim()) throw new Error('عنوان الحسبة مطلوب.');
  if (!input.data || Array.isArray(input.data) || typeof input.data !== 'object') {
    throw new Error('بيانات الحسبة غير صالحة.');
  }
  if (input.id && !input.expectedUpdatedAt) {
    throw new Error('حدّث الحسبة قبل تعديلها؛ نسخة الحفظ غير معروفة.');
  }
  const { data, error } = await supabase.rpc('save_calculator_estimate', {
    p_id: input.id || null,
    p_title: input.title.trim(),
    p_status: input.status || 'draft',
    p_data: input.data,
    p_expected_updated_at: input.expectedUpdatedAt || null,
  });
  if (error) throw error;
  return fromRow(data as CostEstimateRow);
}

export async function deleteCostEstimate(id: string, expectedUpdatedAt: string): Promise<void> {
  if (!id || !expectedUpdatedAt) throw new Error('حدّث الحسبة قبل حذفها.');
  const { error } = await supabase.rpc('delete_calculator_estimate', {
    p_id: id,
    p_expected_updated_at: expectedUpdatedAt,
  });
  if (error) throw error;
}
