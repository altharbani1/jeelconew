import { supabase } from '../services/supabaseClient';

export type Answer = { result: string; measure: string; notes: string };
export type Report = {
  id: string; visit: string; employee: string; asset: string; items: string[];
  started: string; finished: string; answers: Answer[]; evidence: string;
  number?: string; assetName?: string; engineerName?: string; ticket?: boolean; correction?: string; corrected_at?: string; completed?: string;
  faults?: string; notes?: string; performed?: string; condition?: 'working'|'limited'|'stopped';
  critical: boolean; remedy?: string; approved?: string; engineer?: string;
};
export type Job = {
  id: string; visit: boolean; date: string; time: string; location: string;
  number: string; customer: string; project: string; building: string; assetNumber: string;
  assetType: string; instructions: string; phone: string; assignedAt: string; correction: string;
  status: 'assigned'|'in_progress'|'review'|'correction'|'approved'|'completed';
  priority: 'low'|'medium'|'high'|'critical';
  asset: string; description: string; report?: Report;
};
export type Work = {
  technicianName: string; logo?: string; jobs: Job[]; linked: boolean; items: string[]; reviewer: boolean; reports: Report[];
  users?: { id: string; name: string; role: string; status: 'active' | 'inactive'; employee?: string; linked: boolean }[];
};
// Decode entity tokens in isolation. Never parse customer text as markup.
export function fieldText(value: unknown): string {
  if (typeof value !== 'string') return '';
  let text = value;
  for (let i=0; i<3 && text.includes('&'); i++) {
    text = text.replace(/&(?:#(?:x[\da-f]+|\d+)|[a-z]+);/gi, token => {
      const decoder = document.createElement('textarea');
      decoder.innerHTML = token;
      return decoder.value;
    });
  }
  text = text.replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|\b[\da-f]{32}\b/gi,'')
    .replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
  return /^(null|undefined|nan|\[object Object\]|(?:asset|visit|employee|contract|ticket|usr|emp)[:_-]\S+)$/i.test(text) ? '' : text;
}

export async function fieldWork(action = 'list', payload: object = {}): Promise<Work> {
  const { data, error } = await supabase.rpc('field_work', { action, payload });
  if (error) throw error;
  if (action === 'list' && Array.isArray(data.jobs)) {
    data.technicianName = fieldText(data.technicianName);
    for (const job of data.jobs) {
      for (const key of ['number','customer','project','building','location','asset','assetNumber','assetType',
        'instructions','phone','description','correction','date','time','assignedAt']) job[key] = fieldText(job[key]);
      if (job.report) {
        job.report.items = job.report.items.map(fieldText);
        for (const key of ['notes','faults','performed','correction','remedy']) job.report[key] = fieldText(job.report[key]);
      }
    }
  }
  return data;
}
export const proof = () => supabase.storage.from('visit-proof');

export function encode(canvas: HTMLCanvasElement, type = 'image/png') {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('Image')), type, 0.82));
}
export async function photograph(file: File) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  canvas.width = bitmap.width * scale;
  canvas.height = bitmap.height * scale;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return encode(canvas, 'image/jpeg');
}
