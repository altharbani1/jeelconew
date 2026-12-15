import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../lib/maintenanceSchedule.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const exports = {};
new Script(compiled).runInNewContext({ exports });
const { maintenanceVisitDates, canReplaceMaintenanceVisit } = exports;
const contract = { startDate: '2026-01-01', endDate: '2027-01-01', visitsPerYear: 12 };

assert.equal(maintenanceVisitDates(contract).length, 12);
assert.equal(maintenanceVisitDates({ ...contract, endDate: '2028-01-01' }).length, 24);
assert.equal(maintenanceVisitDates({ ...contract, endDate: '2026-07-01' }).length, 6);
assert.equal(maintenanceVisitDates({ ...contract, startDate: '2024-02-29', endDate: '2025-02-28' }).length, 12);
assert.equal(maintenanceVisitDates(contract).at(-1), '2027-01-01');
const leapCycle = maintenanceVisitDates({ ...contract, startDate: '2024-02-29', endDate: '2028-02-29' });
assert.equal(leapCycle.length, 48);
assert.equal(leapCycle.at(-1), '2028-02-29');
assert.equal(new Set(leapCycle).size, leapCycle.length);
assert.throws(() => maintenanceVisitDates({ ...contract, endDate: contract.startDate }));
assert.throws(() => maintenanceVisitDates({ ...contract, visitsPerYear: 367 }));
assert.throws(() => maintenanceVisitDates({ ...contract, startDate: '' }));
assert.throws(() => maintenanceVisitDates({ ...contract, startDate: '2026-02-30' }));
assert.throws(() => maintenanceVisitDates({ ...contract, visitsPerYear: 1.5 }));
const visit = { scheduledDate: '2026-12-01', status: 'pending', workOrderStatus: 'not_started' };
assert.equal(canReplaceMaintenanceVisit(visit, '2026-11-29'), true);
assert.equal(canReplaceMaintenanceVisit({ ...visit, ticketId: 'TICKET-1' }, '2026-11-29'), false);
assert.equal(canReplaceMaintenanceVisit({ ...visit, workOrderStatus: 'assigned' }, '2026-11-29'), false);
assert.equal(canReplaceMaintenanceVisit({ ...visit, status: 'rescheduled' }, '2026-11-29'), true);
assert.equal(canReplaceMaintenanceVisit({ ...visit, scheduledDate: '2026-11-29' }, '2026-11-29'), true);
for (const status of ['completed', 'missed', 'cancelled']) {
    assert.equal(canReplaceMaintenanceVisit({ ...visit, status }, '2026-11-29'), false);
}
assert.equal(canReplaceMaintenanceVisit({ ...visit, workOrderStatus: 'in_progress' }, '2026-11-29'), false);
assert.equal(canReplaceMaintenanceVisit({ ...visit, scheduledDate: '2026-10-01' }, '2026-11-29'), false);
console.log('PASS: annual and partial-year schedules, date validation, and protected maintenance history');

// Technician counts use the same date buckets as the work-order filters.
const { technicianTotals, visitPeriod } = exports;
const today = '2026-12-15';
const rows = [
  { technicianId:'a', scheduledDate:today, status:'pending', workOrderStatus:'in_progress' },
  { technicianId:'a', scheduledDate:'2026-12-14', status:'rescheduled' },
  { technicianId:'a', scheduledDate:'2026-12-16', status:'pending' },
  { technicianId:'a', scheduledDate:'2026-12-14', status:'completed' },
  { technicianId:'a', scheduledDate:today, status:'cancelled' },
  { technicianId:'b', scheduledDate:today, status:'completed' },
  { scheduledDate:today, status:'pending' },
];
const totals = technicianTotals(rows, today, [
  {employee:'a'}, {employee:'a', approved:today}, {employee:'c'},
]);
assert.deepEqual({...totals.get('a')}, {today:1, completed:1, running:1, overdue:1, upcoming:1, waiting:1});
assert.equal(totals.get('b').waiting, 0);
assert.equal(totals.get('c').waiting, 1);
assert.equal(totals.size, 3);
assert.equal(visitPeriod(rows[4],today), undefined);
