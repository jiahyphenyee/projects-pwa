import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  marginByService, marginByPropertyType, propertyTypeLabel, NOT_SET,
  moneyOwedByAge, daysToGetPaid, quoteWinRate, daysBefore, weeklyInvoicing, workAhead, variationOrders,
} from '../lib/insights.mjs';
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

// ── Money owed by age ────────────────────────────────────────────────────────────────

test('days before: calendar days, across a month end', () => {
  assert.equal(daysBefore('2026-12-02', 90), '2026-09-03');
  assert.equal(daysBefore('2026-03-01', 1), '2026-02-28');
});

test('money owed by age: 0–30, 31–60, over 60, from the invoice date', () => {
  const docs = [
    { kind: 'invoice', total: 100, due: 100, date: '2026-12-01' },          // 1 day
    { kind: 'invoice', total: 200, due: 50.5, date: '2026-11-02' },         // 30 days: still 0–30
    { kind: 'invoice', total: 300, due: 300, date: '2026-11-01' },          // 31 days
    { kind: 'invoice', total: 400, due: 400, date: '2026-10-03' },          // 60 days
    { kind: 'invoice', total: 500, due: 500, date: '2026-10-02' },          // 61 days
    { kind: 'invoice', total: 600, due: 0, date: '2026-01-01' },            // paid: not owed
    { kind: 'invoice', total: 700, due: 700, date: '2026-01-01', status: 'DRAFT' },   // draft: never counted
    { kind: 'credit', total: 80, due: 80, date: '2026-01-01' },             // credit note: not owed
  ];
  const out = moneyOwedByAge(docs, today, settings);
  assert.deepEqual(out.bands, [
    { key: 'unpaid',  label: '0–30 days',    count: 2, amount: 150.5 },
    { key: 'chase',   label: '31–60 days',   count: 2, amount: 700 },
    { key: 'overdue', label: 'Over 60 days', count: 1, amount: 500 },
  ]);
  assert.deepEqual(out.total, { count: 5, amount: 1350.5 });
});

test('money owed by age: bands follow CHASE_AFTER_DAYS and OVERDUE_AFTER_DAYS', () => {
  const out = moneyOwedByAge([{ kind: 'invoice', total: 1, due: 1, date: '2026-11-17' }], today,
    readSettings({ CHASE_AFTER_DAYS: '14', OVERDUE_AFTER_DAYS: '45' }));
  assert.deepEqual(out.bands.map(b => b.label), ['0–14 days', '15–45 days', 'Over 45 days']);
  assert.equal(out.bands[1].count, 1);   // 15 days old
});

test('money owed by age: Xero down is null, nothing owed is zeros', () => {
  assert.equal(moneyOwedByAge(null, today, settings), null);
  const none = moneyOwedByAge([], today, settings);
  assert.deepEqual(none.total, { count: 0, amount: 0 });
  assert.ok(none.bands.every(b => b.count === 0 && b.amount === 0));
});

// ── Days to get paid ─────────────────────────────────────────────────────────────────

const paid = (date, paidDate, fields = {}) => ({ kind: 'invoice', status: 'PAID', total: 100, due: 0, date, paidDate, ...fields });

test('days to get paid: average and median from invoice date to fully paid, calendar days', () => {
  const out = daysToGetPaid([
    paid('2026-11-01', '2026-11-11'),     // 10 days
    paid('2026-10-25', '2026-11-24'),     // 30 days, across a month end
    paid('2026-11-20', '2026-11-22'),     // 2 days
    paid('2026-11-30', '2026-11-28'),     // paid ahead of the invoice date: 0 days
  ], today);
  assert.deepEqual(out, { days: 90, count: 4, average: 10.5, median: 6 });
});

test('days to get paid: only invoices fully paid in the last 90 days', () => {
  const out = daysToGetPaid([
    paid('2026-08-01', '2026-09-04'),     // paid 89 days ago: in (34 days)
    paid('2026-08-01', '2026-09-03'),     // paid 90 days ago: out
    paid('2026-11-01', '2026-12-03'),     // dated after today: out
    paid('2026-11-01', '2026-12-02'),     // paid today: in (31 days)
    paid('2026-11-01', ''),               // no paid date: out
  ], today);
  assert.deepEqual(out, { days: 90, count: 2, average: 32.5, median: 32.5 });
});

