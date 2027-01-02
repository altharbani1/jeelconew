import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  canConvertQuote, effectiveQuoteStatus, isQuoteLocked, nextQuoteNumber,
  normalizeQuoteDetails, quoteAmounts, quoteConversionState, quoteExpiryDate,
  quoteVersionNumber,
} from '../lib/quotes.mjs';

test('amounts: gross, discount, before VAT, 15%, inclusive total', () => {
  const a = quoteAmounts([
    { quantity: 2, unitPrice: 1000, discount: 200 },
    { quantity: 1, unitPrice: 500, discount: 9999 },
  ]);
  assert.deepEqual(a, { grossSubtotal: 2500, discountTotal: 700, subtotal: 1800, taxAmount: 270, grandTotal: 2070 });
});

test('validity days and expiry derive from legacy text', () => {
  assert.equal(normalizeQuoteDetails({ validity: '15 يوماً', date: '2026-12-31' }).expiryDate, '2027-01-15');
  assert.equal(quoteExpiryDate('2026-12-31', 30), '2027-01-30');
  assert.equal(normalizeQuoteDetails({ taxRate: 5 }).taxRate, 15);
});

test('expired is derived and blocks conversion; sent is locked', () => {
  const sent = { status: 'sent', date: '2026-12-01', validityDays: 15 };
  assert.equal(effectiveQuoteStatus(sent, '2026-12-31'), 'expired');
  assert.equal(isQuoteLocked(sent), true);
  assert.equal(canConvertQuote({ ...sent, status: 'accepted' }, '2026-12-31').ok, false);
  assert.equal(canConvertQuote({ status: 'accepted', date: '2026-12-31', validityDays: 15 }, '2026-12-31').ok, true);
  assert.equal(canConvertQuote({ status: 'sent', date: '2026-12-31' }).ok, false);
});

test('numbering and versions', () => {
  assert.equal(nextQuoteNumber([{ details: { number: 'Q-2026-009' } }, { details: { number: 'Q-2026-010-V2' } }], 2026), 'Q-2026-011');
  assert.equal(quoteVersionNumber('Q-2026-010', 2), 'Q-2026-010-V2');
  assert.equal(quoteVersionNumber('Q-2026-010-V2', 3), 'Q-2026-010-V3');
});

test('conversion state finds linked invoice and contract by id', () => {
  const state = quoteConversionState({}, [{ number: 'INV-1', quoteId: 'q1' }],
    [{ data: { number: 'FA-452', quoteId: 'q1' } }], 'q1');
  assert.deepEqual(state, { invoiceNumber: 'INV-1', contractNumber: 'FA-452' });
});

test('UI and migration carry the approved design guards', () => {
  const moduleSource = readFileSync(new URL('../components/QuoteModule.tsx', import.meta.url), 'utf8');
  const sidebar = readFileSync(new URL('../components/Sidebar.tsx', import.meta.url), 'utf8');
  const preview = readFileSync(new URL('../components/QuotePreview.tsx', import.meta.url), 'utf8');
  const migration = readFileSync(new URL('../supabase/migrations/20261231034500_quotes_lifecycle.sql', import.meta.url), 'utf8');
  assert.match(moduleSource, /احفظ العرض أولًا/);
  assert.match(moduleSource, /اختر عميلًا مسجلًا/);
  assert.match(sidebar, /خصم البند/);
  assert.match(sidebar, /fieldset disabled=\{locked\}/);
  assert.doesNotMatch(preview, /gold-/);
  assert.match(preview, /مسودة غير مرسلة/);
  assert.match(migration, /guard_quote_lifecycle/);
  assert.match(migration, /invoices_company_quote_uidx/);
});

test('quote loader keeps the original record id after reload so edits save in place', () => {
  const cloud = readFileSync(new URL('../services/cloudService.ts', import.meta.url), 'utf8');
  const loader = cloud.slice(cloud.indexOf("collection === 'jilco_quotes_archive'"), cloud.indexOf('const phase3Collections'));
  // Row spread first, legacy id re-asserted after it: the database row id
  // must never replace the original record id, or an edit after reload is
  // inserted as a new quote and collides with the unique number index.
  assert.match(loader, /\.\.\.row,\s*\n(?:\s*\/\/[^\n]*\n)*\s*id: row\.legacy_id \|\| row\.id,/);
  const row = { id: 'db-uuid', legacy_id: 'Q-2027-001', number: 'Q-2027-001' };
  assert.equal({ ...row, id: row.legacy_id || row.id }.id, 'Q-2027-001');
  // Sibling relational loaders assert the legacy id explicitly too.
  assert.match(cloud, /id: row\.legacy_id \|\| row\.id,\n\s+fullName: row\.full_name/);
  assert.match(cloud, /id: row\.legacy_id \|\| row\.id, number: row\.number, date: row\.date, dueDate: row\.due_date/);
  assert.match(cloud, /\.\.\.meta,\s*\n\s+id: row\.legacy_id \|\| row\.id,/);
});
