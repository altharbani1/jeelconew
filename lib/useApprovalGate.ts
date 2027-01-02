// A-05/A-13: source screens enforce the same approval limit,
// separation-of-duties and decision register as the manager inbox,
// instead of bypassing them with a direct approve button.
import { useAuth } from '../contexts/AuthContext.tsx';
import { useManager } from '../contexts/ManagerContext.tsx';
import {
  APPROVALS_COLLECTION, buildApprovalRecord, canApproveAmount,
  documentFingerprint, unwrapRecord,
} from './managerDashboard.mjs';
import { approvalDecisionCheck } from './governance.mjs';

export function useApprovalGate() {
  const { currentUser } = useAuth();
  const { approvalSettings, saveManagerRecord } = useManager();
  const settings = (approvalSettings || []).map(unwrapRecord)
    .find((row: any) => row.id === 'default') || {};

  // Returns an Arabic error string, or '' when the decision may proceed.
  const checkApproval = (amount: number, createdBy = ''): string => {
    if (!currentUser) return 'سجّل الدخول أولًا.';
    return approvalDecisionCheck({
      role: currentUser.role, amount, settings,
      actorId: currentUser.id, createdBy, canApproveAmount,
    });
  };

  // Writes the immutable decision register row after a successful
  // transition, with the document fingerprint (same as the inbox).
  const recordApproval = async (item: {
    documentType: string; documentId: string; title: string;
    amount: number; record?: any; requestedById?: string;
  }, decision: 'approved' | 'rejected' = 'approved', reason = ''): Promise<boolean> => {
    if (!currentUser) return false;
    const record = buildApprovalRecord({
      documentType: item.documentType, documentId: item.documentId,
      title: item.title, amount: item.amount,
      fingerprint: item.record ? documentFingerprint(item.record) : '',
      requestedBy: '', requestedById: item.requestedById || '',
      requestedAt: item.record?.createdAt || item.record?.date || '',
    }, decision, { id: currentUser.id, name: currentUser.name, role: currentUser.role }, reason);
    return saveManagerRecord(APPROVALS_COLLECTION, record.id, record);
  };

  return { checkApproval, recordApproval, approvalSettings: settings };
}
