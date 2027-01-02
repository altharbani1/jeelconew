import assert from 'node:assert/strict';
import {
  computeProjectFinance, contractAmounts, distributePhaseDates, laborAllocationAmount,
  nextProjectNumber, visibleProjectsForUser,
} from '../lib/projectFinance.mjs';

assert.deepEqual(contractAmounts(100000), { beforeTax: 100000, tax: 15000, total: 115000 });
assert.equal(nextProjectNumber([{ number: 'PRJ-2027-001' }, { number: 'PRJ-2026-009' }], 2027), 'PRJ-2027-002');
assert.equal(nextProjectNumber([], 2027), 'PRJ-2027-001');

const phases = distributePhaseDates(
  [{ id: 'a' }, { id: 'b' }, { id: 'c' }], '2027-01-01', '2027-01-31');
assert.equal(phases[0].startDate, '2027-01-01');
assert.ok(phases[1].startDate > phases[0].startDate && phases[1].endDate > phases[1].startDate);
assert.equal(phases[2].endDate, '2027-01-31');

assert.equal(laborAllocationAmount(
  { basicSalary: 6000, housingAllowance: 1500, transportAllowance: 500, otherAllowances: 0 },
  { days: 15 }), 4000);
assert.equal(laborAllocationAmount({ basicSalary: 8000 }, { hours: 8 }), 266.67);

const project = {
  id: 'PRJ-1', number: 'PRJ-2027-001', name: 'برج', clientName: 'عميل',
  contractId: 'C-1', contractValueBeforeTax: 200000, totalExpectedCost: 120000,
  costBudget: { purchases: 60000, materials: 10000, subcontracts: 30000, labor: 15000, expenses: 5000 },
  laborAllocations: [{ id: 'L1', employeeId: 'E1', employeeName: 'فني', month: '2027-01', days: 10, amount: 3000, paid: true }],
};
const finance = computeProjectFinance({
  project,
  contract: { id: 'C-1', valueBeforeTax: 200000, totalValue: 230000 },
  claims: [
    { id: 'CL1', projectId: 'PRJ-1', claimAmount: 57500, status: 'paid' },
    { id: 'CL2', contractId: 'C-1', claimAmount: 23000, status: 'pending' },
    { id: 'CL3', projectId: 'OTHER', claimAmount: 999, status: 'paid' },
  ],
  invoices: [
    { id: 'I1', number: 'INV-1', projectId: 'PRJ-1', grandTotal: 57500, paidAmount: 57500, status: 'paid' },
    { id: 'I2', number: 'INV-2', projectId: 'PRJ-1', grandTotal: 23000, paidAmount: 0, status: 'pending' },
  ],
  receipts: [{ id: 'R1', number: 'RC-1', invoiceId: 'INV-1', amount: 57500 }],
  purchases: [
    { id: 'P1', number: 'PUR-1', projectId: 'PRJ-1', totalAmount: 40000, taxAmount: 6000, grandTotal: 46000, paidAmount: 23000, status: 'partial' },
    { id: 'P2', number: 'PUR-2', projectId: 'PRJ-1', totalAmount: 10000, taxAmount: 1500, grandTotal: 11500, paidAmount: 0, status: 'draft' },
  ],
  subcontracts: [{
    id: 'S1', number: 'SUB-1', projectId: 'PRJ-1', subcontractorName: 'مقاول', totalAmount: 30000, status: 'active',
    payments: [
      { id: 'SP1', grossWorkValue: 12000, amount: 11000, status: 'paid' },
      { id: 'SP2', grossWorkValue: 3000, amount: 3000, status: 'approved' },
    ],
  }],
  expenses: [{ id: 'E1', number: 'PV-1', projectId: 'PRJ-1', amount: 2000, description: 'نقل' }],
  inventoryTransactions: [
    { id: 'M1', type: 'out', referenceSource: 'project', referenceId: 'PRJ-1', productName: 'كابل', quantity: 10, unitCost: 100 },
    { id: 'M2', type: 'out', referenceSource: 'project', referenceId: 'PRJ-1', productName: 'قديم', quantity: 1 },
  ],
});
assert.equal(finance.revenue.total, 230000);
assert.equal(finance.claimed, 80500, 'claims link by projectId and legacy contractId');
assert.equal(finance.invoiced, 80500);
assert.equal(finance.collected, 57500);
assert.equal(finance.receivable, 23000);
assert.equal(finance.receipts.length, 1);
assert.equal(finance.categories.purchases.actual, 40000, 'draft purchase is committed, not actual');
assert.equal(finance.categories.purchases.committed, 10000, 'draft only; approved unpaid half is actual, not double-counted');
assert.equal(finance.categories.materials.actual, 1000);
assert.equal(finance.unknownMaterialCosts, 1);
assert.equal(finance.categories.subcontracts.actual, 15000);
assert.equal(finance.categories.subcontracts.committed, 15000);
assert.equal(finance.categories.labor.actual, 3000);
assert.equal(finance.actualCost, 40000 + 1000 + 15000 + 3000 + 2000);
assert.equal(finance.profit, 200000 - finance.actualCost, 'unknown material cost makes margin partial, not invisible');
assert.equal(finance.marginPartial, true);
assert.equal(finance.complete, false);
assert.ok(finance.margin != null && finance.forecastMargin != null);
assert.equal(finance.cashPaid, 23000 + 11000 + 3000 + 2000);
assert.equal(finance.cashFlow, 57500 - finance.cashPaid);
assert.equal(finance.categories.purchases.variance, 60000 - 40000 - 10000);
assert.ok(finance.rows.every(row => row.source && row.category));

const noRevenue = computeProjectFinance({ project: { id: 'X' } });
assert.equal(noRevenue.profit, null, 'no margin without contract value');
assert.equal(noRevenue.margin, null);

const budgetedNew = computeProjectFinance({ project: {
  id: 'NEW', contractValueBeforeTax: 100000,
  costBudget: { purchases: 50000, materials: 5000, subcontracts: 10000, labor: 5000, expenses: 0 },
} });
assert.equal(budgetedNew.forecastCost, 70000, 'forecast starts from budget, not zero spend');
assert.equal(budgetedNew.forecastMargin, 30);
assert.equal(budgetedNew.profit, null, 'no actual profit before recorded cost');

const noCostEvidence = computeProjectFinance({ project: {
  id: 'EMPTY', contractValueBeforeTax: 100000,
} });
assert.equal(noCostEvidence.forecastMargin, null, 'no false 100% margin without budget or cost');

const tech = { id: 'U1', role: 'technician' };
const visible = visibleProjectsForUser(
  [{ id: 'A', managerId: 'U1' }, { id: 'B', teamMemberIds: ['U1'] }, { id: 'C' }, { id: 'D' }],
  [{ id: 'ph', projectId: 'D', assignedTo: 'U1' }], tech);
assert.deepEqual(visible.map(p => p.id), ['A', 'B', 'D']);
assert.equal(visibleProjectsForUser([{ id: 'C' }], [], { id: 'M', role: 'manager' }).length, 1);

console.log('PASS: project finance links documents, costs, margin, cash flow and technician visibility');
