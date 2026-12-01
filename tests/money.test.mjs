import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  expenseRows, needsAssigning, invoiceRows, withAges, amountFromQuery, matchesQuery,
  filterExpenses, filterInvoices, invoiceTotals, headline, monthsOf, NO_PROJECT,
} from '../lib/money.mjs';
import { readSettings } from '../lib/projectFigures.mjs';

const settings = readSettings();
const today = '2026-12-02';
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

const docs = [
  { kind: 'invoice', id: 'x1', number: 'INV-1', reference: '1 Tampines St 45 #08-112', contact: 'Tan', status: 'AUTHORISED', date: '2026-11-25', total: 4800, due: 4800 },
  { kind: 'invoice', id: 'x2', number: 'INV-2', reference: 'Marine', contact: 'Lim', status: 'AUTHORISED', date: '2026-10-01', total: 2000, due: 500 },
  { kind: 'invoice', id: 'x3', number: 'INV-3', reference: '?', contact: 'Ong', status: 'PAID', date: '2026-08-01', total: 900, due: 0 },
  { kind: 'invoice', id: 'x4', number: 'INV-4', reference: '?', contact: 'Ong', status: 'DRAFT', date: '2026-11-30', total: 700, due: 700 },
  { kind: 'credit', id: 'c1', number: 'CN-1', reference: '?', contact: 'Ong', status: 'AUTHORISED', date: '2026-11-01', total: 100, due: 0 },
];
const assigned = new Map([
  [docs[0], { codes: ['PRJ-001'] }],
  [docs[1], { codes: ['PRJ-002'] }],
  [docs[2], { codes: ['PRJ-001', 'PRJ-002'] }],
  [docs[3], { codes: [] }],
  [docs[4], { codes: ['PRJ-001'] }],
]);
const invoices = withAges(invoiceRows(docs, assigned, projects), today, settings);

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

test('invoices on one project are assigned; ambiguous and unmatched are not, never guessed', () => {
  const byNo = Object.fromEntries(invoices.map(r => [r.number, r]));
  assert.equal(byNo['INV-1'].projectCode, 'PRJ-001');
  assert.equal(byNo['INV-3'].projectCode, '');
  assert.deepEqual(byNo['INV-3'].candidates, ['PRJ-001', 'PRJ-002']);
  assert.equal(byNo['INV-4'].projectCode, '');
  assert.deepEqual(byNo['INV-4'].candidates, []);
  assert.equal(byNo['INV-1'].state, 'unpaid');        // 7 days
  assert.equal(byNo['INV-2'].state, 'overdue');       // 62 days
  assert.equal(byNo['INV-3'].state, 'paid');
  assert.equal(byNo['INV-4'].state, 'draft');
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
  assert.deepEqual(filterInvoices(invoices, { query: 'inv-2' }).map(r => r.number), ['INV-2']);
  assert.deepEqual(filterInvoices(invoices, { query: '500' }).map(r => r.number), ['INV-2']);   // amount due
  assert.deepEqual(filterInvoices(invoices, { query: 'prj-002' }).map(r => r.number), ['INV-2', 'INV-3']);  // candidate too
});

test('filters: project (and no project), category, month, paid', () => {
  assert.deepEqual(filterExpenses(expenses, { project: NO_PROJECT }).map(r => r.id), ['EXP-1']);
  assert.deepEqual(filterExpenses(expenses, { project: 'PRJ-001' }).map(r => r.id), ['PC-1']);
  assert.deepEqual(filterExpenses(expenses, { category: 'TRANS' }).map(r => r.id), ['EXP-1']);
  assert.deepEqual(filterExpenses(expenses, { month: '2026-11' }).map(r => r.id), ['EXP-1', 'PC-1']);
  assert.deepEqual(filterInvoices(invoices, { paid: 'paid' }).map(r => r.number), ['INV-3']);
  assert.deepEqual(filterInvoices(invoices, { paid: 'unpaid' }).map(r => r.number), ['INV-1', 'INV-2']);
  assert.deepEqual(filterInvoices(invoices, { project: NO_PROJECT }).map(r => r.number), ['INV-4', 'INV-3']);
  assert.deepEqual(monthsOf(expenses, invoices), ['2026-11', '2026-10', '2026-09', '2026-08']);
});

test('totals: drafts listed not counted, credits subtract; headline tiles', () => {
  assert.deepEqual(invoiceTotals(invoices), { total: 4800 + 2000 + 900 - 100, due: 5300 });
  const inView = filterExpenses(expenses, { month: '2026-11' });
  const h = headline({ expenses, invoices, expensesInView: inView });
  assert.deepEqual(h.inView, { count: 2, amount: 4823.4 });
  assert.deepEqual(h.toAssign, { count: 2, amount: 143.9 });
  assert.deepEqual(h.unpaid, { count: 2, amount: 5300 });
  assert.deepEqual(h.toChase, { count: 1, amount: 500 });
});
