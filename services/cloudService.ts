
import { supabase } from './supabaseClient';
import LZString from 'lz-string';
import { fetchAllKeysetPages, RecordConflictError, isRecordConflict } from '../lib/syncGuards.mjs';
import { encryptBackup, decryptBackup, isEncryptedBackup, sha256Hex } from '../lib/backupCrypto.mjs';
import { configForSave, resolveAssetValue, storagePathFromValue } from '../lib/companyAssets.mjs';

export { RecordConflictError, isRecordConflict };

// القائمة الشاملة لجميع مفاتيح التخزين
const STORAGE_KEYS = [
  'jilco_quote_data',
  'jilco_invoices_archive',
  'jilco_tax_notes',
  'jilco_receipts_archive',
  'jilco_contracts_archive',
  'jilco_customers',
  'jilco_projects',
  'jilco_phases',
  'jilco_specs_db',
  'jilco_suppliers',
  'jilco_supplier_products',
  'jilco_purchase_invoices',
  'jilco_supplier_payments',
  'jilco_warranties_archive',
  'jilco_hr_employees',
  'jilco_hr_commissions',
  'jilco_smart_elevators',
  'jilco_documents',
  'jilco_claims_archive',
  'jilco_expenses_archive',
  'jilco_calculator_prices_v6',
  'jilco_bank_accounts',
  'jilco_approvals',
  'jilco_approval_settings'
];

// مفاتيح الصور (نستثنيها من النسخة الاحتياطية النصية)
const IMAGE_KEYS = ['jilco_logo', 'jilco_stamp'];

const BUCKET = 'jilco-assets';

// Tenant-scoped collections are always read/written with the current company.
// Maintenance records used to fall through to the legacy global store, which
// made them harder to isolate and allowed cross-company reads if a caller
// queried the collection directly.
const isHRCollection = (collection: string) => collection.startsWith('jilco_hr_') ||
  ['subcontractors', 'subcontracts', 'jilco_projects', 'jilco_phases', 'jilco_expenses_archive',
    'jilco_tax_notes', 'jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings',
    'jilco_maintenance_contracts', 'jilco_maintenance_tickets',
    'jilco_maintenance_visits', 'jilco_maintenance_appointments',
    'jilco_maintenance_ticket_events', 'jilco_maintenance_part_usages', 'jilco_maintenance_assets'].includes(collection);

async function getCurrentCompanyId(): Promise<string> {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) throw authError || new Error('Authentication required');

  const { data, error } = await supabase
    .from('app_users')
    .select('company_id')
    .eq('id', authData.user.id)
    .single();
  if (error || !data?.company_id) throw error || new Error('User has no company');
  return data.company_id;
}

// Keyset-page a relational table by its uuid primary key so lists never
// truncate silently at the PostgREST row cap (1000). Order is stable and
// unique; fetchAllKeysetPages aborts rather than looping or cutting.
async function loadTablePaged(table: string, select = '*', apply?: (query: any) => any) {
  return fetchAllKeysetPages(async (cursor: string | undefined, pageSize: number) => {
    let query = supabase.from(table).select(select).order('id', { ascending: true }).limit(pageSize);
    if (apply) query = apply(query);
    if (cursor !== undefined) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }, { cursorOf: (row: any) => row.id });
}

// Page a legacy generic collection (migration tools) without truncation.
async function loadLegacyCollection(collection: string) {
  return fetchAllKeysetPages(async (cursor: string | undefined, pageSize: number) => {
    let query = supabase.from('jilco_realtime_data').select('record_id, data')
      .eq('collection', collection).order('record_id', { ascending: true }).limit(pageSize);
    if (cursor !== undefined) query = query.gt('record_id', cursor);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }, { cursorOf: (row: any) => row.record_id });
}

const normalizeReceiptRecord = (recordId: string, record: any) => {
  const d = record?.data && typeof record.data === 'object' ? record.data : record;
  return {
    legacy_id: record?.id || d?.number || recordId,
    number: d?.number || recordId,
    date: d?.date || null,
    received_from: d?.receivedFrom || '',
    amount: Number(d?.amount) || 0,
    amount_in_words: d?.amountInWords || '',
    payment_method: d?.paymentMethod || 'transfer',
    bank_name: d?.bankName || null,
    check_number: d?.checkNumber || null,
    for_reason: d?.forReason || '',
    attachments: Array.isArray(d?.attachments) ? d.attachments : [],
    invoice_number: d?.invoiceId || null,
    customer_legacy_id: d?.customerId || null,
    allocations: Array.isArray(d?.allocations) ? d.allocations : [],
    cheque_status: d?.chequeStatus || null,
    cheque_due_date: d?.chequeDueDate || null,
    cheque_cleared_date: d?.chequeClearedDate || null
  };
};

async function saveReceiptWithInvoiceRecalculation(recordId: string, record: any) {
  try {
    const normalized = normalizeReceiptRecord(recordId, record);
    const bankAccountId = record?.bankAccountId || record?.data?.bankAccountId || null;
    // Payment method must fit the linked account: cash into a cash box,
    // transfer/check/card into a bank account. Checked before saving so a
    // mismatch never leaves a saved-but-unlinked receipt behind.
    if (bankAccountId) {
      const { data: accountRows, error: accountError } = await supabase
        .from('jilco_realtime_data').select('data')
        .eq('collection', 'jilco_bank_accounts').eq('record_id', bankAccountId).limit(1);
      if (!accountError) {
        const account = accountRows?.[0]?.data;
        if (!account) throw new Error('حساب الإيداع غير موجود. اختر حسابًا آخر.');
        const method = normalized.payment_method;
        const accountType = account.type || 'bank';
        if ((method === 'cash' && accountType !== 'cash')
          || (method !== 'cash' && accountType === 'cash')) {
          throw new Error(method === 'cash'
            ? 'سند نقدي يجب ربطه بصندوق نقدي لا بحساب بنكي.'
            : 'طريقة الدفع غير النقدية يجب ربطها بحساب بنكي لا بصندوق نقدي.');
        }
      }
    }
    // Atomic path: receipt save + invoice recalculation + bank link in one
    // database transaction (migration 20270102110000). Until that migration
    // is applied the RPC is missing and we fall back to the two-step save.
    const atomic = await supabase.rpc('save_receipt_with_bank_account', {
      p_receipt: normalized,
      p_bank_account_id: bankAccountId
    });
    if (!atomic.error) {
      return { success: true, invoices: Array.isArray(atomic.data) ? atomic.data : [] };
    }
    const missingRpc = atomic.error.code === 'PGRST202' || atomic.error.code === '42883'
      || /save_receipt_with_bank_account/.test(atomic.error.message || '');
    if (!missingRpc) throw atomic.error;
    const { data, error } = await supabase.rpc('save_receipt_with_invoice_recalculation', {
      p_receipt: normalized
    });
    if (error) throw error;
    const { error: linkError } = await supabase.from('receipts')
      .update({ bank_account_id: bankAccountId })
      .eq('legacy_id', normalized.legacy_id);
    if (linkError) throw linkError;
    return { success: true, invoices: Array.isArray(data) ? data : [] };
  } catch (error) {
    console.error(`Atomic receipt save failed for ${recordId}:`, error);
    return { success: false, invoices: [] };
  }
}

async function deleteReceiptWithInvoiceRecalculation(recordId: string) {
  try {
    const { data, error } = await supabase.rpc('delete_receipt_with_invoice_recalculation', {
      p_receipt_legacy_id: recordId
    });
    if (error) throw error;
    return { success: true, invoices: Array.isArray(data) ? data : [] };
  } catch (error) {
    console.error(`Atomic receipt delete failed for ${recordId}:`, error);
    return { success: false, invoices: [] };
  }
}

const normalizeInvoiceRecord = (recordId: string, record: any) => {
  const d = record?.data && typeof record.data === 'object' ? record.data : record;
  const items = Array.isArray(d?.items) ? d.items : [];
  const itemsTotal = items.reduce((sum: number, item: any) => sum + (Number(item?.total) || 0), 0);
  const discount = Math.max(0, Number(d?.discountAmount) || 0);
  const grandTotal = Number(d?.grandTotal);
  const total = d?.grandTotal !== undefined && d?.grandTotal !== null && Number.isFinite(grandTotal)
    ? Math.max(0, grandTotal)
    : Math.max(0, itemsTotal - discount) * (d?.isTaxInclusive === false ? 1.15 : 1);
  return {
    legacy_id: record?.id || d?.id || d?.number || recordId,
    number: d?.number || recordId,
    date: d?.date || null,
    due_date: d?.dueDate || null,
    customer_name: d?.customerName || '',
    customer_vat_number: d?.customerVatNumber || null,
    customer_legacy_id: d?.customerId || null,
    quote_legacy_id: d?.quoteId || null,
    quote_ref: d?.quoteRef || null,
    project_legacy_id: d?.projectId || null,
    project_name: d?.projectName || null,
    items,
    total,
    discount_amount: discount,
    is_tax_inclusive: d?.isTaxInclusive !== false,
    invoice_type: d?.type || d?.invoiceType || 'standard',
    supply_date: d?.supplyDate || null,
    po_ref: d?.poRef || null,
    notes: d?.notes || null,
    customer_address: d?.customerAddress || null,
    customer_phone: d?.customerPhone || null,
    issued_at: d?.issuedAt || null,
    qr_text: d?.qrText || null
  };
};

