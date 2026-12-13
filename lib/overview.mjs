// The Overview: every project's headline figures on one screen, and the totals across
// them. Pure, like lib/projectFigures.mjs, which does the per-project arithmetic: this
// module only decides which projects are listed, groups the inputs by project, and adds
// the rows up. `node --test` runs it.
//
// A project is "completed" when its status is closed, and "ongoing" otherwise (active or
// on hold): the same rule as projectFigures, so a job's flag here is the flag on its own
// Summary screen.

import { costSplit, projectFigures, summariseInvoices, readSettings, timesheetLine } from './projectFigures.mjs';

const GENERAL = /^GEN-/;

// The two ledgers as cost lines, in the shape costBucket() reads: only what the split
// needs, not the full row rollups' mergeLines builds for the cost list (that module
// imports through `@/`, which node --test cannot resolve).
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

/**
 * One row per project, with its figures, plus the totals. GEN-* projects hold company
 * overheads, not jobs, and are left out.
 *
 *   projects       rows from the Projects tab: { code, address, clientName, status, propertyType, startDate, closedDate }
 *   costs          every Project costs row (lib/costs listCosts with no project)
 *   receipted      every receipted expense (lib/expenses listReceiptedExpenses with no project)
 *   quotes         Map code → quotedValue() result, or null
 *   invoiceDocs    Map code → the project's matched Xero documents, or null when Xero was unreadable
 *   labour         Map code → timesheet labour cost (lib/jobLabour.mjs), or null when the feed was unreadable
 *   today          YYYY-MM-DD, Singapore
 *   settings       readSettings()
 */
export function overviewRows({
  projects = [], costs = [], receipted = [], quotes = new Map(), invoiceDocs = null, labour = null, today,
  settings = readSettings(),
}) {
  const costsBy     = groupBy(costs, 'projectCode');
  const receiptedBy = groupBy(receipted, 'projectCode');

  const rows = projects
    .filter(p => p.code && !GENERAL.test(p.code))
    .map(p => {
      const lines = asLines(costsBy.get(p.code) || [], receiptedBy.get(p.code) || []);
      if (labour?.get(p.code)) lines.push(timesheetLine(labour.get(p.code)));
      const split = costSplit(lines);
      const quote = quotes.get(p.code) || null;
      const docs  = invoiceDocs ? (invoiceDocs.get(p.code) || []) : null;
      const invoices = docs ? summariseInvoices(docs, today, settings) : null;
      const figures = projectFigures({
        cost:     split.total,
        quoted:   quote?.hasQuote ? quote.quoted : null,
        invoices,
        status:   p.status,
        settings,
      });
      const chase = invoices ? invoices.items.filter(i => i.state === 'chase' || i.state === 'overdue').length : 0;
      return {
        code:         p.code,
        address:      p.address || '',
        clientName:   p.clientName || '',
        propertyType: p.propertyType || '',
        status:       String(p.status || '').trim().toLowerCase(),
        startDate:    p.startDate || '',
        closedDate:   p.closedDate || '',
        hasQuote:     !!quote?.hasQuote,
        split,
        invoicesToChase: chase,
        ...figures,
      };
    });

  return { rows, totals: overviewTotals(rows) };
}

const sum = (rows, pick) => rows.reduce((a, r) => a + (pick(r) ?? 0), 0);
const r2 = n => Math.round(n * 100) / 100;

/**
 * The headline tiles. Average margin is over completed jobs only, weighted by what they
 * invoiced, so one big job counts for what it is. Needs attention counts ongoing jobs on
 * Watch or Over budget.
 */
export function overviewTotals(rows = []) {
  const ongoing   = rows.filter(r => !r.completed);
  const completed = rows.filter(r => r.completed);
  const measured  = completed.filter(r => r.invoiced !== null && r.invoiced > 0);
  const invoiced  = sum(measured, r => r.invoiced);
  const profit    = sum(measured, r => r.profit);
  return {
    ongoingCount:    ongoing.length,
    completedCount:  completed.length,
    quotedOngoing:   r2(sum(ongoing, r => r.quoted)),
    costOngoing:     r2(sum(ongoing, r => r.cost)),
    // A job invoiced beyond its quote (its quotes cover only part of the work) has nothing
    // left to bill: it counts 0 here, never a negative that hides other jobs' unbilled work.
    notYetInvoiced:  r2(sum(ongoing, r => (r.notYetInvoiced === null ? null : Math.max(0, r.notYetInvoiced)))),
    outstanding:     r2(sum(rows, r => r.outstanding)),
    averageMargin:   invoiced > 0 ? profit / invoiced : null,
    needsAttention:  ongoing.filter(r => r.flag === 'watch' || r.flag === 'overBudget').length,
    overBudget:      ongoing.filter(r => r.flag === 'overBudget').length,
    invoicesToChase: sum(rows, r => r.invoicesToChase),
  };
}

/**
 * A Projects-tab date ("1 Jun 2026", or YYYY-MM-DD) as a sortable number; 0 when blank or
 * unreadable, so undated rows sort last. Sorting the text itself put "9 Jan" after "12 Dec".
 */
export function dateKey(text) {
  const ms = Date.parse(String(text || '').trim());
  return Number.isNaN(ms) ? 0 : ms;
}