test('days to get paid: credit notes, drafts and part-paid invoices never count', () => {
  const out = daysToGetPaid([
    paid('2026-11-01', '2026-11-05', { kind: 'credit' }),
    paid('2026-11-01', '2026-11-05', { status: 'DRAFT' }),
    paid('2026-11-01', '2026-11-05', { status: 'SUBMITTED' }),
    paid('2026-11-01', '2026-11-05', { status: 'AUTHORISED', due: 40 }),
    paid('2026-11-01', '2026-11-08'),
  ], today);
  assert.deepEqual(out, { days: 90, count: 1, average: 7, median: 7 });
});

test('days to get paid: none paid is a count of 0 with no average; Xero down is null', () => {
  assert.deepEqual(daysToGetPaid([], today), { days: 90, count: 0, average: null, median: null });
  assert.deepEqual(daysToGetPaid([{ kind: 'invoice', status: 'AUTHORISED', date: '2026-11-01', paidDate: '' }], today),
    { days: 90, count: 0, average: null, median: null });
  assert.equal(daysToGetPaid(null, today), null);
});

// ── Quote win rate ───────────────────────────────────────────────────────────────────

const q = (id, fields) => ({ id, kind: 'quote', projectCode: 'PRJ-001', contractSum: 0, clientStatus: '', clientAcceptedAt: '', ...fields });

test('quote win rate: last 90 days by count and by value, open counted apart', () => {
  const quotes = [
    q('Q-1', { clientStatus: 'accepted', clientAcceptedAt: '2026-11-20', contractSum: 30000 }),
    q('Q-2', { clientStatus: 'accepted', clientAcceptedAt: '2026-09-04', contractSum: 10000 }),   // 89 days: in
    q('Q-3', { clientStatus: 'declined', clientAcceptedAt: '2026-10-01', contractSum: 60000 }),
    q('Q-4', { clientStatus: 'accepted', clientAcceptedAt: '2026-09-03', contractSum: 99999 }),   // 90 days: out
    q('Q-5', { clientStatus: 'sent', contractSum: 12000 }),
    q('Q-6', { clientStatus: 'sent', contractSum: 8000.5 }),
    q('Q-7', { clientStatus: '' , contractSum: 5000 }),                                           // not sent: nowhere
    q('Q-8', { kind: 'vo', clientStatus: 'declined', clientAcceptedAt: '2026-11-01', contractSum: 500 }),   // a VO: not a quote
    q('Q-9', { projectCode: 'GEN-000', clientStatus: 'declined', clientAcceptedAt: '2026-11-01', contractSum: 1 }),
  ];
  const out = quoteWinRate(quotes, today);
  assert.equal(out.days, 90);
  assert.deepEqual(out.accepted, { count: 2, value: 40000 });
  assert.deepEqual(out.declined, { count: 1, value: 60000 });
  assert.equal(out.byCount, 2 / 3);
  assert.equal(out.byValue, 0.4);
  assert.deepEqual(out.open, { count: 2, value: 20000.5 });
});

test('quote win rate: no answers gives no rate (null), not 0%', () => {
  const out = quoteWinRate([q('Q-1', { clientStatus: 'sent', contractSum: 100 })], today);
  assert.equal(out.byCount, null);
  assert.equal(out.byValue, null);
  assert.deepEqual(out.open, { count: 1, value: 100 });
  assert.equal(quoteWinRate([], today).byCount, null);
});

test('quote win rate: answers worth $0 give a count rate but no value rate', () => {
  const out = quoteWinRate([q('Q-1', { clientStatus: 'declined', clientAcceptedAt: '2026-12-01' })], today);
  assert.equal(out.byCount, 0);
  assert.equal(out.byValue, null);
});

test('lib/quotes.js: listAllQuotes is only a new name for the existing quotes read', () => {
  // lib/quotes.js imports through `@/`, which node --test cannot load, so check the source:
  // the new export is an alias, and readQuotes itself is the function every caller already uses.
  const src = readFileSync(new URL('../lib/quotes.js', import.meta.url), 'utf8');
  assert.match(src, /^export \{ readQuotes as listAllQuotes \};$/m);
  assert.match(src, /^async function readQuotes\(\) \{\n  const tab = await quotesTab\(\);\n  return \(await readTab\(tab, `A:\$\{QLAST\}`, QUOTE_ID, \{ raw: true \}\)\)\.map\(toQuote\);\n\}$/m);
});

// ── Confirmed work ahead ─────────────────────────────────────────────────────────────

test('weekly invoicing: last 8 weeks, credit notes off, drafts and older invoices left out', () => {
  const docs = [
    { kind: 'invoice', total: 8000, date: '2026-12-01' },
    { kind: 'invoice', total: 4000, date: '2026-10-08' },                       // 55 days: in
    { kind: 'invoice', total: 9999, date: '2026-10-07' },                       // 56 days: out
    { kind: 'credit',  total: 800,  date: '2026-11-10' },
    { kind: 'invoice', total: 5000, date: '2026-11-11', status: 'DRAFT' },
  ];
  assert.equal(weeklyInvoicing(docs, today), (8000 + 4000 - 800) / 8);
  assert.equal(weeklyInvoicing([], today), 0);
  assert.equal(weeklyInvoicing(null, today), null);
});

