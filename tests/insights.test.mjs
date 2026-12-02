import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marginByService, marginByPropertyType, propertyTypeLabel, NOT_SET } from '../lib/insights.mjs';
import { overviewRows } from '../lib/overview.mjs';
import { quotedValue, readSettings, serviceBreakdown } from '../lib/projectFigures.mjs';

const settings = readSettings();   // target margin 35%

// ── Margin by service ────────────────────────────────────────────────────────────────

const projects = [
  { code: 'PRJ-001', status: 'closed', propertyType: 'HDB' },
  { code: 'PRJ-002', status: 'Closed', propertyType: 'condo' },
  { code: 'PRJ-003', status: 'active', propertyType: 'HDB' },    // ongoing: left out
  { code: 'PRJ-004', status: 'closed', propertyType: '' },        // no quote
  { code: 'GEN-000', status: 'closed' },                          // overheads: left out
];
const quotes = new Map([
  ['PRJ-001', quotedValue([{ contractSum: 10000, lines: [
    { kind: 'item', service: 'TILE', amount: 6000 }, { kind: 'item', service: 'PAINT', amount: 4000 },
  ] }])],
  ['PRJ-002', quotedValue([{ contractSum: 5000, lines: [{ kind: 'item', service: 'PAINT', amount: 5000 }] }])],
  ['PRJ-003', quotedValue([{ contractSum: 9000, lines: [{ kind: 'item', service: 'TILE', amount: 9000 }] }])],
  ['GEN-000', quotedValue([{ contractSum: 1, lines: [{ kind: 'item', service: 'TILE', amount: 1 }] }])],
]);
const costs = [
  { projectCode: 'PRJ-001', amount: 3000, costType: 'material', categoryCode: 'TILE' },
  { projectCode: 'PRJ-001', amount: 1000, costType: 'labour (external)', categoryCode: 'PAINT' },
  { projectCode: 'PRJ-001', amount: 50, costType: 'transport', categoryCode: '' },
  { projectCode: 'PRJ-002', amount: 4000, costType: 'labour (external)', categoryCode: 'PAINT' },
  { projectCode: 'PRJ-003', amount: 8000, costType: 'material', categoryCode: 'TILE' },
  { projectCode: 'PRJ-004', amount: 700, costType: 'material', categoryCode: 'TILE' },
  { projectCode: 'GEN-000', amount: 999, costType: 'material', categoryCode: 'TILE' },
];
const receipted = [
  { projectCode: 'PRJ-001', amount: 200.10, costType: '', category: 'TILE' },
];

test('margin by service: quoted against cost per service, completed jobs with a quote only', () => {
  const out = marginByService({ projects, costs, receipted, quotes, settings });
  assert.equal(out.jobsCounted, 2);
  assert.equal(out.jobsWithoutQuote, 1);
  assert.equal(out.targetMarginPct, 35);
  const by = Object.fromEntries(out.rows.map(r => [r.code, r]));
  // PAINT: quoted 4000 + 5000, cost 1000 + 4000
  assert.deepEqual({ ...by.PAINT }, { code: 'PAINT', quoted: 9000, cost: 5000, profit: 4000, margin: 4000 / 9000, belowTarget: false, jobs: 2 });
  // TILE: quoted 6000, cost 3000 + 200.10 (receipted) — GEN-000, PRJ-003 and PRJ-004 left out
  assert.equal(by.TILE.quoted, 6000);
  assert.equal(by.TILE.cost, 3200.10);
  assert.equal(by.TILE.jobs, 1);
  // Costs with no category: no quoted revenue → no margin, and listed last
  assert.equal(by[''].margin, null);
  assert.equal(by[''].belowTarget, false);
  assert.equal(out.rows.at(-1).code, '');
});

test('margin by service totals match the Summary "By service" table for a single job', () => {
  const lines = costs.filter(c => c.projectCode === 'PRJ-002')
    .map(c => ({ amount: c.amount, costType: c.costType, categoryCode: c.categoryCode, receipted: false }));
  const summary = serviceBreakdown(lines, quotes.get('PRJ-002').byService).rows.find(r => r.code === 'PAINT');
  const out = marginByService({ projects: [projects[1]], costs, quotes, settings }).rows.find(r => r.code === 'PAINT');
  assert.equal(out.quoted, summary.quoted);
  assert.equal(out.cost, summary.total);
});

