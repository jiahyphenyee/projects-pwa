import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LABOUR_BUDGET_HEADERS, toBudgetRow, latestBudgets, budgetFlag, budgetVsActual, checkBudgetEntry, changedEntries,
} from '../lib/labourBudget.mjs';
import { readSettings } from '../lib/projectFigures.mjs';

const settings = readSettings();
const sheet = [
  ['LBB-0001', 'PRJ-001', '', 'Painter',     10, 'A', '2026-12-13T09:00:00+08:00', ''],
  ['LBB-0002', 'PRJ-001', '', 'Electrician', 4,  'A', '2026-12-13T09:00:00+08:00', ''],
  ['LBB-0003', 'PRJ-002', '', 'Painter',     6,  'A', '2026-12-13T09:00:00+08:00', ''],
  ['LBB-0004', 'PRJ-001', '', 'painter',     12, 'B', '2026-12-14T09:00:00+08:00', 'more walls'],
  ['LBB-0005', 'PRJ-001', '', 'Electrician', 0,  'B', '2026-12-14T09:00:00+08:00', ''],
  ['LBB-0006', 'PRJ-001', 'Q-0007', 'Plumber', 2, 'B', '2026-12-14T09:00:00+08:00', ''],
  ['LBB-0007', 'PRJ-001', '', 'Plumber',     '1.5', 'B', '2026-12-14T09:00:00+08:00', ''],
].map(toBudgetRow);

test('the headers are the spec\'s, in order', () => {
  assert.deepEqual(LABOUR_BUDGET_HEADERS,
    ['budget_id', 'project_code', 'quote_id', 'trade', 'planned_days', 'set_by', 'set_at', 'note']);
});

test('the latest row per quote and trade wins; 0 removes; whole job and per quote add up', () => {
  const b = latestBudgets(sheet, 'PRJ-001');
  assert.deepEqual(Object.fromEntries(b), { painter: 12, Plumber: 3.5 });   // the latest spelling
  assert.deepEqual(Object.fromEntries(latestBudgets(sheet, 'PRJ-002')), { Painter: 6 });
  assert.equal(latestBudgets(sheet, 'PRJ-009').size, 0);
});

test('Watch at 80% of the days, Over past 100%, from the job\'s own thresholds', () => {
  assert.equal(budgetFlag(7.9, 10, settings), 'ok');
  assert.equal(budgetFlag(8, 10, settings), 'watch');
  assert.equal(budgetFlag(10, 10, settings), 'watch');
  assert.equal(budgetFlag(10.5, 10, settings), 'over');
  assert.equal(budgetFlag(3, 0, settings), null);
  assert.equal(budgetFlag(6, 10, { ...settings, watchLevelPct: 60 }), 'watch');
});

test('budget against actual lists every trade with either, and the days left', () => {
  const rows = budgetVsActual(new Map([['Painter', 12], ['Plumber', 2]]),
    [{ trade: 'painter', days: 13 }, { trade: 'Electrician', days: 2 }], settings);
  assert.deepEqual(rows, [
    { trade: 'painter', actualDays: 13, budgetDays: 12, daysLeft: -1, flag: 'over' },
    { trade: 'Electrician', actualDays: 2, budgetDays: null, daysLeft: null, flag: null },
    { trade: 'Plumber', actualDays: 0, budgetDays: 2, daysLeft: 2, flag: 'ok' },
  ]);
});

test('entries are checked: plain trade names, 0 to 999 days, whole or half days', () => {
  assert.deepEqual(checkBudgetEntry({ trade: ' Painter ', plannedDays: '2.5' }), { trade: 'Painter', plannedDays: 2.5, note: '' });
  assert.equal(checkBudgetEntry({ trade: 'Painter', plannedDays: '' }).plannedDays, 0);
  assert.match(checkBudgetEntry({ trade: 'Painter', plannedDays: '2.3' }).error, /half/);
  assert.match(checkBudgetEntry({ trade: 'Painter', plannedDays: '-1' }).error, /0 to 999/);
  assert.match(checkBudgetEntry({ trade: 'Painter', plannedDays: 'ten' }).error, /0 to 999/);
  assert.match(checkBudgetEntry({ trade: '=HYPERLINK("x")', plannedDays: 1 }).error, /plain name/);
  assert.match(checkBudgetEntry({ trade: '', plannedDays: 1 }).error, /plain name/);
});

test('only changed trades are written', () => {
  const current = new Map([['Painter', 12], ['Plumber', 3.5]]);
  const entries = [
    { trade: 'painter', plannedDays: 12 },     // same
    { trade: 'Plumber', plannedDays: 0 },      // removed
    { trade: 'Carpenter', plannedDays: 0 },    // never set: nothing to remove
    { trade: 'Aircon', plannedDays: 3 },       // new
  ];
  assert.deepEqual(changedEntries(entries, current).map(e => e.trade), ['Plumber', 'Aircon']);
});