const aheadQuotes = [
  { id: 'Q-1', kind: 'quote', projectCode: 'PRJ-A', contractSum: 20000, clientStatus: 'accepted' },
  { id: 'Q-2', kind: 'vo', projectCode: 'PRJ-A', parentQuoteId: 'Q-1', contractSum: 3000, clientStatus: 'accepted', voNumber: 1 },
  { id: 'Q-3', kind: 'vo', projectCode: 'PRJ-A', parentQuoteId: 'Q-1', contractSum: 9000, clientStatus: 'sent', voNumber: 2, createdAt: '2026-11-20' },
  { id: 'Q-4', kind: 'quote', projectCode: 'PRJ-A', contractSum: 50000, clientStatus: 'sent' },      // not accepted: not counted
  { id: 'Q-5', kind: 'quote', projectCode: 'PRJ-B', contractSum: 10000, clientStatus: '' },          // blank, billed before the rule
  { id: 'Q-6', kind: 'quote', projectCode: 'PRJ-C', contractSum: 7000, clientStatus: 'sent' },       // nothing accepted
  { id: 'Q-7', kind: 'quote', projectCode: 'PRJ-D', contractSum: 4000, clientStatus: 'accepted' },   // over-invoiced
  { id: 'Q-8', kind: 'quote', projectCode: 'PRJ-E', contractSum: 6000, clientStatus: 'accepted' },   // completed
];
const aheadRows = [
  { code: 'PRJ-A', completed: false, invoiced: 8000 },
  { code: 'PRJ-B', completed: false, invoiced: 2500 },
  { code: 'PRJ-C', completed: false, invoiced: 0 },
  { code: 'PRJ-D', completed: false, invoiced: 4500 },
  { code: 'PRJ-E', completed: true,  invoiced: 1000 },
];
const weekDocs = [{ kind: 'invoice', total: 16000, date: '2026-11-30' }];   // $2,000 a week

test('work ahead: accepted quotes and agreed VOs on ongoing jobs, less invoiced, in weeks', () => {
  const out = workAhead({ quotes: aheadQuotes, rows: aheadRows, billed: [{ quoteId: 'Q-5' }], docs: weekDocs, today });
  // PRJ-A: 20000 + 3000 (VO 2 not answered) − 8000 = 15000; PRJ-B: 10000 − 2500 = 7500; PRJ-D: never below 0
  assert.deepEqual(out, {
    jobs: 3, agreed: 37000, remaining: 22500, weeklyInvoicing: 2000, weeksOfInvoicing: 8, weeks: 11.25,
  });
});

test('work ahead: Xero down leaves remaining and weeks blank, never 0', () => {
  const out = workAhead({ quotes: aheadQuotes, rows: aheadRows.map(r => ({ ...r, invoiced: null })), billed: [], docs: null, today });
  assert.equal(out.remaining, null);
  assert.equal(out.weeklyInvoicing, null);
  assert.equal(out.weeks, null);
  assert.equal(out.jobs, 2);           // no billing record passed: PRJ-B's blank answer is not taken as accepted
  assert.equal(out.agreed, 27000);
});

