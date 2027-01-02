// B-12: sensitive collections are never cached in localStorage, and all
// company data caches are cleared on logout/session expiry so a shared
// device does not retain financial/HR data after the session ends.
export const SENSITIVE_COLLECTIONS = new Set([
  'jilco_hr_employees', 'jilco_hr_commissions', 'jilco_hr_payrolls',
  'jilco_hr_payments', 'jilco_hr_loans', 'jilco_hr_attendance',
  'jilco_hr_leaves', 'jilco_bank_accounts', 'jilco_approvals',
  'jilco_approval_settings', 'jilco_expenses_archive', 'jilco_claims_archive',
  'jilco_purchase_invoices', 'jilco_supplier_payments',
]);

export function isSensitiveCollection(collection) {
  return SENSITIVE_COLLECTIONS.has(collection)
    || String(collection || '').startsWith('jilco_hr_');
}

// Keys that hold company/user data (not harmless UI preferences).
export function isCompanyDataKey(key) {
  if (!key) return false;
  if (key === 'jilco_lang' || key === 'field-lang') return false;
  if (/_migrated$|_migration_done::/.test(key)) return false;
  return key.startsWith('jilco_')
    || key.startsWith('subcontract')
    || key.includes('::');
}

export function clearLocalCompanyData(storage) {
  if (!storage) return 0;
  const keys = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (isCompanyDataKey(key)) keys.push(key);
  }
  keys.forEach(key => storage.removeItem(key));
  return keys.length;
}
