import { fieldText, type Job } from './fieldWork';

export const stages = {
  assigned: ['مسند','Assigned','تفویض شدہ'],
  in_progress: ['قيد التنفيذ','In progress','کام جاری ہے'],
  review: ['بانتظار المراجعة الهندسية','Engineering review','انجینئر کے جائزے کا انتظار'],
  correction: ['مطلوب تصحيح','Correction required','اصلاح درکار ہے'],
  approved: ['معتمد','Approved','منظور شدہ'],
  completed: ['مكتمل','Completed','مکمل'],
};
export const priorities = {
  low: ['منخفضة','Low','کم'],
  medium: ['متوسطة','Medium','درمیانی'],
  high: ['عالية','High','زیادہ'],
  critical: ['حرجة','Critical','انتہائی اہم'],
};
export const locales = ['ar-SA-u-ca-gregory-nu-latn','en-GB','ur-PK'];
export const statusLabel = (job: Job, lang: number) =>
  (Object.hasOwn(stages,job.status) ? stages[job.status as keyof typeof stages] : stages.assigned)[lang];
export const priorityLabel = (job: Job, lang: number) =>
  (Object.hasOwn(priorities,job.priority) ? priorities[job.priority as keyof typeof priorities] : ['غير محددة','Unspecified','غیر متعین'])[lang];
export const jobNumber = (job: Job, lang: number) =>
  fieldText(job.number) || ['بدون رقم','No reference','نمبر دستیاب نہیں'][lang];
export function appointment(job: Job, lang: number) {
  const day = job.date?.slice(0,10);
  const date = new Date(day + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== day)
    return ['لم يُحدد الموعد','Not scheduled','وقت مقرر نہیں'][lang];
  const time = job.time?.match(/^([01]\d|2[0-3]):[0-5]\d/)?.[0];
  return [date.toLocaleDateString(locales[lang],{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}), time].filter(Boolean).join(' · ');
}
