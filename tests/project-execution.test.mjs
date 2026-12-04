import assert from 'node:assert/strict';
import { createProjectPlan, derivePhaseExecution, deriveProjectExecution } from '../lib/projectExecution.ts';

const plan = createProjectPlan('project-1', 'residential', '2026-12-01');
assert.equal(plan.length, 5);
assert.equal(new Set(plan.map(phase => phase.id)).size, plan.length, 'generated phase ids are unique');
assert.ok(plan.every(phase => phase.projectId === 'project-1'));
assert.ok(plan.every(phase => phase.startDate === '2026-12-01' && phase.status === 'not_started'));
assert.deepEqual(plan[0].checklist, []);
assert.deepEqual(plan[0].approvals, []);

const maintenancePlan = createProjectPlan('maintenance-1', 'maintenance');
assert.equal(maintenancePlan.length, 3);
assert.equal(maintenancePlan[0].startDate, '');
assert.equal(new Set([...plan, ...maintenancePlan].map(phase => phase.id)).size, 8);

const latePhase = derivePhaseExecution({
  status: 'in_progress',
  endDate: '2026-12-03',
  progressPercentage: 40,
  checklist: [
    { id: 'done', title: 'Completed check', completed: true },
    { id: 'todo', title: 'Outstanding check', completed: false }
  ],
  approvals: [
    { id: 'awaiting', title: 'Manager approval', status: 'pending' },
    { id: 'rejected', title: 'Quality approval', status: 'rejected' }
  ]
}, '2026-12-04');
assert.equal(latePhase.isLate, true);
assert.equal(latePhase.status, 'in_progress');
assert.deepEqual(latePhase.readiness, {
  ready: false,
  checklistCompleted: 1,
  checklistTotal: 2,
  approvalsPending: 1,
  approvalsRejected: 1
});

const legacyLate = derivePhaseExecution({ status: 'late', endDate: '2026-12-10' }, '2026-12-04');
assert.equal(legacyLate.status, 'in_progress', 'legacy late values normalize to an active status');
assert.equal(legacyLate.isLate, false, 'lateness is derived from the due date, not the stored legacy status');
assert.equal(derivePhaseExecution({ status: 'late', endDate: '2026-12-03' }, '2026-12-04').isLate, true);
assert.equal(derivePhaseExecution({ status: 'completed', endDate: '2026-12-03' }, '2026-12-04').isLate, false);
assert.equal(derivePhaseExecution({ status: 'stopped', endDate: '2026-12-03' }, '2026-12-04').isLate, false);

const ready = derivePhaseExecution({
  checklist: [{ id: 'check', title: 'Ready', completed: true }],
  approvals: [
    { id: 'approved', title: 'Approved', status: 'approved' },
    { id: 'optional', title: 'Optional', status: 'not_required' }
  ]
}, '2026-12-04');
assert.equal(ready.readiness.ready, true);

assert.deepEqual(deriveProjectExecution([], '2026-12-04'), {
  progress: 0,
  latePhaseCount: 0,
  completedPhaseCount: 0,
  totalPhaseCount: 0
});
assert.deepEqual(deriveProjectExecution([
  { status: 'completed', progressPercentage: 50, endDate: '2026-12-01' },
  { status: 'in_progress', progressPercentage: 40, endDate: '2026-12-03' },
  { status: 'not_started', progressPercentage: -20, endDate: '' }
], '2026-12-04'), {
  progress: 47,
  latePhaseCount: 1,
  completedPhaseCount: 1,
  totalPhaseCount: 3
});

console.log('PASS: project execution helpers preserve legacy statuses and derive lateness, readiness, and progress');
