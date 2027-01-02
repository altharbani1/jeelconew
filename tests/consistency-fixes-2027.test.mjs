// Package C (2027-01-02): receivables breakdown, quote derived
// statuses, purchase overpayment, warranty duplicates, project-contract
// linking and customer data-quality detection. Pure derivations plus
// the warranty guard migration on PGlite; no live data is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeReceivables } from '../lib/managerDashboard.mjs';
import {
  customerDataQuality, findWarrantyContractConflict, projectContractWarning,
  purchaseBalance, receivablesBreakdown, resolveProjectContract,
  validateSupplierPayment, warrantyDuplicateGroups,
} from '../lib/consistency.mjs';
import {
  displayQuoteStatus, effectiveQuoteStatus, QUOTE_STATUS_LABELS,
} from '../lib/quotes.mjs';

test('receivables breakdown: invoices + claims = gross, credit nets out', () => {
  // Mirrors the audit shape: invoice balances alone read lower than the
  // headline because open claims were mixed in unexplained.
  const r = computeReceivables({
    invoices: [
      { id: 'i1', number: 'INV-1', customerId: 'c1', customerName: 'عميل أ', grandTotal: 115210, paidAmount: 0, status: 'pending', dueDate: '2027-01-10' },
      { id: 'i2', number: 'INV-2', customerId: 'c2', customerName: 'عميل ب', grandTotal: 1000, paidAmount: 1400, status: 'paid', dueDate: '2027-01-10' },
      { id: 'i3', number: 'INV-3', customerName: 'مسودة', grandTotal: 99999, paidAmount: 0, status: 'draft' },
    ],
    claims: [
      { id: 'cl1', customerId: 'c1', customerName: 'عميل أ', claimAmount: 88000, paidAmount: 0, status: 'submitted' },
      { id: 'cl2', customerId: 'c1', customerName: 'عميل أ', claimAmount: 40000, paidAmount: 0, status: 'approved' },
      { id: 'cl3', customerName: 'عميل ج', claimAmount: 230000, paidAmount: 115000, status: 'pending' },
      { id: 'cl4', customerName: 'ملغاة', claimAmount: 5000, paidAmount: 0, status: 'cancelled' },
    ],
    taxNotes: [],
  }, '2027-01-02');
  assert.equal(r.breakdown.invoiceTotal, 115210);
  assert.equal(r.breakdown.claimTotal, 243000);
  assert.equal(r.breakdown.claimCount, 3);
  assert.equal(r.breakdown.grossTotal, 358210);
  assert.equal(r.breakdown.creditBalance, 400);
  assert.equal(r.total, 357810);
  assert.equal(r.invoiceReceivables + r.claimReceivables, r.grossTotal);
  // Standalone breakdown helper agrees with the embedded one.
  assert.deepEqual(receivablesBreakdown(r.rows), r.breakdown);
  // Per-customer split: statement (invoices) vs claims on top.
  const a = r.customerBalances.find(c => c.customerId === 'c1');
  assert.equal(a.invoiceAmount, 115210);
  assert.equal(a.claimAmount, 128000);
  assert.equal(a.amount, 243210);
});

test('quote status: expired draft reads expired, converted wins over expiry', () => {
  const today = '2027-01-02';
  const draft = { status: 'draft', date: '2026-12-01', validityDays: 15 };
  assert.equal(effectiveQuoteStatus(draft, today), 'expired');
  assert.equal(QUOTE_STATUS_LABELS.expired, 'منتهي الصلاحية');
  const liveDraft = { status: 'draft', date: '2027-01-01', validityDays: 15 };
  assert.equal(effectiveQuoteStatus(liveDraft, today), 'draft');
  const rejected = { status: 'rejected', date: '2026-01-01', validityDays: 15 };
  assert.equal(effectiveQuoteStatus(rejected, today), 'rejected');
  const converted = {
    status: 'accepted', date: '2026-01-01', validityDays: 15,
    convertedContractNumber: 'CON-1',
  };
  assert.equal(effectiveQuoteStatus(converted, today), 'converted');
  assert.equal(QUOTE_STATUS_LABELS.converted, 'محوَّل');
  // Conversion discovered from the linked contract even when the link
  // was never saved back onto the quote.
  const accepted = { status: 'accepted', date: '2026-01-01', validityDays: 15 };
  assert.equal(displayQuoteStatus(accepted, [], [{ id: 'k1', data: { quoteId: 'q1', number: 'CON-2' } }], 'q1', today), 'converted');
  assert.equal(displayQuoteStatus(accepted, [], [], 'q1', today), 'expired');
});

