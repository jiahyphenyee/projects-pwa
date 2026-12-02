import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overviewRows, overviewTotals, dateKey } from '../lib/overview.mjs';
import { quotedValue, readSettings } from '../lib/projectFigures.mjs';

const settings = readSettings();
const today = '2026-12-02';

const projects = [
  { code: 'PRJ-001', address: '1 Tampines St 45 #08-112', status: 'active', propertyType: 'HDB' },
  { code: 'PRJ-002', address: '2 Marine Parade #07-02', status: 'closed' },
  { code: 'PRJ-003', address: '3 Joo Chiat', status: 'on-hold' },
  { code: 'GEN-000', address: 'General expenses', status: 'active' },
];
const costs = [
  { id: 'PC-1', projectCode: 'PRJ-001', amount: 1000, costType: 'material', categoryCode: 'TILE' },
  { id: 'PC-2', projectCode: 'PRJ-002', amount: 6000, costType: 'labour (external)', categoryCode: 'PAINT' },
  { id: 'PC-3', projectCode: 'GEN-000', amount: 999, costType: 'material', categoryCode: '' },
];
const receipted = [
  { id: 'EXP-1', projectCode: 'PRJ-001', amount: 500.5, costType: 'material', category: 'TILE' },
];
const quotes = new Map([
  ['PRJ-001', quotedValue([{ kind: 'quote', contractSum: 10000, lines: [{ service: 'TILE', amount: 10000 }] }])],
  ['PRJ-002', quotedValue([{ kind: 'quote', contractSum: 9000, lines: [{ service: 'PAINT', amount: 9000 }] }])],
]);
const invoiceDocs = new Map([
  ['PRJ-001', [{ kind: 'invoice', number: 'INV-1', total: 2000, due: 2000, date: '2026-10-01', status: 'AUTHORISED' }]],
  ['PRJ-002', [{ kind: 'invoice', number: 'INV-2', total: 9000, due: 0, date: '2026-09-01', status: 'AUTHORISED' }]],
]);

test('one row per real project, GEN-* left out, figures as on the Summary', () => {
  const { rows } = overviewRows({ projects, costs, receipted, quotes, invoiceDocs, today, settings });
  assert.deepEqual(rows.map(r => r.code), ['PRJ-001', 'PRJ-002', 'PRJ-003']);

  const a = rows[0];
  assert.equal(a.completed, false);
  assert.equal(a.cost, 1500.5);
  assert.equal(a.quoted, 10000);
  assert.equal(a.budget, 6500);                       // 10000 × (1 − 0.35)
  assert.equal(a.flag, 'onTrack');                    // 1500.5 / 6500 = 23%
  assert.equal(a.invoiced, 2000);
  assert.equal(a.outstanding, 2000);
  assert.equal(a.notYetInvoiced, 8000);
  assert.equal(a.invoicesToChase, 1);                 // 62 days old: overdue

  const b = rows[1];
  assert.equal(b.completed, true);
  assert.equal(b.profit, 3000);                       // invoiced 9000 − cost 6000
  assert.equal(b.flag, 'belowTarget');                // 33% < 35%

  const c = rows[2];
  assert.equal(c.completed, false);                   // on hold is still ongoing
  assert.equal(c.hasQuote, false);
  assert.equal(c.flag, null);                         // no quote, no budget
});

test('totals add the rows up', () => {
  const { totals } = overviewRows({ projects, costs, receipted, quotes, invoiceDocs, today, settings });
  assert.equal(totals.ongoingCount, 2);
  assert.equal(totals.completedCount, 1);
  assert.equal(totals.quotedOngoing, 10000);
  assert.equal(totals.costOngoing, 1500.5);
  assert.equal(totals.notYetInvoiced, 8000);
  assert.equal(totals.outstanding, 2000);
  assert.equal(totals.averageMargin, 3000 / 9000);
  assert.equal(totals.needsAttention, 0);
  assert.equal(totals.invoicesToChase, 1);
});

test('with Xero unreadable, invoice figures are null, never 0', () => {
  const { rows, totals } = overviewRows({ projects, costs, receipted, quotes, invoiceDocs: null, today, settings });
  assert.equal(rows[0].invoiced, null);
  assert.equal(rows[0].outstanding, null);
  assert.equal(rows[1].profit, null);                 // completed: profit needs invoiced
  assert.equal(totals.averageMargin, null);
});

test('average margin weights completed jobs by what they invoiced', () => {
  const t = overviewTotals([
    { completed: true, invoiced: 1000, profit: 500, flag: 'healthy' },
    { completed: true, invoiced: 9000, profit: 900, flag: 'belowTarget' },
    { completed: false, flag: 'overBudget', quoted: 100, cost: 90 },
  ]);
  assert.equal(t.averageMargin, 1400 / 10000);
  assert.equal(t.needsAttention, 1);
  assert.equal(t.overBudget, 1);
});

test('not yet invoiced never goes negative when a job is billed beyond its quote', () => {
  const t = overviewTotals([
    { completed: false, quoted: 1000, notYetInvoiced: 400, flag: 'onTrack' },
    { completed: false, quoted: 200, notYetInvoiced: -3690, flag: 'overBudget' },
    { completed: false, quoted: null, notYetInvoiced: null, flag: null },
  ]);
  assert.equal(t.notYetInvoiced, 400);
});

test('dateKey sorts Projects-tab dates by date, not by text', () => {
  const dates = ['12 Dec 2025', '9 Jan 2026', '', '2026-03-01'];
  const sorted = [...dates].sort((a, b) => dateKey(b) - dateKey(a));
  assert.deepEqual(sorted, ['2026-03-01', '9 Jan 2026', '12 Dec 2025', '']);
});
