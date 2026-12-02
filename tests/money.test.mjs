import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  expenseRows, needsAssigning, amountFromQuery, matchesQuery,
  filterExpenses, headline, monthsOf, NO_PROJECT,
} from '../lib/money.mjs';

const projects = [
  { code: 'PRJ-001', address: '1 Tampines St 45 #08-112' },
  { code: 'PRJ-002', address: '2 Marine Parade #07-02' },
  { code: 'GEN-000', address: 'General expenses' },
];

const expenses = expenseRows({
  projects,
  costs: [
    { id: 'PC-1', projectCode: 'PRJ-001', date: '2026-11-03', categoryCode: 'TILE', description: 'Tiles', amount: 4800, createdBy: 'William' },
    { id: 'PC-2', projectCode: 'PRJ-002', date: '2026-10-20', categoryCode: '', description: 'Paint', amount: 120.5, createdBy: 'Jia Yee' },
  ],
  receipted: [
    { id: 'EXP-1', projectCode: '', date: '2026-11-10', category: 'TRANS', description: 'Grab', amount: 23.4, payeeName: 'Grab', submittedBy: 'Sumon', status: 'pending' },
    { id: 'EXP-2', projectCode: 'GEN-000', date: '2026-09-01', category: '', description: 'Office rent', amount: 1500, payeeName: 'Landlord', submittedBy: 'William', status: 'approved' },
  ],
});

test('both ledgers in one list, newest first, with addresses', () => {
  assert.deepEqual(expenses.map(r => r.id), ['EXP-1', 'PC-1', 'PC-2', 'EXP-2']);
  assert.equal(expenses[1].address, '1 Tampines St 45 #08-112');
  assert.equal(expenses[0].receipted, true);
  assert.equal(expenses[0].payee, 'Grab');
});

test('needs assigning: no project, or a job expense with no category; GEN-000 never', () => {
  const byId = Object.fromEntries(expenses.map(r => [r.id, needsAssigning(r)]));
  assert.deepEqual(byId, { 'EXP-1': true, 'PC-1': false, 'PC-2': true, 'EXP-2': false });
});

test('an amount matches however it is typed', () => {
  for (const q of ['4800', '$4,800', '4,800.00', '$4800.00']) assert.equal(amountFromQuery(q), 4800, q);
  assert.equal(amountFromQuery('-$80'), -80);
  assert.equal(amountFromQuery('tiles'), null);
  assert.equal(amountFromQuery('4800.123'), null);
  const tiles = expenses.find(r => r.id === 'PC-1');
  assert.ok(matchesQuery(tiles, '$4,800'));
  assert.ok(matchesQuery(tiles, '4800 tampines'));
  assert.ok(!matchesQuery(tiles, '480'));             // an amount is exact, not a prefix
  assert.ok(matchesQuery(expenses.find(r => r.id === 'PC-2'), '120.50'));
});

test('search covers payee, description, submitter, project code and address', () => {
  assert.deepEqual(filterExpenses(expenses, { query: 'grab' }).map(r => r.id), ['EXP-1']);
  assert.deepEqual(filterExpenses(expenses, { query: 'jia' }).map(r => r.id), ['PC-2']);
  assert.deepEqual(filterExpenses(expenses, { query: 'marine' }).map(r => r.id), ['PC-2']);
  assert.deepEqual(filterExpenses(expenses, { query: 'prj-001' }).map(r => r.id), ['PC-1']);
});

test('filters: project (and no project), category, month', () => {
  assert.deepEqual(filterExpenses(expenses, { project: NO_PROJECT }).map(r => r.id), ['EXP-1']);
  assert.deepEqual(filterExpenses(expenses, { project: 'PRJ-001' }).map(r => r.id), ['PC-1']);
  assert.deepEqual(filterExpenses(expenses, { category: 'TRANS' }).map(r => r.id), ['EXP-1']);
  assert.deepEqual(filterExpenses(expenses, { month: '2026-11' }).map(r => r.id), ['EXP-1', 'PC-1']);
  assert.deepEqual(monthsOf(expenses), ['2026-11', '2026-10', '2026-09']);
});

test('headline tiles: expenses in view, needs assigning', () => {
  const inView = filterExpenses(expenses, { month: '2026-11' });
  const h = headline({ expenses, expensesInView: inView });
  assert.deepEqual(h.inView, { count: 2, amount: 4823.4 });
  assert.deepEqual(h.toAssign, { count: 2, amount: 143.9 });
});