test('purchase overpayment: credit balance shown, excess payment blocked', () => {
  const invoice = { id: 'p1', number: 'PUR-1', grandTotal: 2017.10, status: 'paid' };
  const payments = [{ id: 'pay1', invoiceId: 'p1', amount: 2018 }];
  const balance = purchaseBalance(invoice, payments);
  assert.equal(balance.paid, 2018);
  assert.equal(balance.due, 0);
  assert.equal(balance.overpaid, 0.9);
  assert.equal(balance.isOverpaid, true);

  const dueInvoice = { id: 'p2', grandTotal: 1000, status: 'partial' };
  const partial = [{ id: 'pay2', invoiceId: 'p2', amount: 600 }];
  const blocked = validateSupplierPayment({ amount: 500, invoice: dueInvoice, payments: partial });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.due, 400);
  assert.equal(blocked.overBy, 100);
  assert.match(blocked.reason, /تتجاوز متبقي الفاتورة/);
  assert.equal(validateSupplierPayment({ amount: 400, invoice: dueInvoice, payments: partial }).ok, true);
  // Editing the existing payment itself is not double-counted.
  assert.equal(validateSupplierPayment({
    amount: 1000, invoice: dueInvoice, payments: partial, exceptPaymentId: 'pay2',
  }).ok, true);
  // Unlinked advance payment stays allowed.
  assert.equal(validateSupplierPayment({ amount: 5000, invoice: null, payments: [] }).ok, true);
});

test('warranty duplicates: contract key, legacy fallback, conflict check', () => {
  const warranties = [
    { id: 'w1', certificateNumber: 'WR-1', contractId: 'k1', contractNumber: 'CON-1', customerName: 'أ', projectName: 'برج', machineNumber: 'M1' },
    { id: 'w2', certificateNumber: 'WR-2', contractId: 'k1', contractNumber: 'CON-1', customerName: 'أ', projectName: 'برج', machineNumber: 'M1' },
    { id: 'w3', certificateNumber: 'WR-3', customerName: 'ب', projectName: 'مبنى', machineNumber: 'M9' },
    { id: 'w4', certificateNumber: 'WR-4', customerName: 'ب ', projectName: 'مبنى', machineNumber: 'm9' },
    { id: 'w5', certificateNumber: 'WR-5', contractId: 'k2', customerName: 'ج', projectName: 'فندق', machineNumber: 'M2' },
  ];
  const groups = warrantyDuplicateGroups(warranties);
  assert.equal(groups.length, 2);
  assert.equal(groups.find(g => g.byContract).certificateNumbers.join(','), 'WR-1,WR-2');
  assert.equal(groups.find(g => !g.byContract).certificateNumbers.join(','), 'WR-3,WR-4');
  // New certificate for an occupied contract conflicts; a free one does not.
  assert.equal(findWarrantyContractConflict(
    { id: 'w9', contractId: 'k1' }, warranties).certificateNumber, 'WR-1');
  assert.equal(findWarrantyContractConflict(
    { id: 'w9', contractNumber: ' con-1 ' }, warranties).certificateNumber, 'WR-1');
  assert.equal(findWarrantyContractConflict({ id: 'w9', contractId: 'k3' }, warranties), null);
  assert.equal(findWarrantyContractConflict({ id: 'w9' }, warranties), null);
  // The certificate itself never conflicts with itself.
  assert.equal(findWarrantyContractConflict(warranties[4], warranties), null);
});

test('project contract linking: number fallback, ambiguity, warnings', () => {
  const contracts = [
    { id: 'k1', data: { id: 'k1', number: 'CON-1', valueBeforeTax: 100000 } },
    { id: 'k2', number: 'CON-2', valueBeforeTax: 50000 },
    { id: 'k3', number: 'CON-2', valueBeforeTax: 60000 },
  ];
  assert.equal(resolveProjectContract({ contractId: 'k1' }, contracts).linkedBy, 'id');
  const byNumber = resolveProjectContract({ contractNumber: 'CON-1' }, contracts);
  assert.equal(byNumber.linkedBy, 'number');
  assert.equal(byNumber.contract.valueBeforeTax, 100000);
  assert.equal(resolveProjectContract({ contractNumber: 'CON-2' }, contracts).ambiguous, true);
  assert.equal(resolveProjectContract({ contractNumber: 'CON-404' }, contracts).missing, true);
  assert.match(projectContractWarning({ status: 'in_progress' }, contracts), /لا عقد مرتبط/);
  assert.match(projectContractWarning({ status: 'not_started', contractNumber: 'CON-2' }, contracts), /مكرر/);
  assert.equal(projectContractWarning({ status: 'completed' }, contracts), '');
  assert.equal(projectContractWarning({ status: 'in_progress', contractNumber: 'CON-1' }, contracts), '');
});

