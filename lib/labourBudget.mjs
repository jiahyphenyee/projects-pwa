// Labour budgets: planned man-days per trade on a job, set on the Summary's budget screen
// and kept in the `Job labour budget` tab of the workbook (days only, never money, so it
// may live in the link-shared workbook). This app owns the tab; the WhatsApp bot reads it
// for its Weekly job report. Pure, so `node --test` runs it.
//
// The tab is append-only: a change is a new row, and the latest row for a
// (project_code, quote_id, trade) wins. planned_days blank or 0 means removed.
// quote_id blank = the whole job; this app writes whole-job budgets only.

export const LABOUR_BUDGET_COLUMNS = [
  ['budgetId',    'budget_id'],
  ['projectCode', 'project_code'],
  ['quoteId',     'quote_id'],
  ['trade',       'trade'],
  ['plannedDays', 'planned_days'],
  ['setBy',       'set_by'],
  ['setAt',       'set_at'],
  ['note',        'note'],
];
export const LABOUR_BUDGET_HEADERS = LABOUR_BUDGET_COLUMNS.map(([, h]) => h);
export const BUDGET_ID = /^LBB-\d+$/;

/** Trades offered on the budget screen, beside any on the job's timesheets or budget. */
export const DEFAULT_TRADES = ['Painter', 'Electrician', 'Plumber', 'Carpenter', 'Aircon', 'Driver', 'General'];

const days = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

/** A tab row (array, in column order) as an object. */
export function toBudgetRow(row = []) {
  const out = {};
  LABOUR_BUDGET_COLUMNS.forEach(([field], i) => { out[field] = String(row[i] ?? '').trim(); });
  out.plannedDays = days(row[4]);
  return out;
}

/**
 * One project's live budget, Map trade → planned days, from rows in sheet order. Latest
 * row per (quote, trade) wins; a whole-job budget and per-quote ones for the same trade
 * add up. Removed ones (0 or blank) drop out.
 */
export function latestBudgets(rows = [], projectCode) {
  const latest = new Map();
  for (const r of rows) {
    if (r.projectCode !== projectCode || !r.trade) continue;
    latest.set(`${r.quoteId}\u0000${r.trade.toLowerCase()}`, r);
  }
  const byTrade = new Map();
  for (const r of latest.values()) {
    if (!r.plannedDays) continue;
    const key = [...byTrade.keys()].find(t => t.toLowerCase() === r.trade.toLowerCase()) || r.trade;
    byTrade.set(key, round2((byTrade.get(key) || 0) + r.plannedDays));
  }
  return byTrade;
}

/**
 * The budget's flag for one trade: Over above the Over level (default 100%), Watch at or
 * above the Watch level (default 80%), the same thresholds as the job's own flag. Null
 * with no budget.
 */
export function budgetFlag(actualDays, budgetDays, settings = { watchLevelPct: 80, overLevelPct: 100 }) {
  if (!budgetDays) return null;
  const pct = (actualDays / budgetDays) * 100;
  if (pct > settings.overLevelPct) return 'over';
  return pct >= settings.watchLevelPct ? 'watch' : 'ok';
}

/**
 * Budget against actual days, one row per trade that has either. `actual`: the job's
 * summariseJobLabour().byTrade, or [] when there is none or the feed is unreadable.
 */
export function budgetVsActual(budgets = new Map(), actual = [], settings) {
  const rows = new Map();
  const find = trade => [...rows.keys()].find(k => k.toLowerCase() === trade.toLowerCase());
  for (const a of actual) rows.set(a.trade, { trade: a.trade, actualDays: a.days, budgetDays: null });
  for (const [trade, d] of budgets) {
    const key = find(trade);
    if (key) rows.get(key).budgetDays = d;
    else rows.set(trade, { trade, actualDays: 0, budgetDays: d });
  }
  return [...rows.values()].map(r => ({
    ...r,
    daysLeft: r.budgetDays === null ? null : round2(r.budgetDays - r.actualDays),
    flag: budgetFlag(r.actualDays, r.budgetDays, settings),
  }));
}

/**
 * Check one budget entry from the screen. Planned days: 0 (removes it) up to 999, in
 * half days at most. Returns { trade, plannedDays, note } or { error }.
 */
export function checkBudgetEntry({ trade, plannedDays, note = '' } = {}) {
  const t = String(trade ?? '').trim();
  if (!t || t.length > 40 || !/^[\p{L}\p{N} &/().-]+$/u.test(t)) return { error: 'Each trade needs a plain name' };
  const text = String(plannedDays ?? '').trim();
  const n = text === '' ? 0 : Number(text);
  if (!Number.isFinite(n) || n < 0 || n > 999) return { error: `${t}: planned days must be 0 to 999` };
  if (Math.round(n * 2) !== n * 2) return { error: `${t}: planned days go in whole or half days` };
  return { trade: t, plannedDays: n, note: String(note ?? '').trim().slice(0, 200) };
}

/** Only the entries that change the live budget: a new figure, or a removal of a live one. */
export function changedEntries(entries = [], budgets = new Map()) {
  const current = trade => [...budgets].find(([k]) => k.toLowerCase() === trade.toLowerCase())?.[1] || 0;
  return entries.filter(e => e.plannedDays !== current(e.trade));
}