async function saveInvoiceRecord(recordId: string, record: any) {
  try {
    const { data, error } = await supabase.rpc('save_invoice_record', {
      p_invoice: normalizeInvoiceRecord(recordId, record)
    });
    if (error) throw error;
    if (!data || typeof data !== 'object') throw new Error('The invoice save returned no updated totals');
    // The RPC writes the invoice together with its quote/project links and
    // document fields atomically; no follow-up update (the issued-invoice
    // guard would reject it and report a saved invoice as failed).
    return { success: true, invoice: data };
  } catch (error) {
    console.error(`Invoice save failed for ${recordId}:`, error);
    return { success: false, invoice: null };
  }
}

// ========== مساعد: مفتاح النسخة الاحتياطية حسب المستخدم ==========
const getBackupKey = (username?: string) =>
  username ? `backup_${username}` : 'backup_default';


// Optimistic-locking write for relational tables (customers/contracts):
// conditional update on the loaded updated_at, insert-only for new records.
async function relationalVersionedWrite(table: string, payload: any, legacyId: string, collection: string,
  expectedVersion?: string | null, onVersion?: (version: string) => void): Promise<{ error: any }> {
  if (expectedVersion === null) {
    const { data, error } = await supabase.from(table).insert(payload).select('updated_at');
    if (error?.code === '23505') throw new RecordConflictError(collection, legacyId);
    if (error) return { error };
    if (data?.[0]?.updated_at) {
      onVersion?.(data[0].updated_at);
      return { error: null };
    }
    // Insert succeeded but returned no row (e.g. RLS hides the returning
    // row): without the fresh version the next save would look like a
    // conflict, so fetch it explicitly instead of succeeding silently.
    let fetchedVersion: string | null = null;
    try {
      fetchedVersion = await cloudService.getRecordVersion(collection, legacyId);
    } catch (fetchError) {
      console.error(`Inserted ${collection}/${legacyId} but could not fetch its version:`, fetchError);
    }
    if (!fetchedVersion) {
      throw new Error('تم حفظ السجل لكن تعذر جلب نسخته الحالية؛ حدّث الصفحة قبل إعادة الحفظ.');
    }
    onVersion?.(fetchedVersion);
    return { error: null };
  }
  if (typeof expectedVersion === 'string') {
    const { data, error } = await supabase.from(table).update(payload)
      .eq('legacy_id', legacyId).eq('updated_at', expectedVersion).select('updated_at');
    if (error) return { error };
    if (!data?.length) throw new RecordConflictError(collection, legacyId);
    if (data[0]?.updated_at) onVersion?.(data[0].updated_at);
    return { error: null };
  }
  // B-14: unconditional upsert is no longer allowed; callers must hold a
  // loaded version (string) or declare the record new (null).
  throw new RecordConflictError(collection, legacyId);
}

// Keys a backup restore may write back to this device (B-04 allowlist).
export const BACKUP_RESTORE_KEYS = new Set([
  'jilco_quote_data', 'jilco_invoices_archive', 'jilco_tax_notes',
  'jilco_receipts_archive', 'jilco_contracts_archive', 'jilco_customers',
  'jilco_projects', 'jilco_phases', 'jilco_specs_db', 'jilco_suppliers',
  'jilco_supplier_products', 'jilco_purchase_invoices',
  'jilco_supplier_payments', 'jilco_warranties_archive',
  'jilco_hr_employees', 'jilco_hr_commissions', 'jilco_smart_elevators',
  'jilco_documents', 'jilco_claims_archive', 'jilco_expenses_archive',
  'jilco_calculator_prices_v6', 'jilco_bank_accounts', 'jilco_approvals',
  'jilco_approval_settings',
]);