test('work ahead: Xero down does not change the agreed figure, which rests on the Sheet alone', () => {
  // The billing record ("billed before the rule") is a Sheets read: with it, Xero being down
  // blanks remaining and weeks, but jobs and agreed are the figures shown when Xero is up.
  const up = workAhead({ quotes: aheadQuotes, rows: aheadRows, billed: [{ quoteId: 'Q-5' }], docs: weekDocs, today });
  const down = workAhead({ quotes: aheadQuotes, rows: aheadRows.map(r => ({ ...r, invoiced: null })), billed: [{ quoteId: 'Q-5' }], docs: null, today });
  assert.equal(down.jobs, up.jobs);
  assert.equal(down.agreed, up.agreed);
  assert.equal(down.remaining, null);
  // The route reads that record itself, not from the Xero matching bundle, which is lost whole when Xero fails
  const src = readFileSync(new URL('../app/api/insights/route.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /matching\.billed/);
  assert.match(src, /billedInvoiceIndex\(\)\.catch\(/);
  assert.match(src, /workAhead\(\{ quotes: allQuotes, rows, billed, docs, today \}\)/);
});

test('work ahead: no invoicing in 8 weeks gives no weeks figure, not infinity', () => {
  const out = workAhead({ quotes: aheadQuotes, rows: aheadRows, docs: [], today });
  assert.equal(out.weeklyInvoicing, 0);
  assert.equal(out.weeks, null);
  assert.equal(out.remaining, 15000);
});

test('work ahead: no ongoing jobs gives zeros', () => {
  assert.deepEqual(workAhead({ quotes: [], rows: [], docs: [], today }),
    { jobs: 0, agreed: 0, remaining: 0, weeklyInvoicing: 0, weeksOfInvoicing: 8, weeks: null });
});

// ── Variation orders ─────────────────────────────────────────────────────────────────

const voQuotes = [
  { id: 'Q-1', kind: 'quote', projectCode: 'PRJ-A', clientStatus: 'accepted' },
  { id: 'Q-2', kind: 'vo', projectCode: 'PRJ-A', voNumber: 1, contractSum: 1200, clientStatus: 'accepted', xeroInvoiceId: 'INV-1', billedAmount: 1200 },
  { id: 'Q-3', kind: 'vo', projectCode: 'PRJ-A', voNumber: 2, contractSum: 800, clientStatus: 'accepted' },
  { id: 'Q-4', kind: 'vo', projectCode: 'PRJ-A', voNumber: 3, contractSum: -300, clientStatus: 'accepted' },   // omission
  { id: 'Q-5', kind: 'vo', projectCode: 'PRJ-A', voNumber: 4, contractSum: 999, clientStatus: 'sent', createdAt: '2026-11-30' },   // not agreed
  { id: 'Q-6', kind: 'vo', projectCode: 'PRJ-A', voNumber: 5, contractSum: 400, clientStatus: '', createdAt: '2026-09-01' },   // before the rule: agreed
  { id: 'Q-7', kind: 'quote', projectCode: 'PRJ-B', clientStatus: 'declined' },
  { id: 'Q-8', kind: 'vo', projectCode: 'PRJ-B', voNumber: 1, contractSum: 5000, clientStatus: 'accepted' },   // on a declined quote
  { id: 'Q-9', kind: 'quote', projectCode: 'PRJ-C', clientStatus: 'accepted' },
  { id: 'Q-10', kind: 'vo', projectCode: 'PRJ-C', voNumber: 1, contractSum: 2500, clientStatus: 'accepted', xeroInvoiceId: 'INV-VOID', billedAmount: 2500 },
  { id: 'Q-11', kind: 'vo', projectCode: 'GEN-000', voNumber: 1, contractSum: 1, clientStatus: 'accepted' },
];
const voProjects = [
  { code: 'PRJ-A', address: '1 Tampines', status: 'active' },
  { code: 'PRJ-C', address: '3 Joo Chiat', status: 'closed' },
];

test('variation orders: agreed VOs billed against unbilled, with the jobs that have unbilled ones', () => {
  const docs = [{ kind: 'invoice', id: 'INV-1', total: 1200, number: 'INV-1' }];   // INV-VOID is gone from Xero
  const out = variationOrders({ quotes: voQuotes, projects: voProjects, docs });
  assert.equal(out.live, true);
  assert.deepEqual(out.billed, { count: 1, amount: 1200 });
  // VO 2 + VO 3 (omission) + VO 5 on PRJ-A; PRJ-C's VO is unbilled again, its invoice voided
  assert.deepEqual(out.unbilled, { count: 4, amount: 800 - 300 + 400 + 2500 });
  assert.deepEqual(out.agreed, { count: 5, amount: 1200 + 3400 });
  assert.deepEqual(out.jobs, [
    { code: 'PRJ-C', address: '3 Joo Chiat', completed: true, vos: ['VO 1'], amount: 2500 },
    { code: 'PRJ-A', address: '1 Tampines', completed: false, vos: ['VO 2', 'VO 3', 'VO 5'], amount: 900 },
  ]);
});

test('variation orders: Xero down keeps the Sheet record and says it is not live', () => {
  const out = variationOrders({ quotes: voQuotes, projects: voProjects, docs: null });
  assert.equal(out.live, false);
  assert.deepEqual(out.billed, { count: 2, amount: 3700 });
  assert.deepEqual(out.unbilled, { count: 3, amount: 900 });
});

test('variation orders: none gives zeros and no jobs', () => {
  assert.deepEqual(variationOrders({}), {
    live: false, agreed: { count: 0, amount: 0 }, billed: { count: 0, amount: 0 }, unbilled: { count: 0, amount: 0 }, jobs: [],
  });
});
