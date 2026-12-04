import type { Attachment, Project } from '../types';
import { supabase } from './supabaseClient';

const extensions: Record<string, string> = {
    'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp'
};
const bucket = () => supabase.storage.from('project-documents');

export async function uploadProjectDocument(companyId: string, project: Project, file: File, date: string,
    save: (patch: Partial<Project>) => Promise<boolean>) {
    const extension = extensions[file.type];
    if (!extension || file.size === 0 || file.size > 10 * 1024 * 1024) return false;
    const id = crypto.randomUUID();
    const storagePath = [companyId, project.id, id + '.' + extension].join('/');
    const { error } = await bucket().upload(storagePath, file, { contentType: file.type });
    if (error) return false;
    const document: Attachment = { id, name: file.name, storagePath, url: '', type: extension === 'pdf' ? 'pdf' : 'image', date };
    // The object can safely remain private if the metadata write fails. A network
    // failure may arrive after the database has committed the new document.
    return save({ attachments: [...(project.attachments || []), document] });
}

export async function openProjectDocument(attachment: Attachment): Promise<void> {
    if (!attachment.storagePath) {
        try {
            const link = new URL(attachment.url);
            if (link.protocol === 'https:' || link.protocol === 'http:') {
                window.open(link.href, '_blank', 'noopener,noreferrer');
                return;
            }
        } catch { /* Invalid legacy URL. */ }
        window.alert('رابط الوثيقة غير متاح.');
        return;
    }
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
        window.alert('اسمح بفتح نافذة جديدة لعرض الوثيقة.');
        return;
    }
    tab.opener = null;
    try {
        const { data, error } = await bucket().createSignedUrl(attachment.storagePath, 120);
        if (error || !data?.signedUrl) throw error || new Error('Missing document URL');
        tab.location.replace(data.signedUrl);
    } catch {
        tab.close();
        window.alert('تعذر فتح الوثيقة. تحقق من صلاحية الوصول وحاول مجددًا.');
    }
}
