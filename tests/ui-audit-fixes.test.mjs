import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('smart elevator current-tab indicator is not a dead button', () => {
  const src = read('components/SmartElevatorModule.tsx');
  assert.ok(!/<button[^>]*>\s*المصاعد<\/button>/.test(src));
  assert.match(src, /aria-current="page"[^>]*>المصاعد<\/span>/);
});

test('every defined permission is grantable in user management', () => {
  const types = read('types.ts');
  const union = types.match(/type Permission =(.*?);\n/s)[1];
  const defined = [...union.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  const listed = [...types.matchAll(/\{ id: '([a-z_]+)', label:/g)].map((m) => m[1]);
  for (const perm of defined) assert.ok(listed.includes(perm), `${perm} missing from ALL_PERMISSIONS`);
});

test('shared Modal does not re-run focus effect on inline onClose identity', () => {
  const src = read('components/ui.tsx');
  assert.match(src, /onCloseRef\.current = onClose/);
  assert.ok(!/\}, \[onClose\]\);/.test(src));
});

test('inventory exposes add-item and stock-movement entry points', () => {
  const src = read('components/InventoryModule.tsx');
  assert.match(src, /إضافة صنف/);
  assert.match(src, /حركة مخزون/);
  assert.match(src, /saveInventoryRecord\('jilco_supplier_products', product\.id, product\)/);
  assert.match(src, /id="inventory-adjust-product"/);
});

test('projects and HR show loading instead of misleading zero', () => {
  assert.match(read('components/projects/ProjectPortfolio.tsx'), /جارٍ تحميل المشاريع/);
  assert.match(read('components/HRModule.tsx'), /جارٍ تحميل بيانات الموظفين/);
});

test('expired or converted quotes are locked for edit, send, delete and share', () => {
  const src = read('components/QuoteModule.tsx');
  assert.match(src, /currentEff === 'expired' \|\| currentEff === 'converted'/);
  assert.match(src, /disabled=\{eff==='expired'\}/);
  assert.match(src, /shareBlockedTitle=/);
});

test('maintenance active count excludes contracts past endDate', () => {
  const src = read('components/MaintenanceModule.tsx');
  assert.match(src, /activeContractsCount = contracts\.filter\(c => contractDisplay\(c\)\.key === 'active'\)/);
  assert.match(src, /عقد منتهٍ يحتاج تجديدًا/);
  assert.ok(!/contracts\.some\(contract => contract\.status === 'active'/.test(src));
});

test('forms archive loading times out with retry instead of hanging', () => {
  const src = read('components/FormsModule.tsx');
  assert.match(src, /archive-timeout/);
  assert.match(src, /إعادة المحاولة/);
  assert.match(src, /archiveLoading \? '…'/);
});

test('silent save/delete failures are checked and forms stay open', () => {
  const docs = read('components/DocumentsModule.tsx');
  assert.match(docs, /const saved = await saveProjectRecord\('jilco_documents'/);
  assert.match(docs, /const deleted = await deleteProjectRecord\('jilco_documents'/);
  assert.match(docs, /canWriteDocuments = \['admin', 'manager', 'accountant'\]/);
  const smart = read('components/SmartElevatorModule.tsx');
  assert.match(smart, /const saved = await saveElevatorRecord/);
  assert.match(smart, /const deleted = await deleteElevatorRecord/);
  assert.match(smart, /canWriteElevators = \['admin', 'manager', 'sales'\]/);
  assert.match(read('contexts/ElevatorContext.tsx'), /gateModules\(cloudUser/);
  assert.match(read('contexts/ElevatorContext.tsx'), /view_smart_elevator/);
  const purchase = read('components/PurchaseModule.tsx');
  assert.match(purchase, /const savedProduct = await saveRecord\('jilco_supplier_products'/);
  assert.match(purchase, /if \(!await deleteRecordLocallyAndCloud\('jilco_suppliers'/);
  assert.match(read('components/ExpenseModule.tsx'), /const deleted = await deleteProjectRecord\('jilco_expenses_archive'/);
});

test('expense outside-period count respects filters and undated stays undated', () => {
  const expense = read('components/ExpenseModule.tsx');
  assert.doesNotMatch(expense, /date: p\.date \|\| riyadhDateString\(\)/);
  assert.match(expense, /matchesNonDateFilters/);
  assert.match(expense, /outsideManual/);
  assert.match(expense, /بلا تاريخ/);
});

test('manager EOS labels and expiry scopes are explicit', () => {
  const manager = read('components/ManagerDashboard.tsx');
  assert.match(manager, /المتراكمة حتى اليوم/);
  assert.match(manager, /معدل استحقاقها الشهري الجاري/);
  assert.match(manager, /لا يشمل المنتهية أصلًا/);
  assert.match(manager, /منها منتهية فعلًا/);
});

test('inventory adjustment and opening balance are idempotent on retry', () => {
  const inventory = read('components/InventoryModule.tsx');
  assert.match(inventory, /adjustAttemptId/);
  assert.match(inventory, /id: `INV-TRX-\$\{attemptKey\}`/);
  assert.match(inventory, /alreadyApplied/);
  assert.match(inventory, /INV-TRX-opening-\$\{product\.id\}/);
  assert.doesNotMatch(inventory, /id: `INV-TRX-\$\{Date\.now\(\)\}`/);
});
