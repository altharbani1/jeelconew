// تصميم الأمانة بهوية جيلكو (تركوازي/كحلي + Tajawal) على الوحدات المستهدفة فقط.
// يتحقق من: لغة VoucherPrint، غياب الألوان القديمة والبيانات المختلقة،
// بوابات الطباعة قبل الحفظ، أهداف طباعة سليمة، وتنقّل جوال سفلي.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, 'components', f), 'utf8');

const FILES = [
  'DocumentsModule.tsx', 'FormsModule.tsx', 'WarrantyModule.tsx',
  'SmartElevatorModule.tsx', 'CostCalculatorModule.tsx', 'SpecsManagerModule.tsx',
  'SubcontractModule.tsx', 'SubcontractDocumentsPanel.tsx',
  'SubcontractRegister.tsx', 'SubcontractStatement.tsx',
  'SystemNav.tsx', 'LoginScreen.tsx', 'FirstRunSetup.tsx',
];
const src = Object.fromEntries(FILES.map((f) => [f, read(f)]));

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks += 1; };

// 1) هوية جيلكو: لا ذهبي ولا ألوان jilco القديمة في أي ملف مستهدف
for (const f of FILES) {
  ok(!/gold-/.test(src[f]), `${f}: بقي لون gold-`);
  ok(!/jilco-/.test(src[f]), `${f}: بقي لون jilco-`);
  ok(!/rounded-(xl|2xl|3xl)\b/.test(src[f]), `${f}: بقيت زوايا كبيرة`);
}

// 2) لغة VoucherPrint (خط Tajawal + كلاسات موحدة) في الوحدات ذات القوائم/النماذج
for (const f of ['DocumentsModule.tsx', 'FormsModule.tsx', 'WarrantyModule.tsx',
  'SmartElevatorModule.tsx', 'CostCalculatorModule.tsx', 'SpecsManagerModule.tsx',
  'SubcontractModule.tsx', 'SubcontractDocumentsPanel.tsx',
  'SubcontractRegister.tsx', 'SubcontractStatement.tsx']) {
  ok(src[f].includes("from './VoucherPrint"), `${f}: لا يستورد VoucherPrint`);
  ok(src[f].includes('voucherFontStyle'), `${f}: بلا voucherFontStyle (Tajawal)`);
}
ok(src['LoginScreen.tsx'].includes('voucherFontStyle'), 'LoginScreen: بلا خط Tajawal');
ok(src['FirstRunSetup.tsx'].includes('voucherFontStyle'), 'FirstRunSetup: بلا خط Tajawal');
for (const f of FILES) {
  ok(src[f].includes('#087474') || src[f].includes('voucher'), `${f}: بلا تركوازي الهوية`);
}

// 3) لا بيانات مختلقة
ok(!src['LoginScreen.tsx'].includes('123456'), 'LoginScreen: يعرض كلمة مرور افتراضية');
ok(!/api\.qrserver\.com/.test(src['SmartElevatorModule.tsx']), 'SmartElevator: QR خارجي');
ok(!/jilco-elevators\.com/.test(src['SmartElevatorModule.tsx']), 'SmartElevator: رابط تتبع مختلق');
ok(!/www\.jilco\.com\.sa/.test(src['WarrantyModule.tsx']), 'Warranty: موقع مختلق');
ok(!/1010\d{6}/.test(src['FormsModule.tsx']), 'Forms: سجل تجاري مختلق');
ok(!/31\d{13}/.test(src['FormsModule.tsx']), 'Forms: رقم ضريبي مختلق');

// 4) أهداف طباعة سليمة (printable-area + jf-print-doc) حيث توجد مستندات
for (const f of ['DocumentsModule.tsx', 'FormsModule.tsx', 'SmartElevatorModule.tsx',
  'CostCalculatorModule.tsx', 'SubcontractModule.tsx', 'SubcontractDocumentsPanel.tsx']) {
  ok(src[f].includes('id="printable-area"'), `${f}: بلا printable-area`);
  ok(src[f].includes('jf-print-doc'), `${f}: بلا jf-print-doc`);
}
ok(src['SubcontractStatement.tsx'].includes('id="printable-area"'), 'Statement: بلا printable-area');
ok(src['WarrantyModule.tsx'].includes('warranty-certificate-page'), 'Warranty: بلا هدف طباعة');

// 5) الطباعة معطلة قبل الحفظ / عند تعديلات غير محفوظة
ok(/printDisabled = dirty/.test(src['FormsModule.tsx']) && src['FormsModule.tsx'].includes('disabled={printDisabled}'),
  'Forms: الطباعة غير مربوطة بحالة dirty');
ok(/disabled=\{[^}]*dirty/.test(src['CostCalculatorModule.tsx']),
  'CostCalculator: الطباعة غير معطلة قبل الحفظ');
ok(/isDirty/.test(src['WarrantyModule.tsx']) && /disabled=\{[^}]*isDirty/.test(src['WarrantyModule.tsx']),
  'Warranty: الطباعة غير معطلة عند تعديلات غير محفوظة');
ok(!/setTimeout\(\(\) => window\.print/.test(src['SubcontractModule.tsx']),
  'Subcontract: طباعة تلقائية بلا معاينة');

// 6) تنقّل جوال سفلي في الوحدات ذات التبويبات + شريط جانبي موحد
for (const f of ['DocumentsModule.tsx', 'FormsModule.tsx', 'WarrantyModule.tsx',
  'CostCalculatorModule.tsx', 'SpecsManagerModule.tsx', 'SubcontractModule.tsx']) {
  ok(/fixed inset-x-0 bottom-0/.test(src[f]), `${f}: بلا تنقّل جوال سفلي`);
}
ok(/md:w-56/.test(src['SystemNav.tsx']), 'SystemNav: بلا شريط جانبي موحد');
ok(/safe-area-inset-bottom/.test(src['SubcontractModule.tsx']), 'Subcontract: تنقّل الجوال بلا safe-area');

// 7) نوافذ بلا قص على الجوال (100dvh)
for (const f of ['DocumentsModule.tsx', 'SmartElevatorModule.tsx', 'SubcontractModule.tsx',
  'SubcontractDocumentsPanel.tsx']) {
  ok(src[f].includes('100dvh'), `${f}: نوافذه قد تُقص على الجوال`);
}

// 8) إحصاءات وفلاتر وجداول Voucher
for (const f of ['DocumentsModule.tsx', 'FormsModule.tsx', 'WarrantyModule.tsx',
  'SmartElevatorModule.tsx', 'CostCalculatorModule.tsx', 'SubcontractModule.tsx',
  'SubcontractDocumentsPanel.tsx', 'SubcontractStatement.tsx']) {
  ok(src[f].includes('VoucherStats'), `${f}: بلا إحصاءات VoucherStats`);
}
ok(src['SubcontractModule.tsx'].includes('voucherThClass'), 'Subcontract: جدول بلا كلاسات Voucher');
ok(src['SubcontractRegister.tsx'].includes('voucherThClass'), 'Register: جدول بلا كلاسات Voucher');
ok(src['SubcontractStatement.tsx'].includes('voucherThClass'), 'Statement: جدول بلا كلاسات Voucher');

// 9) إحصاءات الباطن تستبعد المؤرشف، وحذف المقاول مؤكَّد
ok(/!c\.archived/.test(src['SubcontractModule.tsx']), 'Subcontract: الإحصاءات تشمل المؤرشف');
ok(src['SubcontractModule.tsx'].includes('window.confirm'), 'Subcontract: حذف مقاول بلا تأكيد');

console.log(`alamana-jeelco-redesign: ${checks} checks passed`);
