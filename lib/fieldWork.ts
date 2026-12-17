import { supabase } from '../services/supabaseClient';

export type Answer = { result: string; measure: string; notes: string };
export type Report = {
  id: string; visit: string; employee: string; asset: string; items: string[];
  started: string; finished: string; answers: Answer[]; evidence: string;
  critical: boolean; remedy?: string; approved?: string; engineer?: string;
};
export type Job = {
  id: string; visit: boolean; date: string; time: string; location: string;
  asset: string; description: string; report?: Report;
};
export type Work = {
  jobs: Job[]; linked: boolean; items: string[]; reviewer: boolean; reports: Report[];
  users?: { id: string; name: string; role: string; status: 'active' | 'inactive'; employee?: string; linked: boolean }[];
};
export async function fieldWork(action = 'list', payload: object = {}): Promise<Work> {
  const { data, error } = await supabase.rpc('field_work', { action, payload });
  if (error) throw error;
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