test('customer data quality: flags only, counts per category', () => {
  const quality = customerDataQuality([
    { id: '1', fullName: 'تجربة', phone: '0500000001', type: 'individual' },
    { id: '2', fullName: 'أب', phone: '', type: 'individual' },
    { id: '3', fullName: 'شركة النور للمقاولات', phone: '12345', type: 'individual' },
    { id: '4', fullName: 'محمد سالم', phone: '0512345678', type: 'individual' },
    { id: '5', fullName: 'محمد سالم', phone: '+966512345678', type: 'individual' },
    { id: '6', fullName: 'شركة الأفق', phone: '0598765432', type: 'company', companyName: 'الأفق' },
    { id: '7', fullName: 'سارة خالد', phone: '0555555555', type: 'individual', companyName: 'مؤسسة سارة' },
  ]);
  assert.equal(quality.total, 7);
  assert.equal(quality.counts.shortOrTestName, 2);
  assert.equal(quality.counts.duplicateName, 2);
  assert.equal(quality.counts.companyAsIndividual, 2);
  assert.equal(quality.counts.missingPhone, 1);
  assert.equal(quality.counts.invalidPhone, 1);
  assert.equal(quality.counts.duplicatePhone, 2);
  assert.equal(quality.flaggedCount, 6);
});

test('migration: second certificate per contract blocked, legacy duplicates editable', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec(`create table public.jilco_realtime_data (
      collection text not null, record_id text not null,
      data jsonb not null default '{}'::jsonb, company_id uuid,
      primary key (collection, record_id))`);
    const company = '11111111-1111-1111-1111-111111111111';
    const insert = (id, data, co = company) => db.query(
      'insert into public.jilco_realtime_data values ($1,$2,$3,$4)',
      ['jilco_warranties_archive', id, JSON.stringify(data), co]);
    // Legacy duplicates exist BEFORE the migration: it must still apply.
    await insert('w1', { certificateNumber: 'WR-1', contractId: 'k1', contractNumber: 'CON-1' });
    await insert('w2', { certificateNumber: 'WR-2', contractId: 'k1', contractNumber: 'CON-1' });
    await db.exec(readFileSync(new URL(
      '../supabase/migrations/20270102180000_consistency_statuses.sql', import.meta.url), 'utf8'));
    // New certificate for the occupied contract is blocked (id and number).
    await assert.rejects(insert('w3', { certificateNumber: 'WR-3', contractId: 'k1' }), /already exists/);
    await assert.rejects(insert('w4', { certificateNumber: 'WR-4', contractNumber: ' con-1 ' }), /already exists/);
    // Free contract and unlinked certificates still insert.
    await insert('w5', { certificateNumber: 'WR-5', contractId: 'k2', contractNumber: 'CON-2' });
    await insert('w6', { certificateNumber: 'WR-6', customerName: 'بدون عقد' });
    await insert('w7', { certificateNumber: 'WR-7', customerName: 'بدون عقد آخر' });
    // Another company may reuse the same contract id.
    await insert('w8', { certificateNumber: 'WR-8', contractId: 'k1' },
      '22222222-2222-2222-2222-222222222222');
    // Editing a legacy duplicate without changing its contract works.
    await db.query(
      `update public.jilco_realtime_data
       set data = data || '{"notes":"مراجعة"}'::jsonb where record_id = 'w1'`);
    // Moving a certificate onto an occupied contract is blocked.
    await assert.rejects(db.query(
      `update public.jilco_realtime_data
       set data = data || '{"contractId":"k1","contractNumber":"CON-1"}'::jsonb
       where record_id = 'w5'`), /already exists/);
    const count = await db.query('select count(*)::int as n from public.jilco_realtime_data');
    assert.equal(count.rows[0].n, 6);
  } finally {
    await db.close();
  }
});
