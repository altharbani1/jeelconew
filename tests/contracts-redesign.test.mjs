import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  amendmentChangeSummary, canEditContract, contractAmountsFromBeforeTax,
  contractAmountsFromTotal, contractClaimTotals, contractNumberTaken,
  contractTransitions, createAmendment, hasOpenAmendment, nextContractNumber,
  normalizeContractData, paymentTermAmounts, validatePaymentTerms,
} from '../lib/contracts.mjs';

const terms = [
  { name: 'الأولى', percentage: 40 }, { name: 'الثانية', percentage: 30 },
  { name: 'الثالثة', percentage: 20 }, { name: 'الرابعة', percentage: 10 },
];

test('contract value policy: before tax, then 15%, then total', () => {
  assert.deepEqual(contractAmountsFromBeforeTax(250000), {
    valueBeforeTax: 250000, taxAmount: 37500, totalValue: 287500,
  });
  assert.deepEqual(contractAmountsFromTotal(287500), {
    valueBeforeTax: 250000, taxAmount: 37500, totalValue: 287500,
  });
});

test('legacy contracts read as approved with VAT split from stored total', () => {
  const legacy = normalizeContractData({ number: 'FA-451', totalValue: 412000, paymentTerms: terms });
  assert.equal(legacy.status, 'approved');
  assert.equal(legacy.totalValue, 412000);
  assert.equal(legacy.valueBeforeTax + legacy.taxAmount, 412000);
  assert.equal(canEditContract(legacy), false);
});

test('payment terms must total exactly 100% with amounts summing to total', () => {
  assert.equal(validatePaymentTerms(terms), '');
  assert.match(validatePaymentTerms([{ name: 'أ', percentage: 60 }]), /100%/);
  assert.match(validatePaymentTerms([{ name: '', percentage: 100 }]), /اسم/);
  const amounts = paymentTermAmounts(
    [{ name: 'أ', percentage: 33.33 }, { name: 'ب', percentage: 33.33 }, { name: 'ج', percentage: 33.34 }],
    100000);
  assert.equal(amounts.reduce((sum, term) => sum + term.amount, 0), 100000);
});

test('numbering reserves max FA + 1 and never reuses a deleted number', () => {
  assert.equal(nextContractNumber([]), 'FA-451');
  assert.equal(nextContractNumber([
    { data: { number: 'FA-451' } }, { data: { number: 'FA-453' } },
  ]), 'FA-454');
  assert.equal(contractNumberTaken([{ id: 'x', data: { number: 'FA-452' } }], 'FA-452'), true);
  assert.equal(contractNumberTaken([{ id: 'x', data: { number: 'FA-452' } }], 'FA-452', 'x'), false);
});

test('claims link by contract id or number; remaining excludes cancelled', () => {
  const contract = { id: 'c1', number: 'FA-452', totalValue: 287500 };
  const claims = [
    { id: '1', contractId: 'c1', claimAmount: 115000, status: 'paid' },
    { id: '2', contractNumber: 'FA-452', claimAmount: 57500, status: 'pending' },
    { id: '3', contractId: 'c1', claimAmount: 99999, status: 'cancelled' },
    { id: '4', contractId: 'other', claimAmount: 5000, status: 'pending' },
  ];
  const totals = contractClaimTotals(claims, contract);
  assert.equal(totals.claimedAmount, 172500);
  assert.equal(totals.paidAmount, 115000);
  assert.equal(totals.remainingAmount, 115000);
  assert.equal(totals.claimedPercentage, 60);
});

test('lifecycle transitions and amendment-only editing', () => {
  assert.deepEqual(contractTransitions({ status: 'draft' }), ['approved', 'cancelled']);
  assert.deepEqual(contractTransitions({ status: 'approved' }), ['active', 'cancelled']);
  assert.deepEqual(contractTransitions({ status: 'active' }), ['ended', 'cancelled']);
  assert.deepEqual(contractTransitions({ status: 'ended' }), []);
  assert.equal(canEditContract({ status: 'draft', amendments: [] }), true);
  assert.equal(canEditContract({ status: 'active', amendments: [] }), false);

  const contract = normalizeContractData({
    number: 'FA-452', status: 'active', totalValue: 287500, paymentTerms: terms,
    secondPartyName: 'شركة أنظمة المدينة للمقاولات', location: 'الرياض',
  });
  const amendment = createAmendment(contract, 'إضافة مصعد', '2026-12-31', 'a1');
  assert.equal(amendment.number, 'FA-452/م1');
  assert.equal(amendment.previousTotalValue, 287500);
  const withAmendment = { ...contract, amendments: [amendment] };
  assert.equal(hasOpenAmendment(withAmendment), true);
  assert.equal(canEditContract(withAmendment), true);
  const changed = { ...withAmendment, totalValue: 345000, elevatorCount: 3 };
  assert.deepEqual(amendmentChangeSummary(amendment.snapshot, changed), ['قيمة العقد', 'عدد المصاعد']);
});

test('contract module prints settings identity, never the old wrong numbers', () => {
  const source = readFileSync(new URL('../components/ContractModule.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /١٠١٠٧٢٤٥٨٢|٣١٠٢٤٥٦٧٨٩٠٠٠٠٣|1010724582|310245678900003/);
  assert.match(source, /config\.commercialRegistration/);
  assert.match(source, /config\.taxNumber/);
  assert.match(source, /احفظ العقد أولًا/);
  assert.match(source, /jf-contract-document/);
  const migration = readFileSync(
    new URL('../supabase/migrations/20261231033000_contracts_lifecycle.sql', import.meta.url), 'utf8');
  assert.match(migration, /contracts_company_number_uidx/);
  assert.match(migration, /guard_contract_lifecycle/);
});