test('margin by service marks a service below the target, and a loss', () => {
  const out = marginByService({
    projects: [{ code: 'PRJ-9', status: 'closed' }],
    costs: [
      { projectCode: 'PRJ-9', amount: 800, costType: 'material', categoryCode: 'A' },
      { projectCode: 'PRJ-9', amount: 1200, costType: 'material', categoryCode: 'B' },
    ],
    quotes: new Map([['PRJ-9', quotedValue([{ contractSum: 2000, lines: [
      { kind: 'item', service: 'A', amount: 1000 }, { kind: 'item', service: 'B', amount: 1000 },
    ] }])]]),
    settings,
  });
  const by = Object.fromEntries(out.rows.map(r => [r.code, r]));
  assert.equal(by.A.margin, 0.2);
  assert.equal(by.A.belowTarget, true);
  assert.equal(by.B.margin, -0.2);
  assert.equal(by.B.belowTarget, true);
});

test('margin by service: no completed jobs gives no rows, not an error', () => {
  const out = marginByService({ projects: [{ code: 'PRJ-1', status: 'active' }], quotes, settings });
  assert.deepEqual(out, { rows: [], jobsCounted: 0, jobsWithoutQuote: 0, targetMarginPct: 35 });
  assert.deepEqual(marginByService({}).rows, []);
});

test('margin by service: a target from System config moves the below-target line', () => {
  const out = marginByService({ projects, costs, receipted, quotes, settings: readSettings({ TARGET_MARGIN_PCT: '50' }) });
  assert.equal(out.rows.find(r => r.code === 'PAINT').belowTarget, true);   // 44% < 50%
  assert.equal(out.targetMarginPct, 50);
});

// ── Margin by property type ──────────────────────────────────────────────────────────

test('property type labels: known types tidied, blank is Not set, others as typed', () => {
  assert.equal(propertyTypeLabel(' hdb '), 'HDB');
  assert.equal(propertyTypeLabel('CONDO'), 'Condo');
  assert.equal(propertyTypeLabel(''), NOT_SET);
  assert.equal(propertyTypeLabel(undefined), NOT_SET);
  assert.equal(propertyTypeLabel('Landed'), 'Landed');
});

const docs = new Map([
  ['PRJ-001', [{ kind: 'invoice', total: 10000, due: 0, date: '2026-10-01' }]],
  ['PRJ-002', [{ kind: 'invoice', total: 5000, due: 500, date: '2026-11-01' }]],
]);
const today = '2026-12-02';

test('margin by property type: completed jobs, weighted by invoiced, the Overview arithmetic', () => {
  const { rows } = overviewRows({ projects, costs, receipted, quotes, invoiceDocs: docs, today, settings });
  const out = marginByPropertyType(rows, settings);
  assert.deepEqual(out.map(r => r.label), ['HDB', 'Condo', NOT_SET]);
  const [hdb, condo, notSet] = out;
  // PRJ-001: invoiced 10000, cost 3000 + 1000 + 50 + 200.10 = 4250.10 → profit 5749.90
  assert.deepEqual(hdb, { label: 'HDB', jobs: 1, invoiced: 10000, profit: 5749.9, margin: 0.57499, belowTarget: false });
  // PRJ-002: 5000 invoiced, 4000 cost → 20%, below the 35% target
  assert.equal(condo.margin, 0.2);
  assert.equal(condo.belowTarget, true);
  // PRJ-004 invoiced nothing: counted as a job, but no margin rather than 0% or a loss
  assert.deepEqual(notSet, { label: NOT_SET, jobs: 1, invoiced: 0, profit: 0, margin: null, belowTarget: false });
  // Matches each job's own figures
  const own = rows.find(r => r.code === 'PRJ-001');
  assert.equal(hdb.margin, own.margin);
});

test('margin by property type: Xero down leaves invoiced, profit and margin blank, never 0', () => {
  const { rows } = overviewRows({ projects, costs, receipted, quotes, invoiceDocs: null, today, settings });
  const out = marginByPropertyType(rows, settings);
  assert.equal(out.length, 3);
  for (const r of out) {
    assert.equal(r.invoiced, null);
    assert.equal(r.profit, null);
    assert.equal(r.margin, null);
    assert.equal(r.belowTarget, false);
    assert.ok(r.jobs >= 1);
  }
});

test('margin by property type: no completed jobs gives no rows', () => {
  assert.deepEqual(marginByPropertyType([{ completed: false, propertyType: 'HDB', invoiced: 1 }]), []);
  assert.deepEqual(marginByPropertyType(), []);
});
