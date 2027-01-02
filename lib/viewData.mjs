// Which data contexts each section actually reads (C-02). A context loads
// its collections and opens realtime channels only after a section that
// needs it has been opened; visited sections stay active so returning to
// them is instant and realtime keeps them fresh. Derived from the
// useSales/useHR/... calls in each module (including embedded modules:
// FinancialReport embeds Customer/Expense/Purchase/Receipt, Project
// embeds HR/Inventory/Purchase/Subcontract panels).
export const VIEW_CONTEXTS = {
  dashboard: ['sales', 'project'],
  manager_dashboard: ['sales', 'project', 'purchase', 'inventory', 'hr', 'subcontract', 'manager'],
  customers: ['sales', 'project', 'maintenance'],
  quotes: ['sales', 'project', 'specs'],
  contracts: ['sales', 'project', 'specs'],
  projects: ['project', 'sales', 'purchase', 'inventory', 'hr', 'subcontract'],
  invoices: ['sales', 'project', 'maintenance'],
  receipts: ['sales', 'maintenance', 'manager'],
  expenses: ['project', 'purchase', 'hr', 'manager'],
  purchases: ['purchase', 'inventory', 'project', 'manager'],
  inventory: ['inventory'],
  claims: ['project', 'sales'],
  hr: ['hr', 'project', 'manager'],
  documents: ['project'],
  forms: ['sales', 'specs'],
  users: [],
  warranties: ['project', 'sales'],
  smart_elevator: ['elevator'],
  calculator: ['inventory'],
  financial_report: ['sales', 'project', 'purchase', 'inventory', 'hr', 'maintenance', 'manager'],
  maintenance: ['maintenance', 'sales', 'project', 'hr', 'inventory'],
  company_profile: [],
  specs_manager: ['specs'],
  activity_log: [],
  subcontracts: ['subcontract', 'project'],
};

export const ALL_VIEWS = Object.keys(VIEW_CONTEXTS);
export const isValidView = view => typeof view === 'string' &&
  Object.prototype.hasOwnProperty.call(VIEW_CONTEXTS, view);

/** Union of contexts needed by every visited view. */
export function contextsForViews(views) {
  const needed = new Set();
  for (const view of views || []) {
    for (const context of VIEW_CONTEXTS[view] || []) needed.add(context);
  }
  return needed;
}

/** Initial view from the URL (?view=, C-15); maintenance asset links win. */
export function viewFromSearch(search) {
  const params = new URLSearchParams(search || '');
  if (params.has('maintenanceAsset')) return 'maintenance';
  const view = params.get('view');
  return isValidView(view) ? view : 'dashboard';
}
