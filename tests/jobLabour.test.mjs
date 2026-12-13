import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJobLabour, summariseJobLabour, labourByProject, isEstimate } from '../lib/jobLabour.mjs';
import { costSplit, serviceBreakdown, projectFigures, timesheetLine, TIMESHEET_LABOUR } from '../lib/projectFigures.mjs';
import { overviewRows } from '../lib/overview.mjs';

// Made-up figures in the feed's shape: no real names or rates
const HEADER = ['project_code', 'trade', 'worker_name', 'worker_days', 'ot_hours', 'day_cost', 'ot_cost',
  'total_cost', 'first_date', 'last_date', 'status', 'updated_at'];
const feed = [
  HEADER,
  ['PRJ-001', 'Painter',     'Worker A', 3,   2, 300, 30, 330.1, '2026-12-12', '2026-12-15', 'ok', '2026-12-15T20:00:00+08:00'],
  ['PRJ-001', 'Painter',     'Worker B', 1.5, 0, 150, 0,  150.2, '2026-12-13', '2026-12-14', 'partial: no rate', '2026-12-15T20:00:00+08:00'],
  ['PRJ-001', 'Electrician', 'Worker C', 2,   0, 400, 0,  400,   46368,        46369,        'ok', '2026-12-15T20:00:00+08:00'],
  ['PRJ-002', 'Plumber',     'Worker A', 1,   1, 100, 15, 115,   '2026-12-16', '2026-12-16', 'ok', '2026-12-16T20:00:00+08:00'],
  ['Overhead', 'Driver',     'Worker D', 2,   0, 200, 0,  200,   '2026-12-12', '2026-12-13', 'ok', '2026-12-16T20:00:00+08:00'],
  ['',         '',           '',         '',  '', '',  '', '',    '',           '',           '',   ''],
];

test('the feed is read by header name, blank rows dropped, date serials made ISO', () => {
  const shuffled = [[...HEADER].reverse(), ...feed.slice(1).map(r => [...r].reverse())];
  const rows = parseJobLabour(shuffled);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].worker, 'Worker A');
  assert.equal(rows[0].total, 330.1);
  assert.equal(rows[2].firstDate, '2026-12-12');
  assert.deepEqual(parseJobLabour([]), []);
});

test('a feed missing a column is refused, not misread', () => {
  assert.throws(() => parseJobLabour([HEADER.filter(h => h !== 'total_cost')]), /total_cost/);
});

test('one job by trade and by worker, to the cent, with estimates marked', () => {
  const byProject = labourByProject(parseJobLabour(feed));
  assert.deepEqual([...byProject.keys()], ['PRJ-001', 'PRJ-002', 'Overhead']);
  const s = summariseJobLabour(byProject.get('PRJ-001'));
  assert.equal(s.cost, 880.3);
  assert.equal(s.days, 6.5);
  assert.equal(s.otHours, 2);
  assert.equal(s.estimate, true);
  assert.equal(s.firstDate, '2026-12-12');
  assert.equal(s.lastDate, '2026-12-15');
  assert.deepEqual(s.byTrade.map(t => [t.trade, t.days, t.cost, t.estimate]),
    [['Painter', 4.5, 480.3, true], ['Electrician', 2, 400, false]]);
  assert.deepEqual(s.byWorker.map(w => [w.worker, w.cost, w.estimate]),
    [['Worker C', 400, false], ['Worker A', 330.1, false], ['Worker B', 150.2, true]]);
  assert.equal(isEstimate({ status: 'OK' }), false);
  assert.equal(isEstimate({ status: '' }), true);
});

test('a job with no rows sums to zero', () => {
  const s = summariseJobLabour([]);
  assert.equal(s.cost, 0);
  assert.equal(s.estimate, false);
  assert.deepEqual(s.byWorker, []);
});

test('timesheet labour is Own labour, apart from both ledgers, and moves profit and the flag', () => {
  const lines = [{ receipted: false, costType: 'material', categoryCode: 'PAINT', amount: 6000 }];
  const without = costSplit(lines);
  const split = costSplit([...lines, timesheetLine(880.3)]);
  assert.equal(split.total, 6880.3);
  assert.equal(split.timesheet, 880.3);
  assert.equal(split.nonReceipted, 6000);
  assert.equal(split.buckets.find(b => b.key === 'ownLabour').amount, 880.3);
  assert.equal(without.timesheet, 0);

  const breakdown = serviceBreakdown([...lines, timesheetLine(880.3)], { PAINT: 10000 });
  assert.equal(breakdown.rows.find(r => r.code === TIMESHEET_LABOUR).ownLabour, 880.3);
  assert.equal(breakdown.totals.total, split.total);

  // Quote 10,000 at 35% target: budget 6,500. 6,000 is Watch; with the timesheets, Over
  assert.equal(projectFigures({ cost: without.total, quoted: 10000 }).flag, 'watch');
  const f = projectFigures({ cost: split.total, quoted: 10000 });
  assert.equal(f.flag, 'overBudget');
  assert.equal(f.profit, 3119.7);
});

test('the Overview adds each job its timesheet labour, and leaves it out when unreadable', () => {
  const projects = [{ code: 'PRJ-001', status: 'active' }, { code: 'PRJ-002', status: 'active' }];
  const costs = [{ projectCode: 'PRJ-001', amount: 100, costType: 'material' }];
  const labour = new Map([['PRJ-001', 880.3], ['Overhead', 200]]);
  const { rows } = overviewRows({ projects, costs, labour, today: '2026-12-16' });
  assert.deepEqual(rows.map(r => r.cost), [980.3, 0]);
  assert.equal(rows[0].split.timesheet, 880.3);
  assert.deepEqual(overviewRows({ projects, costs, labour: null, today: '2026-12-16' }).rows.map(r => r.cost), [100, 0]);
});
