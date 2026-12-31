import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(`../components/${name}`, import.meta.url), 'utf8');
const hr = read('HRModule.tsx');
const inventory = read('InventoryModule.tsx');
const activity = read('ActivityLogModule.tsx');
const company = read('CompanyProfileModule.tsx');
const documents = read('DocumentsModule.tsx');
const forms = read('FormsModule.tsx');
const smart = read('SmartElevatorModule.tsx');
const cost = read('CostCalculatorModule.tsx');
const specs = read('SpecsManagerModule.tsx');
const survey = read('ElevatorSurveyForm.tsx');

test('group C sheets anchor to page 1 (no blank pages / repeated fixed overlay)', () => {
  for (const [src, cls] of [[hr, 'jf-hr-print'], [company, 'jf-company-profile'], [documents, 'jf-documents-register'], [forms, 'jf-form-sheet']]) {
    assert.match(src, new RegExp(`body:has\\(\\.${cls}\\) #root \\*:not\\(:has\\(\\.${cls}\\)\\)`));
    assert.match(src, new RegExp(`jf-print-doc ${cls}`));
  }
  // HR overlays must not stay fixed in print (Chrome repeats fixed boxes per page)
  assert.match(hr, /print:static print:bg-white print:p-0/);
  assert.match(hr, /print:static print:overflow-visible print:bg-white/);
});

test('wide tables fit A4 in print: fixed layout, colgroup, no min-width', () => {
  for (const src of [hr, inventory, activity, documents, company, forms, cost]) {
    assert.match(src, /print:table-fixed/);
    assert.match(src, /<colgroup>/);
  }
  assert.doesNotMatch(hr, /min-w-\[900px\] border-collapse text-right">/);
  assert.match(hr, /min-w-\[900px\] border-collapse text-right print:min-w-0 print:table-fixed/);
  assert.match(activity, /print:min-w-0 print:table-fixed/);
  assert.match(inventory, /print:min-w-0 print:table-fixed/);
  assert.match(documents, /print:min-w-0 print:table-fixed/);
});

test('forms have no inner A4 frame/height in print (central page border is the frame)', () => {
  assert.doesNotMatch(forms, /print:w-\[210mm\]/);
  assert.doesNotMatch(forms, /print:h-\[296mm\]/);
  assert.doesNotMatch(forms, /print:overflow-hidden/);
  assert.equal((forms.match(/print:border-0 print:p-\[2mm\]/g) || []).length, 4);
  // inner content box border also removed in print to avoid a double frame
  assert.equal((forms.match(/flex-1 flex flex-col print:border-0/g) || []).length, 3);
  // signatures kept together
  assert.match(forms, /jf-keep mt-6 print:mt-3 grid/);
});

test('survey fits page margins and can break across pages', () => {
  assert.match(survey, /\.elevator-survey\{width:auto!important;min-height:0!important;padding:1.5mm!important;box-shadow:none!important;break-inside:auto!important\}/);
  assert.match(survey, /\.survey-signatures\{break-inside:avoid\}/);
});

test('smart elevator label is bounded and kept on one page', () => {
  assert.match(smart, /jf-keep mx-auto w-full max-w-\[150mm\]/);
});

test('cost comparisons may break across pages; totals stay kept', () => {
  assert.doesNotMatch(cost, /<section className="jf-keep mt-6">/);
  assert.match(cost, /jf-keep ms-auto/);
});

test('specs manager has no print output of its own', () => {
  assert.doesNotMatch(specs, /window\.print|printable-area|jf-print-doc/);
});
