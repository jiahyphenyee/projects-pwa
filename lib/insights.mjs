// The Insights screen: where the margin is, across completed jobs. Pure, like
// lib/overview.mjs, and built on the same per-project arithmetic (lib/projectFigures.mjs),
// so a job's figures here are the figures on its own Summary. `node --test` runs it.
//
// Every sum is in integer cents. A figure that rests on Xero is null when Xero could not
// be read — shown as "—", never as 0 — and a ratio with nothing under it is null too.

import { serviceBreakdown, readSettings, UNASSIGNED, invoiceAge, isDraft } from './projectFigures.mjs';
import { projectQuotes, parentOf, vosOf } from './quoteGroups.mjs';
import { clientAccepted, settlingBlocker } from './clientAcceptance.mjs';
import { overlayLiveBilled, invoiceMap } from './liveBilled.mjs';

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

// ── Money owed by age ────────────────────────────────────────────────────────────────

/** YYYY-MM-DD `days` before `iso`, in calendar days. */
export function daysBefore(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - days * 86400000).toISOString().slice(0, 10);
}

/**
 * What clients owe, by how old the invoice is: 0 to CHASE_AFTER_DAYS, then to
 * OVERDUE_AFTER_DAYS, then older — the Unpaid / Chase / Overdue states of invoiceAge(),
 * over every approved Xero sales invoice with money due, as on the Money screen's
 * Unpaid tile. Drafts and credit notes are never owed. `docs` null (Xero unreadable)
 * gives null: the amounts are unknown, not zero.
 */
export function moneyOwedByAge(docs, today, settings = readSettings()) {
  if (!docs) return null;
  const { chaseAfterDays: chase, overdueAfterDays: overdue } = settings;
  const bands = [
    { key: 'unpaid',  label: `0–${chase} days` },
    { key: 'chase',   label: `${chase + 1}–${overdue} days` },
    { key: 'overdue', label: `Over ${overdue} days` },
  ].map(b => ({ ...b, count: 0, cents: 0 }));
  for (const doc of docs) {
    if (doc.kind !== 'invoice' || isDraft(doc)) continue;
    const band = bands.find(b => b.key === invoiceAge(doc, today, settings).state);
    if (!band) continue;   // paid
    band.count += 1;
    band.cents += toCents(doc.due);
  }
  const total = bands.reduce((a, b) => a + b.cents, 0);
  return {
    bands: bands.map(({ cents, ...b }) => ({ ...b, amount: fromCents(cents) })),
    total: { count: bands.reduce((a, b) => a + b.count, 0), amount: fromCents(total) },
  };
}

// ── Days to get paid ─────────────────────────────────────────────────────────────────

const dayNumber = iso => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

/**
 * How long clients take to pay: calendar days from the invoice date to the date Xero
 * recorded it fully paid (FullyPaidOnDate, `paidDate`), over sales invoices fully paid in
 * the last `days` days. Credit notes and drafts never count, nor an invoice Xero no longer
 * shows as PAID. A payment dated before the invoice counts as 0 days. `docs` null (Xero
 * unreadable) gives null; none paid in the window gives count 0 with null average and
 * median — "—", never 0 days.
 */
export function daysToGetPaid(docs, today, days = 90) {
  if (!docs) return null;
  const from = daysBefore(today, days);
  const waits = docs
    .filter(d => d.kind === 'invoice' && !isDraft(d) && d.status === 'PAID'
      && d.date && d.paidDate && d.paidDate > from && d.paidDate <= today)
    .map(d => Math.max(0, dayNumber(d.paidDate) - dayNumber(d.date)))
    .sort((a, b) => a - b);
  const count = waits.length;
  if (!count) return { days, count: 0, average: null, median: null };
  const mid = Math.floor(count / 2);
  return {
    days,
    count,
    average: waits.reduce((a, w) => a + w, 0) / count,
    median: count % 2 ? waits[mid] : (waits[mid - 1] + waits[mid]) / 2,
  };
}

// ── Quote win rate ───────────────────────────────────────────────────────────────────

/**
 * Quotes the client answered in the last `days` days (by the answer's date, Quotes AC
 * client_accepted_at, which a decline also sets): won = accepted / (accepted + declined),
 * by count and by value (contract sum). Quotes only — a VO is a change to work already
 * won. GEN-* is not a job. A rate with no answers under it is null, not 0%. `open` is
 * every quote sent and not yet answered, whenever it was sent.
 */
export function quoteWinRate(quotes = [], today, days = 90) {
  const from = daysBefore(today, days);
  const mine = quotes.filter(q => q.kind === 'quote' && q.projectCode && !GENERAL.test(q.projectCode));
  const tally = list => ({ count: list.length, value: fromCents(list.reduce((a, q) => a + toCents(q.contractSum), 0)) });
  const answered = status => mine.filter(q => q.clientStatus === status
    && q.clientAcceptedAt && q.clientAcceptedAt > from && q.clientAcceptedAt <= today);
  const accepted = tally(answered('accepted'));
  const declined = tally(answered('declined'));
  const decidedValue = toCents(accepted.value) + toCents(declined.value);
  return {
    days,
    accepted,
    declined,
    byCount: accepted.count + declined.count > 0 ? accepted.count / (accepted.count + declined.count) : null,
    byValue: decidedValue > 0 ? toCents(accepted.value) / decidedValue : null,
    open: tally(mine.filter(q => q.clientStatus === 'sent')),
  };
}