export const cloudService = {
  getCurrentCompanyId,

  async loadCompanyConfig() {
    const companyId = await getCurrentCompanyId();
    const { data, error } = await supabase
      .from('jilco_realtime_data')
      .select('record_id, data')
      .eq('collection', 'jilco_config_db')
      .eq('company_id', companyId);
    if (error) throw error;

    const scopedRecord = (data || []).find((row: any) => row.record_id === `singleton_config:${companyId}`);
    const legacyRecord = (data || []).find((row: any) => row.record_id === 'singleton_config');
    const config = scopedRecord?.data || legacyRecord?.data || null;
    return config ? await cloudService.resolveConfigImages(config) : null;
  },

  async saveCompanyConfig(configData: any) {
    try {
      const companyId = await getCurrentCompanyId();
      // Persist durable storage references, never expiring signed URLs.
      configData = configForSave(configData, companyId);
      const recordId = `singleton_config:${companyId}`;
      // B-14: conditional write on the loaded version; a stale tab can
      // no longer overwrite a newer company profile silently.
      const { data: existing, error: readError } = await supabase
        .from('jilco_realtime_data')
        .select('updated_at')
        .eq('collection', 'jilco_config_db')
        .eq('company_id', companyId)
        .eq('record_id', recordId)
        .maybeSingle();
      if (readError) throw readError;
      if (!existing) {
        const { error } = await supabase.from('jilco_realtime_data').insert({
          collection: 'jilco_config_db', record_id: recordId,
          company_id: companyId, data: configData,
        });
        if (error) throw error;
        return true;
      }
      const { data: updated, error } = await supabase
        .from('jilco_realtime_data')
        .update({ data: configData })
        .eq('collection', 'jilco_config_db')
        .eq('company_id', companyId)
        .eq('record_id', recordId)
        .eq('updated_at', existing.updated_at)
        .select('record_id');
      if (error) throw error;
      if (!updated?.length) {
        console.error('Company config changed in another session; reload before saving.');
        return false;
      }
      return true;
    } catch (error) {
      console.error('Company config save failed:', error);
      return false;
    }
  },

  // Current optimistic-lock version of a record (for direct callers that
  // do not hold a loaded version, e.g. explicit migration tools).
  async getRecordVersion(collection: string, recordId: string): Promise<string | null> {
    const tableMap: Record<string, string> = {
      jilco_customers: 'customers', jilco_quotes_archive: 'quotes',
      jilco_contracts_archive: 'contracts', jilco_invoices_archive: 'invoices',
      jilco_receipts_archive: 'receipts',
    };
    const table = tableMap[collection];
    if (table) {
      const { data, error } = await supabase.from(table)
        .select('updated_at').eq('legacy_id', recordId).maybeSingle();
      if (error) throw error;
      return data?.updated_at || null;
    }
    const companyId = await getCurrentCompanyId();
    const { data, error } = await supabase.from('jilco_realtime_data')
      .select('updated_at').eq('company_id', companyId)
      .eq('collection', collection).eq('record_id', recordId).maybeSingle();
    if (error) throw error;
    return data?.updated_at || null;
  },

  async saveRecordWithCurrentVersion(collection: string, recordId: string, dataObj: any) {
    const version = await cloudService.getRecordVersion(collection, recordId);
    return cloudService.saveRecord(collection, recordId, dataObj, undefined, undefined, version);
  },

  async dispatchStaff(): Promise<string[]> {
    const { data, error } = await supabase.rpc('maintenance_dispatch_staff');
    if (error || !Array.isArray(data)) throw new Error('تعذر التحقق من حسابات الفنيين');
    return data;
  },

  async maintenanceChanges(ids: string[]) {
    const { data, error } = await supabase.from('jilco_realtime_data')
      .select('collection,record_id,data').eq('company_id', await getCurrentCompanyId())
      .in('collection', ['jilco_maintenance_tickets', 'jilco_maintenance_visits', 'jilco_maintenance_ticket_events'])
      .in('record_id', ids);
    if (error) throw error;
    return data;
  },

  async saveMaintenanceWorkLink(kind: 'ticket' | 'visit', record: unknown, expectedLink: string | null, requestId: string): Promise<void> {
    const { error } = await supabase.rpc('save_maintenance_work_link', {
      p_kind: kind, p_record: record, p_expected_link: expectedLink, p_request_id: requestId
    }).abortSignal(AbortSignal.timeout(20000));
    if (error) throw new Error(error.message);
  },

  async reconcileMaintenanceVisit(id: string, expected: unknown, replacement: unknown): Promise<void> {
    const { error } = await supabase.rpc('reconcile_maintenance_visit', {
      p_id: id, p_expected: expected, p_replacement: replacement
    }).abortSignal(AbortSignal.timeout(20000));
    if (error) throw error;
  },

  async reserveMaintenanceNumber(year: number, draftId: string): Promise<string> {
    const { data, error } = await supabase.rpc('reserve_maintenance_number_for_draft', { p_year: year, p_draft_id: draftId }).abortSignal(AbortSignal.timeout(20000));
    if (error) throw error;
    if (typeof data !== 'string' || !/^MC-\d{2}-\d{5,}$/.test(data)) throw new Error('Invalid maintenance contract number');
    return data;
  },

  async reserveWarrantyNumber(year: number): Promise<string> {
    const { data, error } = await supabase.rpc('reserve_warranty_number', { p_year: year });
    if (error) throw error;
    if (typeof data !== 'string' || !/^WR-\d{2}-\d{4,}$/.test(data)) {
      throw new Error('Invalid warranty certificate number');
    }
    return data;
  },

  async reserveInvoiceNumber(year: number): Promise<string> {
    const { data, error } = await supabase.rpc('reserve_invoice_number', { p_year: year });
    if (error) throw error;
    if (typeof data !== 'string' || !new RegExp(`^INV-${year}-\\d{3,}$`).test(data)) {
      throw new Error('The server returned an invalid invoice number');
    }
    return data;
  },

  // A-11: server-side document number reservation (migration
  // 20270102140000). Returns null until that migration is applied, so
  // screens keep their local max-sequence fallback meanwhile.
  async reserveDocumentNumber(kind: string, year: number, draftId?: string): Promise<string | null> {
    const { data, error } = await supabase.rpc('reserve_document_number', {
      p_kind: kind, p_year: year, p_draft_id: draftId || null,
    });
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883'
        || /reserve_document_number/.test(error.message || '')) return null;
      throw error;
    }
    return typeof data === 'string' && data ? data : null;
  },

  async reserveExistingInvoiceNumber(legacyId: string, number: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('reserve_existing_invoice_number', {
      p_legacy_id: legacyId,
      p_number: number
    });
    if (error) throw error;
    return data === true;
  },

  async saveReceiptWithInvoiceRecalculation(recordId: string, record: any) {
    return saveReceiptWithInvoiceRecalculation(recordId, record);
  },

  async saveInvoiceRecord(recordId: string, record: any) {
    return saveInvoiceRecord(recordId, record);
  },

  async voidInvoiceRecord(recordId: string, reason: string): Promise<boolean> {
    try {
      const { data, error } = await supabase.rpc('void_invoice_record', {
        p_legacy_id: recordId,
        p_reason: reason
      });
      if (error) throw error;
      return data === true;
    } catch (error) {
      console.error('Failed to void invoice:', error);
      return false;
    }
  },

  async deleteReceiptWithInvoiceRecalculation(recordId: string) {
    return deleteReceiptWithInvoiceRecalculation(recordId);
  },

  // 1. اختبار الاتصال
  async testConnection() {
    try {
      const { error } = await supabase.from('jilco_backups').select('key').limit(1);
      return !error;
    } catch (e) {
      return false;
    }
  },

  // 2. تهيئة (الجدول يُنشأ عبر Supabase Dashboard)
  async initDb() {
    return true;
  },

  // 3. جمع البيانات المحلية (بدون الصور)
  getLocalData() {
    const data: Record<string, any> = {};
    STORAGE_KEYS.forEach(key => {
      const val = localStorage.getItem(key);
      if (val) data[key] = val;
    });
    return data;
  },

  // 4. نسخة احتياطية مُصدّرة ومشفرة (مدير الشركة فقط، B-04).
  // كل إنشاء يضيف إصدارًا جديدًا غير قابل للتعديل؛ تُحفظ آخر 10 نسخ.
  async uploadData(data: any, passphrase: string) {
    const companyId = await getCurrentCompanyId();
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) throw new Error('Authentication required');
    const jsonData = JSON.stringify(data);
    const encrypted = await encryptBackup(jsonData, passphrase);
    const version = Date.now();
    const { error } = await supabase.from('jilco_backups').insert({
      key: `company_${companyId}`,
      data: encrypted,
      owner_id: authData.user.id,
      created_by: authData.user.id,
      company_id: companyId,
      kind: 'local_snapshot',
      checksum: await sha256Hex(jsonData),
      size_bytes: new Blob([encrypted]).size,
      encrypted: true,
      version,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    await supabase.rpc('prune_company_backups', { p_keep: 10 });
    await supabase.rpc('log_activity', {
      p_action: 'backup_created', p_module: 'النسخ الاحتياطي',
      p_details: `إصدار ${version}`, p_entity_ref: String(version),
    });
    return true;
  },

  // 5. استرجاع أحدث نسخة (مدير الشركة فقط) وفك تشفيرها محليًا.
  async downloadData(passphrase: string) {
    const companyId = await getCurrentCompanyId();
    const { data, error } = await supabase
      .from('jilco_backups')
      .select('data, checksum, encrypted, version')
      .eq('company_id', companyId)
      .eq('key', `company_${companyId}`)
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    let raw = data.data;
    if (typeof raw === 'string' && (data.encrypted || isEncryptedBackup(raw))) {
      raw = await decryptBackup(raw, passphrase);
    } else if (typeof raw === 'string') {
      const decompressed = LZString.decompressFromUTF16(raw);
      if (decompressed) raw = decompressed;
    }
    if (data.checksum && typeof raw === 'string'
        && await sha256Hex(raw) !== data.checksum) {
      throw new Error('بصمة النسخة الاحتياطية غير مطابقة؛ لم تُستعد أي بيانات.');
    }
    await supabase.rpc('log_activity', {
      p_action: 'backup_restored', p_module: 'النسخ الاحتياطي',
      p_details: `إصدار ${data.version}`, p_entity_ref: String(data.version),
    });
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  },

  // 6. معلومات أحدث نسخة احتياطية
  async getBackupInfo() {
    try {
      const companyId = await getCurrentCompanyId();
      const { data, error } = await supabase
        .from('jilco_backups')
        .select('updated_at, size_bytes, version, encrypted')
        .eq('company_id', companyId)
        .eq('key', `company_${companyId}`)
        .order('version', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error || !data) return { exists: false };
      return { exists: true, updatedAt: data.updated_at, sizeBytes: data.size_bytes || 0, version: data.version, encrypted: data.encrypted };
    } catch (e) {
      return { error: true, exists: false };
    }
  },

  // ========== Supabase Storage للصور (حاوية خاصة، روابط موقعة B-11) ==========

  // 7. رفع صورة داخل مجلد الشركة وإرجاع رابط موقّع مؤقت
  async uploadImage(base64Data: string, filename: string): Promise<string | null> {
    try {
      const base64 = base64Data.split(',')[1] || base64Data;
      const mimeMatch = base64Data.match(/data:([^;]+);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/png';
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime)) return null;
      const byteChars = atob(base64);
      if (byteChars.length > 5 * 1024 * 1024) return null;
      const byteArr = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteArr[i] = byteChars.charCodeAt(i);
      const blob = new Blob([byteArr], { type: mime });
      const ext = mime.split('/')[1] || 'png';
      const companyId = await getCurrentCompanyId();
      const safeName = filename.replace(/[^A-Za-z0-9_-]/g, '-');
      const path = `${companyId}/${safeName}_${Date.now()}.${ext}`;
      const { error } = await supabase.storage
        .from(BUCKET)
        .upload(path, blob, { upsert: false, contentType: mime });
      if (error) throw error;
      return await cloudService.getImageUrl(path);
    } catch (e) {
      console.error('Image Upload Error:', e);
      return null;
    }
  },

  // 8. رابط موقّع (24 ساعة) لصورة في الحاوية الخاصة
  async getImageUrl(path: string): Promise<string | null> {
    try {
      const objectPath = cloudService.storagePathFromUrl(path) || path;
      const { data, error } = await supabase.storage
        .from(BUCKET)
        .createSignedUrl(objectPath, 24 * 60 * 60);
      if (error) {
        // Log the signing failure only; never the path or any URL.
        console.error('Image signing failed:', error.message || error);
        return null;
      }
      if (!data?.signedUrl) {
        console.error('Image signing failed: no signed URL returned');
        return null;
      }
      return data.signedUrl;
    } catch (error: any) {
      console.error('Image signing failed:', error?.message || error);
      return null;
    }
  },

  storagePathFromUrl(value: unknown): string | null {
    return storagePathFromValue(value);
  },

  // Refresh signed URLs for logo/stamp stored in company config. Stored
  // values may be durable `storage:` references, legacy signed/public
  // URLs (possibly expired, possibly naming a pre-company-folder root
  // object) or inline base64. When signing fails the field becomes null
  // (clean absence in prints, no broken image) and `<field>Ref` keeps
  // the durable reference so saving never erases it.
  async resolveConfigImages(config: any) {
    if (!config || typeof config !== 'object') return config;
    const resolved = { ...config };
    let companyId: string | null = null;
    try { companyId = await getCurrentCompanyId(); } catch { /* sign as-is */ }
    for (const field of ['logo', 'stamp']) {
      const value = resolved[field] || resolved[`${field}Ref`] || null;
      if (!value) continue;
      // Each field resolves independently: a signing failure for one
      // (e.g. the stamp) must not take the other (the logo) down with it.
      try {
        const { url, ref } = await resolveAssetValue(value, companyId,
          path => cloudService.getImageUrl(path));
        resolved[field] = url;
        if (ref && ref !== url) resolved[`${field}Ref`] = ref;
        else delete resolved[`${field}Ref`];
      } catch (error: any) {
        console.error(`Config image resolve failed for ${field}:`, error?.message || error);
        resolved[field] = null;
        if (!resolved[`${field}Ref`] && typeof value === 'string' && value.startsWith('storage:')) {
          resolved[`${field}Ref`] = value;
        }
      }
    }
    return resolved;
  },

  // ==========================================
  // 🌟 NEW REAL-TIME DOCUMENT STORE METHODS
  // ==========================================

  // 9. الاستماع للتغييرات الحية على مجموعة معينة (Subscribe)
  subscribeToCollection(collection: string, onUpdate: (payload: any) => void) {
    if (collection === 'jilco_customers') {
      const channel = supabase.channel(`realtime_customers`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'customers' }, (payload: any) => {
           let mappedPayload: any = { eventType: payload.eventType };
           if (payload.new && payload.new.legacy_id) {
               mappedPayload.new = {
                   record_id: payload.new.legacy_id,
                   data: {
                       id: payload.new.legacy_id,
                       fullName: payload.new.full_name,
                       phone: payload.new.phone,
                       email: payload.new.email,
                       address: payload.new.address,
                       type: payload.new.type,
                       status: payload.new.status,
                       vatNumber: payload.new.vat_number,
                       nationalId: payload.new.national_id,
                       followUpDate: payload.new.follow_up_date,
                       followUpOwner: payload.new.follow_up_owner,
                       lastContactDate: payload.new.last_contact_date,
                       notes: payload.new.notes,
                       createdAt: payload.new.created_at
                   }
               };
           }
           if (payload.old) mappedPayload.old = { record_id: payload.old.legacy_id || payload.old.id };
           onUpdate(mappedPayload);
        })
        .subscribe();
      return () => { supabase.removeChannel(channel); };
    }

    if (collection === 'jilco_quotes_archive') {
      // For now we only listen to main quotes table updates, mapping sub-tables would be complex for realtime
      const channel = supabase.channel(`realtime_quotes`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'quotes' }, async (payload: any) => {
            if (payload.eventType === 'DELETE' && payload.old) {
                onUpdate({ eventType: 'DELETE', old: { record_id: payload.old.legacy_id || payload.old.id } });
            } else if (payload.new && payload.new.legacy_id) {
                try {
                    const quoteAll = await cloudService.loadCollection('jilco_quotes_archive', payload.new.legacy_id);
                    const fullQuoteData = quoteAll?.find((q:any) => q.record_id === payload.new.legacy_id);
                    if (fullQuoteData) {
                        onUpdate({ eventType: payload.eventType, new: fullQuoteData });
                    }
                } catch { /* keep current state; load failure is not an empty archive */ }
            }
        }).subscribe();
      return () => { supabase.removeChannel(channel); };
    }

    if (collection === 'jilco_contracts_archive' || collection === 'jilco_invoices_archive' || collection === 'jilco_receipts_archive') {
        const tableMap: any = {
            'jilco_contracts_archive': 'contracts',
            'jilco_invoices_archive': 'invoices',
            'jilco_receipts_archive': 'receipts'
        };
        const tableName = tableMap[collection];
        const channel = supabase.channel(`realtime_${tableName}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: tableName }, async (payload: any) => {
                if (payload.eventType === 'DELETE' && payload.old) {
                    onUpdate({ eventType: 'DELETE', old: { record_id: payload.old.legacy_id || payload.old.id } });
                } else if (payload.new && payload.new.legacy_id) {
                    try {
                        const allData = await cloudService.loadCollection(collection);
                        const record = allData?.find((q:any) => q.record_id === payload.new.legacy_id);
                        if (record) onUpdate({ eventType: payload.eventType, new: record });
                    } catch { /* keep current state on reload failure */ }
                }
            }).subscribe();
        return () => { supabase.removeChannel(channel); };
    }

    const channel = supabase.channel(`realtime_${collection}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'jilco_realtime_data', filter: `collection=eq.${collection}` },
        (payload) => onUpdate(payload)
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  // 10. تحميل مجموعة كاملة (مثل: جميع عروض الأسعار)
  async loadCollection(collection: string, quoteLegacyId?: string, maintenanceCompany?: Promise<string>) {
    try {
      if (collection === 'jilco_customers') {
        const data = await loadTablePaged('customers');
        return (data || []).map((row: any) => ({
          record_id: row.legacy_id || row.id,
          data: {
            id: row.legacy_id || row.id,
            fullName: row.full_name,
            phone: row.phone,
            email: row.email,
            address: row.address,
            type: row.type,
            status: row.status,
            vatNumber: row.vat_number,
            nationalId: row.national_id,
            followUpDate: row.follow_up_date,
            followUpOwner: row.follow_up_owner,
            companyName: row.company_name || (Array.isArray(row.notes) ? row.notes.find((n:any)=>n?.__customerMeta)?.__customerMeta?.companyName : '') || '',
            nationalAddressShort: row.national_address_short || (Array.isArray(row.notes) ? row.notes.find((n:any)=>n?.__customerMeta)?.__customerMeta?.nationalAddressShort : '') || '',
            primaryContactName: row.primary_contact_name || (Array.isArray(row.notes) ? row.notes.find((n:any)=>n?.__customerMeta)?.__customerMeta?.primaryContactName : '') || '',
            contacts: Array.isArray(row.contacts) && row.contacts.length ? row.contacts : (Array.isArray(row.notes) ? (row.notes.find((n:any)=>n?.__customerMeta)?.__customerMeta?.contacts || []) : []),
            lastContactDate: row.last_contact_date,
            notes: Array.isArray(row.notes) ? row.notes.filter((n:any)=>!n?.__customerMeta) : row.notes,
            createdAt: row.created_at
          },
          updated_at: row.updated_at || null
        }));
      }

      if (collection === 'jilco_quotes_archive') {
         const quotes = quoteLegacyId
           ? await (async () => {
               const { data, error } = await supabase.from('quotes')
                 .select('*, quote_items(*), quote_specs(*)').eq('legacy_id', quoteLegacyId);
               if (error) throw error;
               return data || [];
             })()
           : await loadTablePaged('quotes', '*, quote_items(*), quote_specs(*)');
         return (quotes || []).map((row: any) => {
             const gallery = row.gallery_images && typeof row.gallery_images === 'object' ? row.gallery_images : {};
             const meta = gallery.__quoteMeta && typeof gallery.__quoteMeta === 'object' ? gallery.__quoteMeta : {};
             const { __quoteMeta, ...galleryImages } = gallery;
             return {
             record_id: row.legacy_id || row.id,
             updated_at: row.updated_at || null,
             data: {
                 ...row,
                 // The original record id must win over the database row id:
                 // spreading the row after it replaced the legacy id, so an
                 // edit after reload looked like a new quote and collided
                 // with the unique quote-number index on save.
                 id: row.legacy_id || row.id,
                 details: {
                     ...meta,
                     number: row.number,
                     date: row.date,
                     customerName: row.customer_name,
                     customerAddress: row.customer_address,
                     projectName: row.project_name,
                     validity: row.validity,
                     taxRate: Number(row.tax_rate),
                     warrantyInstallation: row.warranty_installation,
                     warrantyMotor: row.warranty_motor,
                     paymentTerms: row.payment_terms || [],
                     termsAndConditions: row.terms_and_conditions,
                     features: row.features || [],
                     handoverAndWarranty: row.handover_and_warranty,
                     firstPartyObligations: row.first_party_obligations,
                     secondPartyObligations: row.second_party_obligations,
                     worksDuration: row.works_duration,
                     showGallery: row.show_gallery,
                     galleryImages,
                     customerId: row.customer_legacy_id || meta.customerId,
                     status: row.status || meta.status || 'draft',
                     validityDays: row.validity_days ?? meta.validityDays,
                     expiryDate: row.expiry_date || meta.expiryDate,
                     version: row.version ?? meta.version ?? 1,
                     parentQuoteId: row.parent_legacy_id || meta.parentQuoteId,
                     history: Array.isArray(row.history) && row.history.length ? row.history : (meta.history || []),
                     convertedInvoiceNumber: row.converted_invoice_number || meta.convertedInvoiceNumber,
                     convertedContractNumber: row.converted_contract_number || meta.convertedContractNumber,
                     customerVatNumber: row.customer_vat_number || meta.customerVatNumber,
                     customerPhone: row.customer_phone || meta.customerPhone,
                     sentAt: meta.sentAt, acceptedAt: meta.acceptedAt, rejectedAt: meta.rejectedAt,
                     discountApproved: meta.discountApproved === true,
                     discountApprovedAt: meta.discountApprovedAt, discountApprovedBy: meta.discountApprovedBy
                 },
                 items: (row.quote_items || []).map((item: any) => {
                     const quantity = Number(item.quantity) || 0;
                     const unitPrice = Number(item.unit_price) || 0;
                     const total = Number(item.total) || 0;
                     return {
                     id: item.legacy_id || item.id,
                     description: item.description,
                     details: item.details,
                     quantity,
                     unit: item.unit || undefined,
                     unitPrice,
                     // Pre-migration rows have no discount column; the stored
                     // net total still reveals the line discount exactly.
                     discount: item.discount != null ? Number(item.discount) : Math.max(0, Math.round((quantity * unitPrice - total) * 100) / 100),
                     total
                     };
                 }),
                 techSpecs: row.quote_specs && row.quote_specs.length > 0 ? {
                     elevatorType: row.quote_specs[0].elevator_type || '',
                     capacity: row.quote_specs[0].capacity || '',
                     speed: row.quote_specs[0].speed || '',
                     stops: row.quote_specs[0].stops || '',
                     driveType: row.quote_specs[0].drive_type || '',
                     controlSystem: row.quote_specs[0].control_system || '',
                     powerSupply: row.quote_specs[0].power_supply || '',
                     cabin: row.quote_specs[0].cabin || '',
                     doors: row.quote_specs[0].doors || '',
                     externalDoors: row.quote_specs[0].external_doors || '',
                     machineRoom: row.quote_specs[0].machine_room || '',
                     rails: row.quote_specs[0].rails || '',
                     ropes: row.quote_specs[0].ropes || '',
                     safety: row.quote_specs[0].safety || '',
                     emergency: row.quote_specs[0].emergency || ''
                 } : {}
             }
             };
         });
      }

      const phase3Collections: any = {
          'jilco_contracts_archive': {
              table: 'contracts',
              mapFn: (row: any) => {
                 const rawSpecs = row.technical_specs && typeof row.technical_specs === 'object' ? row.technical_specs : {};
                 // Pre-migration fallback: lifecycle fields ride in __contractMeta.
                 const meta = rawSpecs.__contractMeta && typeof rawSpecs.__contractMeta === 'object' ? rawSpecs.__contractMeta : {};
                 const { __contractMeta, ...specs } = rawSpecs;
                 const contractData = {
                     ...meta,
                     id: row.legacy_id || row.id,
                     number: row.number, date: row.date, firstPartyName: row.first_party_name,
                     secondPartyName: row.second_party_name, secondPartyId: row.second_party_id,
                     location: row.location, totalValue: Number(row.total_value), elevatorType: row.elevator_type,
                     stops: Number(row.stops), elevatorCount: Number(row.elevator_count),
                     internalDoorsCount: Number(row.internal_doors_count), externalDoorsCount: Number(row.external_doors_count),
                     accessControl: row.access_control, durationMonths: Number(row.duration_months),
                     firstPartyObligations: row.first_party_obligations, secondPartyObligations: row.second_party_obligations,
                     handoverAndWarranty: row.handover_and_warranty, worksDuration: row.works_duration,
                     paymentTerms: Array.isArray(row.payment_terms) && row.payment_terms.length ? row.payment_terms : (meta.paymentTerms || []),
                     ...(row.status ? { status: row.status } : {}),
                     ...(row.contract_type ? { contractType: row.contract_type } : {}),
                     ...(row.quote_number ? { quoteNumber: row.quote_number } : {}),
                     ...(row.quote_legacy_id || meta.quoteId ? { quoteId: row.quote_legacy_id || meta.quoteId } : {}),
                     ...(row.customer_legacy_id ? { customerId: row.customer_legacy_id } : {}),
                     ...(row.second_party_representative ? { secondPartyRepresentative: row.second_party_representative } : {}),
                     ...(row.second_party_national_id ? { secondPartyNationalId: row.second_party_national_id } : {}),
                     ...(row.value_before_tax != null ? { valueBeforeTax: Number(row.value_before_tax) } : {}),
                     ...(row.tax_amount != null ? { taxAmount: Number(row.tax_amount) } : {}),
                     ...(row.expected_delivery_date ? { expectedDeliveryDate: row.expected_delivery_date } : {}),
                     ...(row.approved_at ? { approvedAt: row.approved_at } : {}),
                     ...(row.cancelled_reason ? { cancelledReason: row.cancelled_reason } : {}),
                     ...(row.internal_notes ? { internalNotes: row.internal_notes } : {}),
                     ...(Array.isArray(row.amendments) && row.amendments.length ? { amendments: row.amendments } : {})
                 };
                 // Simulate old wrapping so frontend doesn't break
                 return {
                   id: contractData.id,
                   data: contractData,
                   specs
                 };
              }
          },
          'jilco_invoices_archive': {
              table: 'invoices',
              mapFn: (row: any) => ({
                  id: row.legacy_id || row.id, number: row.number, date: row.date, dueDate: row.due_date,
                  customerName: row.customer_name, customerVatNumber: row.customer_vat_number,
                  customerId: row.customer_legacy_id || undefined,
                  quoteId: row.quote_legacy_id || undefined,
                  quoteRef: row.quote_ref || undefined,
                  projectId: row.project_legacy_id || undefined,
                  projectName: row.project_name || undefined,
                  items: row.items || [], status: row.status, grandTotal: Number(row.total) || 0,
                  paidAmount: Number(row.paid_amount) || 0,
                  openingPaidAmount: Number(row.opening_paid_amount) || 0,
                  discountAmount: Number(row.discount_amount) || 0,
                  isTaxInclusive: row.is_tax_inclusive,
                  voidedAt: row.voided_at || undefined,
                  voidReason: row.void_reason || undefined
              })
          },
          'jilco_receipts_archive': {
              table: 'receipts',
              mapFn: (row: any) => ({
                  id: row.legacy_id || row.id, number: row.number, date: row.date, receivedFrom: row.received_from,
                  amount: Number(row.amount), amountInWords: row.amount_in_words, paymentMethod: row.payment_method,
                  bankName: row.bank_name, checkNumber: row.check_number, forReason: row.for_reason,
                  attachments: row.attachments || [], invoiceId: row.invoice_number || undefined,
                  customerId: row.customer_legacy_id || undefined,
                  bankAccountId: row.bank_account_id || undefined,
                  allocations: Array.isArray(row.allocations) ? row.allocations : [],
                  chequeStatus: row.cheque_status || undefined,
                  chequeDueDate: row.cheque_due_date || undefined,
                  chequeClearedDate: row.cheque_cleared_date || undefined
              })
          }
      };

      if (phase3Collections[collection]) {
          const cfg = phase3Collections[collection];
          const data = await loadTablePaged(cfg.table);
          // Soft-deleted documents (manager-approved deletion) stay in
          // the table for restore/audit but leave every list.
          return (data || []).filter((row: any) => !row.deleted_at)
            .map((row: any) => ({ record_id: row.legacy_id || row.id, data: cfg.mapFn(row), updated_at: row.updated_at || null }));
      }

      if (collection.startsWith('jilco_maintenance_')) {
        const company = await (maintenanceCompany ?? getCurrentCompanyId());
        return fetchAllKeysetPages(async (cursor: string | undefined, pageSize: number) => {
          let page = supabase.from('jilco_realtime_data').select('record_id,data,updated_at')
            .eq('company_id', company).eq('collection', collection).order('record_id').limit(pageSize);
          if (cursor !== undefined) page = page.gt('record_id', cursor);
          const { data, error } = await page;
          if (error) throw error;
          return data || [];
        }, { cursorOf: (row: any) => row.record_id });
      }

      const companyId = isHRCollection(collection) ? await getCurrentCompanyId() : null;
      return fetchAllKeysetPages(async (cursor: string | undefined, pageSize: number) => {
        let query = supabase
          .from('jilco_realtime_data')
          .select('record_id, data, updated_at')
          .eq('collection', collection)
          .order('record_id', { ascending: true })
          .limit(pageSize);
        if (companyId) query = query.eq('company_id', companyId);
        if (cursor !== undefined) query = query.gt('record_id', cursor);
        const { data, error } = await query;
        if (error) throw error;
        return data || [];
      }, { cursorOf: (row: any) => row.record_id });
    } catch (e) {
      console.error(`Failed to load collection ${collection}:`, e);
      // A network/RLS failure must surface as an error for every
      // collection. Returning [] made it look like an authoritative empty
      // archive: lists and caches were wiped, sync claimed "synced", and
      // document numbers could be derived from zero.
      throw e;
    }
  },

  // 11. إضافة أو تحديث سجل واحد فقط (Upsert Record)
  async saveRecord(collection: string, recordId: string, dataObj: any, previousCustomer?: { status: string; notes: unknown[] }, onStored?: (value: any) => void, expectedVersion?: string | null, onVersion?: (version: string) => void) {
    // expectedVersion (generic jilco_realtime_data collections only):
    //   string    -> conditional update; 0 matched rows = another session
    //                saved first -> RecordConflictError, nothing overwritten.
    //   null      -> insert-only for a brand-new record; a duplicate key is
    //                a conflict, not a silent overwrite.
    //   undefined -> rejected (B-14); direct callers must use
    //                saveRecordWithCurrentVersion instead.
    if (collection === 'jilco_receipts_archive') {
      return (await saveReceiptWithInvoiceRecalculation(recordId, dataObj)).success;
    }
    if (collection === 'jilco_invoices_archive') {
      return (await saveInvoiceRecord(recordId, dataObj)).success;
    }

    try {
      if (collection === 'jilco_customers') {
        const payload = {
            legacy_id: dataObj.id,
            full_name: dataObj.fullName,
            phone: dataObj.phone,
            email: dataObj.email,
            address: dataObj.address,
            type: dataObj.type || 'individual',
            status: dataObj.status || 'new',
            vat_number: dataObj.vatNumber,
            national_id: dataObj.nationalId,
            ...(dataObj.followUpOwner !== undefined && { follow_up_owner: dataObj.followUpOwner || null }),
            ...(dataObj.followUpDate !== undefined && { follow_up_date: dataObj.followUpDate || null }),
            last_contact_date: dataObj.lastContactDate || null,
            company_name: dataObj.companyName || null,
            national_address_short: dataObj.nationalAddressShort || null,
            primary_contact_name: dataObj.primaryContactName || null,
            contacts: Array.isArray(dataObj.contacts) ? dataObj.contacts : [],
            notes: [...(Array.isArray(dataObj.notes) ? dataObj.notes.filter((n:any)=>!n?.__customerMeta) : []),
              { __customerMeta: { companyName: dataObj.companyName || '', nationalAddressShort: dataObj.nationalAddressShort || '',
                primaryContactName: dataObj.primaryContactName || '', contacts: Array.isArray(dataObj.contacts) ? dataObj.contacts : [] } }]
        };
        if (previousCustomer) {
          const update = supabase.from('customers').update(payload)
            .eq('legacy_id', recordId).eq('status', previousCustomer.status);
          const guarded = previousCustomer.notes.length
            ? update.eq('notes', JSON.stringify(previousCustomer.notes))
            : update.or('notes.is.null,notes.eq.[]');
          const { data, error } = await guarded.select('legacy_id').maybeSingle();
          if (error) throw error;
          return Boolean(data);
        }
        const { error } = await relationalVersionedWrite('customers', payload, recordId, collection, expectedVersion, onVersion);
        if (!error) return true;
        if (!/column|schema cache|PGRST204/i.test(`${error.code || ''} ${error.message || ''}`)) throw error;
        const { company_name, national_address_short, primary_contact_name, contacts, ...legacyPayload } = payload as any;
        const { error: legacyError } = await relationalVersionedWrite('customers', legacyPayload, recordId, collection, expectedVersion, onVersion);
        if (legacyError) throw legacyError;
        return true;
      }

      if (collection === 'jilco_quotes_archive') {
         const qData = dataObj;
         const d = qData.details && (qData.details.number || qData.details.customerName || qData.details.projectName)
           ? qData.details
           : qData; // Support wrapped, legacy-flat, and partially wrapped records
         // Legacy browser records may not have a quote number. Preserve them
         // during one-time migration by using the stable record id as a
         // fallback; the editor can assign a human-readable number later.
         const normalizedNumber = String(d.number || qData.id || recordId || crypto.randomUUID()).trim();
         const normalizedItems = (qData.items || []).map((item: any) => {
            const quantity = Number(item.quantity) || 0;
            const unitPrice = Number(item.unitPrice) || 0;
            const discount = Math.min(quantity * unitPrice, Math.max(0, Number(item.discount) || 0));
            return {
                ...item,
                quantity,
                unitPrice,
                discount,
                // Canonical net line amount after the line discount.
                total: Math.round((quantity * unitPrice - discount) * 100) / 100
            };
         });
         const quotePayload = {
            legacy_id: qData.id || normalizedNumber,
            number: normalizedNumber,
            date: d.date || null,
            customer_name: d.customerName,
            customer_address: d.customerAddress,
            project_name: d.projectName,
            validity: d.validity,
            tax_rate: Number(d.taxRate) || 0,
            warranty_installation: d.warrantyInstallation,
            warranty_motor: d.warrantyMotor,
            payment_terms: Array.isArray(d.paymentTerms) ? d.paymentTerms : [],
            terms_and_conditions: d.termsAndConditions,
            features: Array.isArray(d.features) ? d.features : [],
            handover_and_warranty: d.handoverAndWarranty,
            first_party_obligations: d.firstPartyObligations,
            second_party_obligations: d.secondPartyObligations,
            works_duration: d.worksDuration,
            show_gallery: d.showGallery === true,
            // Lifecycle fields ride in __quoteMeta until the quotes migration
            // adds real columns; the new RPC reads the explicit fields below.
            gallery_images: {
              ...(d.galleryImages && typeof d.galleryImages === 'object' ? d.galleryImages : {}),
              __quoteMeta: {
                customerId: d.customerId, status: d.status || 'draft',
                validityDays: d.validityDays, expiryDate: d.expiryDate,
                version: d.version || 1, parentQuoteId: d.parentQuoteId,
                history: Array.isArray(d.history) ? d.history : [],
                convertedInvoiceNumber: d.convertedInvoiceNumber,
                convertedContractNumber: d.convertedContractNumber,
                customerVatNumber: d.customerVatNumber, customerPhone: d.customerPhone,
                sentAt: d.sentAt, acceptedAt: d.acceptedAt, rejectedAt: d.rejectedAt,
                discountApproved: d.discountApproved === true,
                discountApprovedAt: d.discountApprovedAt, discountApprovedBy: d.discountApprovedBy
              }
            },
            customer_legacy_id: d.customerId || null,
            status: d.status || 'draft',
            validity_days: d.validityDays || null,
            expiry_date: d.expiryDate || null,
            version: d.version || 1,
            parent_legacy_id: d.parentQuoteId || null,
            history: Array.isArray(d.history) ? d.history : [],
            converted_invoice_number: d.convertedInvoiceNumber || null,
            converted_contract_number: d.convertedContractNumber || null,
            customer_vat_number: d.customerVatNumber || null,
            customer_phone: d.customerPhone || null,
            total: normalizedItems.reduce((sum: number, item: any) => sum + item.total, 0)
         };

         const itemsPayload = normalizedItems.map((item: any) => ({
             legacy_id: item.id || crypto.randomUUID(),
             quote_legacy_id: qData.id || d.number,
             description: item.description,
             details: item.details,
             quantity: Number(item.quantity) || 0,
             unit: item.unit || null,
             unit_price: Number(item.unitPrice) || 0,
             discount: Number(item.discount) || 0,
             total: Number(item.total) || 0
         }));

         const specsPayload = qData.techSpecs ? {
             quote_legacy_id: qData.id,
             elevator_type: qData.techSpecs.elevatorType,
             capacity: qData.techSpecs.capacity,
             speed: qData.techSpecs.speed,
             stops: qData.techSpecs.stops,
             drive_type: qData.techSpecs.driveType,
             control_system: qData.techSpecs.controlSystem,
             power_supply: qData.techSpecs.powerSupply,
             cabin: qData.techSpecs.cabin,
             doors: qData.techSpecs.doors,
             external_doors: qData.techSpecs.externalDoors,
             machine_room: qData.techSpecs.machineRoom,
             rails: qData.techSpecs.rails,
             ropes: qData.techSpecs.ropes,
             safety: qData.techSpecs.safety,
             emergency: qData.techSpecs.emergency
         } : null;

         // The quote, replacement items and optional specs are committed together.
         // A failed insert leaves the previously persisted quote details intact.
         const { data: quoteId, error: saveQuoteError } = await supabase.rpc('save_quote_with_items', {
           p_quote: { ...quotePayload,
             ...(expectedVersion === null ? { __expected_new: 'true' } : {}),
             ...(typeof expectedVersion === 'string' ? { __expected_updated_at: expectedVersion } : {}) },
           p_items: itemsPayload,
           p_specs: specsPayload
         });
         if (saveQuoteError?.code === '40001') throw new RecordConflictError(collection, recordId);
         if (saveQuoteError || !quoteId) throw saveQuoteError || new Error('تعذر حفظ عرض السعر');
         const { data: savedQuote } = await supabase.from('quotes')
           .select('updated_at').eq('legacy_id', quotePayload.legacy_id).maybeSingle();
         if (savedQuote?.updated_at) onVersion?.(savedQuote.updated_at);
         return true;
      }

      const phase3Upserts: any = {
          'jilco_contracts_archive': {
              table: 'contracts',
              mapFn: (payloadRecord: any) => {
                 // Check if it's wrapped in { data: {...} } or not
                 const d = payloadRecord.data ? payloadRecord.data : payloadRecord;
                 return {
                     legacy_id: payloadRecord.id || d.number, number: d.number, date: d.date, first_party_name: d.firstPartyName,
                     second_party_name: d.secondPartyName, second_party_id: d.secondPartyId,
                     location: d.location, total_value: d.totalValue, elevator_type: d.elevatorType,
                     stops: d.stops, elevator_count: d.elevatorCount, internal_doors_count: d.internalDoorsCount,
                     external_doors_count: d.externalDoorsCount, access_control: d.accessControl,
                     duration_months: d.durationMonths, first_party_obligations: d.firstPartyObligations,
                     second_party_obligations: d.secondPartyObligations, handover_and_warranty: d.handoverAndWarranty,
                     works_duration: d.worksDuration,
                     payment_terms: Array.isArray(d.paymentTerms) ? d.paymentTerms : [],
                     technical_specs: payloadRecord.specs && typeof payloadRecord.specs === 'object' ? payloadRecord.specs : {},
                     status: d.status || 'draft',
                     contract_type: d.contractType || null,
                     quote_number: d.quoteNumber || null,
                     quote_legacy_id: d.quoteId || null,
                     customer_legacy_id: d.customerId || null,
                     second_party_representative: d.secondPartyRepresentative || null,
                     second_party_national_id: d.secondPartyNationalId || null,
                     value_before_tax: d.valueBeforeTax ?? null,
                     tax_amount: d.taxAmount ?? null,
                     expected_delivery_date: d.expectedDeliveryDate || null,
                     approved_at: d.approvedAt || null,
                     cancelled_reason: d.cancelledReason || null,
                     internal_notes: d.internalNotes || null,
                     amendments: Array.isArray(d.amendments) ? d.amendments : []
                 };
              }
          },
          'jilco_invoices_archive': {
              table: 'invoices',
              mapFn: (payloadRecord: any) => {
                  const d = payloadRecord.data ? payloadRecord.data : payloadRecord;
                  const itemsTotal = Array.isArray(d.items)
                    ? d.items.reduce((sum: number, item: any) => sum + (Number(item?.total) || 0), 0)
                    : 0;
                  const discount = Math.max(0, Number(d.discountAmount) || 0);
                  const net = Math.max(0, itemsTotal - discount);
                  const total = Number.isFinite(Number(d.grandTotal))
                    ? Math.max(0, Number(d.grandTotal))
                    : (d.isTaxInclusive === false ? net * 1.15 : net);
                  return {
                      legacy_id: payloadRecord.id || d.number, number: d.number, date: d.date, due_date: d.dueDate,
                      customer_name: d.customerName, customer_vat_number: d.customerVatNumber,
                      items: d.items, status: d.status, total,
                      paid_amount: Math.max(0, Number(d.paidAmount) || 0),
                      discount_amount: discount, is_tax_inclusive: d.isTaxInclusive
                  };
              }
          },
          'jilco_receipts_archive': {
              table: 'receipts',
              mapFn: (payloadRecord: any) => {
                  const d = payloadRecord.data ? payloadRecord.data : payloadRecord;
                  return {
                      legacy_id: payloadRecord.id || d.number, number: d.number, date: d.date, received_from: d.receivedFrom,
                      amount: d.amount, amount_in_words: d.amountInWords, payment_method: d.paymentMethod,
                      bank_name: d.bankName, check_number: d.checkNumber, for_reason: d.forReason, attachments: d.attachments,
                      invoice_number: d.invoiceId || null, customer_legacy_id: d.customerId || null
                  };
              }
          }
      };

      if (phase3Upserts[collection]) {
          const cfg = phase3Upserts[collection];
          const payload = cfg.mapFn(dataObj);
          const { error } = await relationalVersionedWrite(cfg.table, payload, payload.legacy_id, collection, expectedVersion, onVersion);
          if (!error) return true;
          // Contracts lifecycle columns arrive with migration
          // 20261231033000. Before it is applied, keep the new fields in
          // technical_specs.__contractMeta instead of losing the save.
          if (collection === 'jilco_contracts_archive'
              && /column|schema cache|PGRST204/i.test(`${error.code || ''} ${error.message || ''}`)) {
            const {
              status, contract_type, quote_number, quote_legacy_id, customer_legacy_id,
              second_party_representative, second_party_national_id,
              value_before_tax, tax_amount, expected_delivery_date,
              approved_at, cancelled_reason, internal_notes, amendments,
              ...legacyPayload
            } = payload;
            const d = dataObj.data ? dataObj.data : dataObj;
            const { error: legacyError } = await relationalVersionedWrite(cfg.table, {
              ...legacyPayload,
              technical_specs: {
                ...(legacyPayload.technical_specs || {}),
                __contractMeta: {
                  status: d.status, contractType: d.contractType, quoteNumber: d.quoteNumber, quoteId: d.quoteId,
                  customerId: d.customerId, secondPartyRepresentative: d.secondPartyRepresentative,
                  secondPartyNationalId: d.secondPartyNationalId,
                  valueBeforeTax: d.valueBeforeTax, taxAmount: d.taxAmount,
                  expectedDeliveryDate: d.expectedDeliveryDate, approvedAt: d.approvedAt,
                  cancelledReason: d.cancelledReason, internalNotes: d.internalNotes,
                  amendments: d.amendments || [], paymentTerms: d.paymentTerms || []
                }
              }
            }, payload.legacy_id, collection, expectedVersion, onVersion);
            if (!legacyError) return true;
            throw legacyError;
          }
          throw error;
      }

      const companyId = await getCurrentCompanyId();
      const isMaintenance = collection.startsWith('jilco_maintenance_');
      if (!isMaintenance && expectedVersion === undefined) {
        throw new RecordConflictError(collection, recordId);
      }
      const expectedMs = expectedVersion ? Date.parse(expectedVersion) : NaN;
      const stamp = new Date(Math.max(Date.now(), Number.isFinite(expectedMs) ? expectedMs + 1 : 0)).toISOString();
      const row = { collection, record_id: recordId, data: dataObj, company_id: companyId, updated_at: stamp };
      if (!isMaintenance && expectedVersion !== undefined) {
        if (expectedVersion === null) {
          const { data, error } = await supabase.from('jilco_realtime_data')
            .insert(row).select('updated_at').abortSignal(AbortSignal.timeout(20000));
          if (error) {
            if (error.code === '23505') throw new RecordConflictError(collection, recordId);
            throw error;
          }
          if (data?.[0]?.updated_at) onVersion?.(data[0].updated_at);
          return true;
        }
        const { data, error } = await supabase.from('jilco_realtime_data')
          .update({ data: dataObj, updated_at: stamp, company_id: companyId })
          .eq('company_id', companyId).eq('collection', collection).eq('record_id', recordId).eq('updated_at', expectedVersion)
          .select('updated_at').abortSignal(AbortSignal.timeout(20000));
        if (error) throw error;
        if (!data?.length) throw new RecordConflictError(collection, recordId);
        onVersion?.(data[0].updated_at);
        return true;
      }
      const write = supabase.from('jilco_realtime_data')
        .upsert(row, { onConflict: 'company_id, collection, record_id' })
        .abortSignal(AbortSignal.timeout(20000));
      if (isMaintenance) {
        const { data, error } = await write.select('data').single();
        if (error || !data) throw new Error(error?.message || 'تعذر تأكيد حفظ سجل الصيانة.');
        onStored?.(data.data);
        return true;
      }
      const { data: written, error } = await write.select('updated_at');
      if (error) {
        console.error(`Supabase Upsert Error in ${collection}:`, error);
        throw error;
      }
      if (written?.[0]?.updated_at) onVersion?.(written[0].updated_at);
      return true;
    } catch (e) {
      if (isRecordConflict(e)) throw e;
      console.error(`Failed to save record ${recordId} in ${collection}:`, e);
      if (collection.startsWith('jilco_maintenance_')) throw e;
      // Quote lists load only relational rows. A legacy fallback must not turn
      // an aborted atomic save into an apparent success.
      if (['jilco_quotes_archive', 'jilco_customers', 'jilco_projects', 'jilco_phases', 'jilco_contracts_archive', 'jilco_tax_notes', 'jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings'].includes(collection)) return false;
      // B-14: no unconditional fallback write; a failed save stays failed
      // and visible instead of overwriting through the generic store.
      return false;
    }
  },

  // 12. حذف سجل
  async deleteRecord(collection: string, recordId: string, expectedVersion?: string) {
    try {
      if (collection === 'jilco_receipts_archive') {
        return (await deleteReceiptWithInvoiceRecalculation(recordId)).success;
      }

      if (collection === 'jilco_invoices_archive') {
        const { data, error } = await supabase.rpc('delete_invoice_without_receipts', { p_legacy_id: recordId });
        if (error) throw error;
        return data === true;
      }

      if (collection === 'jilco_customers') {
         let query = supabase.from('customers').delete().eq('legacy_id', recordId);
         if (expectedVersion) query = query.eq('updated_at', expectedVersion);
         const { data: deletedRows, error } = await query.select('legacy_id');
         if (error) throw error;
         return Boolean(deletedRows?.length);
      }

      if (collection === 'jilco_quotes_archive') {
         let quoteQuery = supabase.from('quotes').delete().eq('legacy_id', recordId);
         if (expectedVersion) quoteQuery = quoteQuery.eq('updated_at', expectedVersion);
         const { data: deletedRows, error } = await quoteQuery.select('id, legacy_id');
         if (error) throw error;
         return Boolean(deletedRows?.length);
      }

      // Phase 3 archives are stored in dedicated relational tables, not in
      // jilco_realtime_data. Require a returned row so deleting zero records
      // is treated as a failure instead of silently succeeding.
      const dedicatedTableMap: Record<string, string> = {
        jilco_contracts_archive: 'contracts',
        jilco_invoices_archive: 'invoices',
        jilco_receipts_archive: 'receipts'
      };
      const dedicatedTable = dedicatedTableMap[collection];
      if (dedicatedTable) {
        let dedicatedQuery = supabase.from(dedicatedTable).delete().eq('legacy_id', recordId);
        if (expectedVersion) dedicatedQuery = dedicatedQuery.eq('updated_at', expectedVersion);
        const { data: deletedRows, error } = await dedicatedQuery.select('id, legacy_id');
        if (error) throw error;
        if (!deletedRows || deletedRows.length === 0) {
          console.error(`No ${dedicatedTable} row matched legacy_id ${recordId}`);
          return false;
        }
        return true;
      }

      let query = supabase
        .from('jilco_realtime_data')
        .delete()
        .eq('collection', collection)
        .eq('record_id', recordId)
        .eq('company_id', await getCurrentCompanyId());
      // B-14: refuse to delete a record that changed since it was loaded.
      if (expectedVersion) query = query.eq('updated_at', expectedVersion);

      const { data: deletedRows, error } = await query.select('record_id');
      if (error) throw error;
      return Boolean(deletedRows?.length);
    } catch (e) {
      console.error(`Failed to delete record ${recordId} in ${collection}:`, e);
      return false;
    }
  },

  async getHRPayrollRules(month: string): Promise<import('../types').HRPayrollRules> {
    const { data, error } = await supabase.rpc('get_hr_payroll_rules', { p_month: month });
    if (error) throw error;
    if (!data || !Number.isFinite(data.gosiRate) || !Number.isFinite(data.daysPerMonth) ||
        !Number.isFinite(data.hoursPerDay) || data.daysPerMonth <= 0 || data.hoursPerDay <= 0 ||
        data.gosiRate < 0 || data.gosiRate > 1) {
      throw new Error('Invalid payroll rules');
    }
    return data;
  },

  async resolveHRLeave(leaveId: string, status: 'approved' | 'rejected'): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await supabase.rpc('resolve_hr_leave', {
        p_leave_id: leaveId,
        p_status: status
      });
      return error ? { success: false, error: error.message } : { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : undefined };
    }
  },

  async approveHRPayrollBatch(
    payrolls: any[],
    payments: any[],
    commissionUpdates: any[] = [],
    loanUpdates: any[] = []
  ): Promise<{ success: boolean; error?: string; result?: any }> {
    try {
      const { data, error } = await supabase.rpc('approve_hr_payroll_batch', {
        p_payrolls: payrolls,
        p_payments: payments,
        p_commission_updates: commissionUpdates,
        p_loan_updates: loanUpdates
      });
      if (error) throw error;
      return { success: data?.success === true, result: data };
    } catch (error: any) {
      console.error('Atomic payroll approval failed:', error);
      return { success: false, error: error?.message || 'Payroll approval failed' };
    }
  },

  // A-12: generated payroll is saved as a pending draft (visible in
  // the manager approval inbox) and approval is separate from payment.
  async savePendingHRPayroll(payroll: any): Promise<{ success: boolean; error?: string }> {
    const { error } = await supabase.rpc('save_pending_hr_payroll', { p_payroll: payroll });
    return error ? { success: false, error: error.message } : { success: true };
  },

  async decideHRPayroll(payrollIds: string[], decision: 'approved' | 'rejected', reason = ''): Promise<{ success: boolean; error?: string }> {
    const { error } = await supabase.rpc('decide_hr_payroll', {
      p_payroll_ids: payrollIds, p_decision: decision, p_reason: reason || null,
    });
    return error ? { success: false, error: error.message } : { success: true };
  },

  async recordHRPayrollPayment(payrollId: string, paymentId: string, amount: number, method: 'cash' | 'transfer' | 'check', bankAccountId?: string): Promise<{ success: boolean; error?: string }> {
    const { error } = await supabase.rpc('record_hr_payroll_payment', {
      p_payroll_id: payrollId,
      p_payment_id: paymentId,
      p_amount: amount,
      p_payment_method: method,
      // Only sent when an account was chosen; the migration
      // 20270102130000 adds p_bank_account_id to the RPC.
      ...(bankAccountId ? { p_bank_account_id: bankAccountId } : {})
    });
    return error ? { success: false, error: error.message } : { success: true };
  },

  // 13. Data Migration Tool for Customers
  async migrateLegacyCustomers() {
    try {
      // 1. Load legacy records from JSON store
      const data = await loadLegacyCollection('jilco_customers').catch(() => null);
      if (!data) return false;
      
      let migrated = 0;
      for (const row of data) {
         const cData = row.data;
         const payload = {
            legacy_id: cData.id || row.record_id,
            full_name: cData.fullName || 'بدون اسم',
            phone: cData.phone || '',
            email: cData.email || '',
            address: cData.address || '',
            type: cData.type || 'individual',
            status: cData.status || 'new',
            vat_number: cData.vatNumber || '',
            national_id: cData.nationalId || '',
            last_contact_date: cData.lastContactDate || null,
            notes: cData.notes || []
         };
         await cloudService.saveRecordWithCurrentVersion('jilco_customers', payload.legacy_id, { id: payload.legacy_id, fullName: payload.full_name, phone: payload.phone, email: payload.email, address: payload.address, type: payload.type, status: payload.status, vatNumber: payload.vat_number, nationalId: payload.national_id, lastContactDate: payload.last_contact_date, notes: payload.notes });
         migrated++;
      }
      return migrated;
    } catch { return -1; }
  },

  // 14. Data Migration Tool for Quotes
  async migrateLegacyQuotes() {
      try {
        const data = await loadLegacyCollection('jilco_quotes_archive');

        let migrated = 0;
        const failed: string[] = [];
        for (const row of data) {
           const saved = await this.saveRecordWithCurrentVersion('jilco_quotes_archive', row.record_id, row.data);
           if (saved) migrated++;
           else failed.push(String(row.data?.details?.number || row.record_id));
        }
        return { migrated, failed };
      } catch (error) {
        console.error('Failed to migrate legacy quotes', error);
        throw error;
      }
  },

  // 15. Data Migration Tool for Contracts
  async migrateLegacyContracts() {
      try {
        const data = await loadLegacyCollection('jilco_contracts_archive').catch(() => null);
        if (!data) return false;
        let migrated = 0;
        for (const row of data) { await this.saveRecordWithCurrentVersion('jilco_contracts_archive', row.record_id, row.data); migrated++; }
        return migrated;
      } catch { return -1; }
  },

  // 16. Data Migration Tool for Invoices
  async migrateLegacyInvoices() {
      try {
        const data = await loadLegacyCollection('jilco_invoices_archive').catch(() => null);
        if (!data) return { migrated: 0, failed: 1 };
        if (!data) return { migrated: 0, failed: 0 };
        let migrated = 0;
        let failed = 0;
        for (const row of data) {
          const record = row.data?.data && typeof row.data.data === 'object' ? row.data.data : row.data;
          const legacyId = row.data?.id || record?.id || record?.number || row.record_id;
          const invoiceNumber = record?.number || legacyId;
          try {
            await this.reserveExistingInvoiceNumber(String(legacyId), String(invoiceNumber));
            if (await this.saveRecord('jilco_invoices_archive', row.record_id, row.data)) migrated++;
            else failed++;
          } catch (error) {
            console.error(`Failed to migrate legacy invoice ${row.record_id}:`, error);
            failed++;
          }
        }
        return { migrated, failed };
      } catch (error) {
        console.error('Failed to load legacy invoices for migration:', error);
        return { migrated: 0, failed: 1 };
      }
  },

  // 17. Data Migration Tool for Receipts
  async migrateLegacyReceipts() {
      try {
        const data = await loadLegacyCollection('jilco_receipts_archive').catch(() => null);
        if (!data) return false;
        let migrated = 0;
        for (const row of data) { await this.saveRecord('jilco_receipts_archive', row.record_id, row.data); migrated++; }
        return migrated;
      } catch { return -1; }
  }
};
