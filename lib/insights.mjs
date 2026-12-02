// The Insights screen: where the margin is, across completed jobs. Pure, like
// lib/overview.mjs, and built on the same per-project arithmetic (lib/projectFigures.mjs),
// so a job's figures here are the figures on its own Summary. `node --test` runs it.
//
// Every sum is in integer cents. A figure that rests on Xero is null when Xero could not
// be read — shown as "—", never as 0 — and a ratio with nothing under it is null too.

import { serviceBreakdown, readSettings, UNASSIGNED } from './projectFigures.mjs';

const toCents = n => {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((Math.abs(v) + Number.EPSILON) * 100) * (v < 0 ? -1 : 1);
};
const fromCents = c => c / 100;

const GENERAL = /^GEN-/;
const isCompleted = p => String(p.status || '').trim().toLowerCase() === 'closed';
const isJob = p => p.code && !GENERAL.test(p.code);

// The two ledgers as cost lines, in the shape lib/projectFigures.mjs reads: the same
// mapping as lib/overview.mjs, so a cost lands in the same service and bucket.
const asLines = (costs, receipted) => [
  ...costs.map(c => ({ amount: c.amount, costType: c.costType || '', categoryCode: c.categoryCode || '', receipted: false })),
  ...receipted.map(e => ({ amount: e.amount, costType: e.costType || '', categoryCode: e.category || '', receipted: true })),
];

const groupBy = (rows, key) => {
  const map = new Map();
  for (const row of rows) {
    const k = row[key] || '';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(row);
  }
  return map;
};

const belowTarget = (margin, settings) => margin !== null && margin * 100 < settings.targetMarginPct;

// ── Margin by service ────────────────────────────────────────────────────────────────

/**
 * Margin by service (Categories code) over completed jobs that have a quote. A service's
 * revenue is what was quoted for it — the quote's and VOs' contract sums spread over
 * their lines' services, exactly as the Summary's "By service" table does — because Xero
 * invoices carry no service. Its cost is every cost line in that category. A completed
 * job with no quote has no revenue by service, so it is left out and counted in
 * `jobsWithoutQuote` rather than shown as all cost.
 *
 *   projects   Projects rows: { code, status }
 *   costs      every Project costs row; receipted: every receipted expense
 *   quotes     Map code → quotedValue() result (lib/quotes allProjectQuoteFigures)
 */
export function marginByService({ projects = [], costs = [], receipted = [], quotes = new Map(), settings = readSettings() }) {
  const costsBy = groupBy(costs, 'projectCode');
  const receiptedBy = groupBy(receipted, 'projectCode');
  const sums = new Map();   // code → { quoted, cost, jobs: Set }
  let jobsCounted = 0;
  let jobsWithoutQuote = 0;

  for (const p of projects.filter(isJob).filter(isCompleted)) {
    const quote = quotes.get(p.code);
    if (!quote?.hasQuote) { jobsWithoutQuote += 1; continue; }
    jobsCounted += 1;
    const lines = asLines(costsBy.get(p.code) || [], receiptedBy.get(p.code) || []);
    for (const row of serviceBreakdown(lines, quote.byService).rows) {
      if (!sums.has(row.code)) sums.set(row.code, { quoted: 0, cost: 0, jobs: new Set() });
      const s = sums.get(row.code);
      s.quoted += toCents(row.quoted);
      s.cost += toCents(row.total);
      s.jobs.add(p.code);
    }
  }

  const rows = [...sums].map(([code, s]) => {
    const margin = s.quoted > 0 ? (s.quoted - s.cost) / s.quoted : null;
    return {
      code,
      quoted: fromCents(s.quoted),
      cost:   fromCents(s.cost),
      profit: fromCents(s.quoted - s.cost),
      margin,
      belowTarget: belowTarget(margin, settings),
      jobs: s.jobs.size,
    };
  }).sort((a, b) =>
    (a.code === UNASSIGNED) - (b.code === UNASSIGNED) || b.quoted - a.quoted || b.cost - a.cost || a.code.localeCompare(b.code));

  return { rows, jobsCounted, jobsWithoutQuote, targetMarginPct: settings.targetMarginPct };
}

// ── Margin by property type ──────────────────────────────────────────────────────────

export const NOT_SET = 'Not set';
const KNOWN_TYPES = ['HDB', 'Condo', 'Commercial'];

/** "hdb " → "HDB"; blank → "Not set"; anything else as typed. */
export function propertyTypeLabel(value) {
  const text = String(value || '').trim();
  if (!text) return NOT_SET;
  return KNOWN_TYPES.find(t => t.toLowerCase() === text.toLowerCase()) || text;
}

const typeOrder = label => {
  const i = KNOWN_TYPES.indexOf(label);
  return i >= 0 ? i : label === NOT_SET ? KNOWN_TYPES.length + 1 : KNOWN_TYPES.length;
};

/**
 * Margin by property type over completed jobs, from lib/overview.mjs overviewRows() rows.
 * Margin is profit over invoiced across the jobs that invoiced something, weighted by
 * what each invoiced — the Overview's "Average margin", split by type. With Xero
 * unreadable every row's invoiced is null, and so are invoiced, profit and margin here.
 */
export function marginByPropertyType(rows = [], settings = readSettings()) {
  const groups = new Map();
  for (const r of rows.filter(r => r.completed)) {
    const label = propertyTypeLabel(r.propertyType);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(r);
  }
  return [...groups].map(([label, jobs]) => {
    const xeroRead = jobs.every(r => r.invoiced !== null && r.invoiced !== undefined);
    const measured = jobs.filter(r => r.invoiced > 0);
    const invoiced = measured.reduce((a, r) => a + toCents(r.invoiced), 0);
    const profit = measured.reduce((a, r) => a + toCents(r.profit), 0);
    const margin = xeroRead && invoiced > 0 ? profit / invoiced : null;
    return {
      label,
      jobs:     jobs.length,
      invoiced: xeroRead ? fromCents(invoiced) : null,
      profit:   xeroRead ? fromCents(profit) : null,
      margin,
      belowTarget: belowTarget(margin, settings),
    };
  }).sort((a, b) => typeOrder(a.label) - typeOrder(b.label) || a.label.localeCompare(b.label));
}