// ── Confirmed work ahead ─────────────────────────────────────────────────────────────

/**
 * Average invoiced a week over the last `weeks` weeks: approved invoices less credit
 * notes dated in that window, across every Xero sales document. Drafts never count.
 * `docs` null (Xero unreadable) gives null.
 */
export function weeklyInvoicing(docs, today, weeks = 8) {
  if (!docs) return null;
  const from = daysBefore(today, weeks * 7);
  let cents = 0;
  for (const d of docs) {
    if (isDraft(d) || !d.date || d.date <= from || d.date > today) continue;
    cents += (d.kind === 'credit' ? -1 : 1) * toCents(d.total);
  }
  return fromCents(Math.round(cents / weeks));
}

/** A VO is agreed work when the client accepted it, or it may settle on the final invoice as it stands. */
const voAgreed = vo => clientAccepted(vo, { anyBilled: !!vo.xeroInvoiceId }) || settlingBlocker(vo) === null;

/**
 * Work the clients have agreed and not yet been invoiced for, on ongoing jobs, and how
 * many weeks of invoicing it is at the recent pace.
 *
 * A job counts when at least one of its quotes is accepted (or was billed before the
 * acceptance rule: clientAccepted). Its agreed value is those quotes' contract sums plus
 * their agreed VOs; what is left is that less everything invoiced on the job (the
 * Overview's invoiced), never below zero. `rows` are overviewRows() rows; `billed` is the
 * billed-invoice index (for "billed before the rule"); `docs` every Xero sales document,
 * or null when Xero was unreadable — then remaining and weeks are null, never 0.
 */
export function workAhead({ quotes = [], rows = [], billed = [], docs = null, today, weeks = 8 }) {
  const billedQuotes = new Set((billed || []).map(b => b.quoteId).filter(Boolean));
  const xeroRead = !!docs;
  let agreed = 0;
  let left = 0;
  let jobs = 0;
  for (const r of rows.filter(r => !r.completed && !GENERAL.test(r.code))) {
    const accepted = projectQuotes(quotes, r.code).filter(q => clientAccepted(q, { anyBilled: billedQuotes.has(q.id) }));
    if (!accepted.length) continue;
    jobs += 1;
    const value = accepted.reduce((a, q) => a + toCents(q.contractSum)
      + vosOf(quotes, q).filter(voAgreed).reduce((b, vo) => b + toCents(vo.contractSum), 0), 0);
    agreed += value;
    if (xeroRead) left += Math.max(0, value - toCents(r.invoiced));
  }
  const weekly = weeklyInvoicing(docs, today, weeks);
  return {
    jobs,
    agreed:    fromCents(agreed),
    remaining: xeroRead ? fromCents(left) : null,
    weeklyInvoicing: weekly,
    weeksOfInvoicing: weeks,
    weeks: xeroRead && weekly > 0 ? left / toCents(weekly) : null,
  };
}

// ── Variation orders, billed and unbilled ────────────────────────────────────────────

/**
 * Agreed variation orders, billed against unbilled. A VO is billed once a Xero invoice is
 * recorded on it (on its own, or settled on the final invoice), at its recorded billed
 * amount; an invoice voided or deleted in Xero makes it unbilled again (lib/liveBilled.mjs). Unbilled VOs count at their contract sum; an omission is negative.
 * GEN-* and VOs on a declined quote are left out. With Xero unreadable (`docs` null) the
 * Sheet's record stands and `live` is false.
 *
 *   quotes    every Quotes row (lib/quotes listAllQuotes)
 *   projects  Projects rows: { code, address, status }
 */
export function variationOrders({ quotes = [], projects = [], docs = null }) {
  const agreed = quotes.filter(q => q.kind === 'vo' && q.projectCode && !GENERAL.test(q.projectCode)
    && parentOf(q, quotes)?.clientStatus !== 'declined' && voAgreed(q));
  const vos = docs ? overlayLiveBilled({ vos: agreed }, invoiceMap(docs)).vos : agreed;
  const sum = list => fromCents(list.reduce((a, v) => a + toCents(v.amount), 0));

  const billed = vos.filter(v => v.xeroInvoiceId).map(v => ({ ...v, amount: v.billedAmount ?? v.contractSum }));
  const unbilled = vos.filter(v => !v.xeroInvoiceId).map(v => ({ ...v, amount: v.contractSum }));

  const project = new Map(projects.map(p => [p.code, p]));
  const byJob = new Map();
  for (const v of unbilled) {
    if (!byJob.has(v.projectCode)) byJob.set(v.projectCode, []);
    byJob.get(v.projectCode).push(v);
  }
  const jobs = [...byJob].map(([code, list]) => ({
    code,
    address: project.get(code)?.address || '',
    completed: isCompleted(project.get(code) || {}),
    vos: list.sort((a, b) => (a.voNumber ?? 0) - (b.voNumber ?? 0)).map(v => (v.voNumber ? `VO ${v.voNumber}` : v.id)),
    amount: sum(list),
  })).sort((a, b) => b.amount - a.amount || a.code.localeCompare(b.code));

  return {
    live: !!docs,
    agreed:   { count: vos.length, amount: fromCents(toCents(sum(billed)) + toCents(sum(unbilled))) },
    billed:   { count: billed.length, amount: sum(billed) },
    unbilled: { count: unbilled.length, amount: sum(unbilled) },
    jobs,
  };
}
