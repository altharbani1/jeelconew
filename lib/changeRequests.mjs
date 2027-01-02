// Manager change requests: pure helpers shared by the UI and node tests.
// Server rules live in migration 20270102150000_change_requests.sql.

export const CHANGE_REQUEST_FIELD_LABELS = {
  title: 'عنوان العقد',
  total_value: 'إجمالي قيمة العقد شامل الضريبة',
  value_before_tax: 'القيمة قبل الضريبة',
  tax_amount: 'مبلغ الضريبة',
  location: 'الموقع',
  second_party_name: 'اسم الطرف الثاني',
  expected_delivery_date: 'تاريخ التسليم المتوقع',
  duration_months: 'المدة بالأشهر',
  internal_notes: 'ملاحظات داخلية',
  total: 'إجمالي الفاتورة',
  discount_amount: 'مبلغ الخصم',
  due_date: 'تاريخ الاستحقاق',
  notes: 'ملاحظات',
  customer_name: 'اسم العميل',
};

export const changeRequestAgeHours = (request, now = Date.now()) => {
  const at = Date.parse(request?.requested_at || '');
  return Number.isFinite(at) ? Math.max(0, (now - at) / 3600000) : 0;
};

export const isChangeRequestOverdue = (request, now = Date.now()) =>
  request?.status === 'pending' && changeRequestAgeHours(request, now) > 24;

// Pending first (oldest first), then the rest newest first.
export const sortChangeRequests = (requests, now = Date.now()) =>
  [...(requests || [])].sort((a, b) => {
    const aPending = a.status === 'pending';
    const bPending = b.status === 'pending';
    if (aPending !== bPending) return aPending ? -1 : 1;
    const at = Date.parse(a.requested_at || '') || 0;
    const bt = Date.parse(b.requested_at || '') || 0;
    return aPending ? at - bt : bt - at;
  });

export const summarizeChangeRequests = (requests, now = Date.now()) => {
  const rows = requests || [];
  const weekAgo = now - 7 * 24 * 3600000;
  const decidedThisWeek = rows.filter(r =>
    r.decided_at && Date.parse(r.decided_at) >= weekAgo);
  return {
    pending: rows.filter(r => r.status === 'pending').length,
    overdue: rows.filter(r => isChangeRequestOverdue(r, now)).length,
    approvedThisWeek: decidedThisWeek.filter(r => r.status === 'executed').length,
    rejectedThisWeek: decidedThisWeek.filter(r => r.status === 'rejected').length,
  };
};

// Before/after rows for the proposed change, in a stable field order.
export const changeRequestDiffRows = request => {
  const proposed = request?.proposed_changes || {};
  const before = request?.before_snapshot || {};
  return Object.keys(CHANGE_REQUEST_FIELD_LABELS)
    .filter(field => field in proposed)
    .map(field => ({
      field,
      label: CHANGE_REQUEST_FIELD_LABELS[field],
      before: before[field] ?? null,
      after: proposed[field] ?? null,
    }));
};

export const CHANGE_REQUEST_STATUS_LABELS = {
  pending: 'بانتظار موافقة المدير',
  executed: 'وُوفق ونُفّذ',
  rejected: 'رُفض',
  restored: 'استرجع المستند',
  approved: 'وُوفق',
};
