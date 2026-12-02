// The Money screen: every expense and every Xero sales invoice across projects, with one
// search box and a few filters. Pure, like lib/projectFigures.mjs (whose invoiceAge it
// reuses for Paid / Unpaid / Chase / Overdue), so `node --test` runs it and a cached copy
// still ages correctly on the client.
//
// Sums are in integer cents, as everywhere else money is added up in this app.

import { invoiceAge, isDraft, readSettings } from './projectFigures.mjs';

const toCents = n => {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((Math.abs(v) + Number.EPSILON) * 100) * (v < 0 ? -1 : 1);
};
const fromCents = c => c / 100;
const sumAmounts = (rows, pick) => fromCents(rows.reduce((a, r) => a + toCents(pick(r)), 0));

const GENERAL = /^GEN-/;
export const NO_PROJECT = '__none';

// ── Rows ─────────────────────────────────────────────────────────────────────────────

/**
 * Both ledgers as one list of expense rows, newest first. `costs` are Project costs rows
 * (lib/costs listCosts), `receipted` the receipted expenses (lib/expenses
 * listReceiptedExpenses, rejected already left out); `projects` gives each its address.
 */
export function expenseRows({ costs = [], receipted = [], projects = [] }) {
  const addressOf = new Map(projects.map(p => [p.code, p.address || '']));
  const rows = [
    ...costs.map(c => ({
      id:           c.id,
      receipted:    false,
      projectCode:  String(c.projectCode || '').trim(),
      date:         c.date || '',
      categoryCode: c.categoryCode || '',
      description:  c.description || '',
      amount:       c.amount ?? null,
      payee:        '',
      submittedBy:  c.createdBy || '',
      status:       '',
    })),
    ...receipted.map(e => ({
      id:           e.id,
      receipted:    true,
      projectCode:  String(e.projectCode || '').trim(),
      date:         e.date || '',
      categoryCode: e.category || '',
      description:  e.description || '',
      amount:       e.amount ?? null,
      payee:        e.payeeName || '',
      submittedBy:  e.submittedBy || '',
      status:       e.status || '',
    })),
  ].map(r => ({ ...r, address: addressOf.get(r.projectCode) || '' }));
  return rows.sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.id).localeCompare(String(a.id)));
}

/**
 * An expense nobody can place yet: no project, or a job's expense with no category.
 * GEN-000 is company overheads and needs no category.
 */
export function needsAssigning(row) {
  if (!row.projectCode) return true;
  if (GENERAL.test(row.projectCode)) return false;
  return !String(row.categoryCode || '').trim();
}

/**
 * Every sales document with the project it belongs to. `assigned` is assignDocuments()'s
 * Map; a document fitting no project or several is unassigned (`projectCode` ''), with
 * the projects it could be in `candidates` — never guessed.
 */
export function invoiceRows(docs = [], assigned = new Map(), projects = []) {
  const addressOf = new Map(projects.map(p => [p.code, p.address || '']));
  return docs.map(doc => {
    const codes = assigned.get(doc)?.codes || [];
    const projectCode = codes.length === 1 ? codes[0] : '';
    return {
      id: doc.id, kind: doc.kind, number: doc.number || '', reference: doc.reference || '',
      contact: doc.contact || '', status: doc.status || '', draft: isDraft(doc),
      date: doc.date || '', dueDate: doc.dueDate || '', total: doc.total, due: doc.due,
      projectCode, address: addressOf.get(projectCode) || '',
      candidates: codes.length > 1 ? codes : [],
    };
  }).sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.number).localeCompare(String(a.number)));
}

/** Each invoice's state and age as of `today` (YYYY-MM-DD), from the System config thresholds. */
export function withAges(invoices = [], today, settings = readSettings()) {
  return invoices.map(i => ({ ...i, ...invoiceAge(i, today, settings) }));
}

// ── Search ───────────────────────────────────────────────────────────────────────────

/** "4800", "$4,800", "4,800.00" → 4800; null when the word is not an amount. */
export function amountFromQuery(word) {
  const text = String(word || '').replace(/[$,\s]/g, '').replace('−', '-');
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return null;
  return Number(text);
}

const sameAmount = (a, b) => a !== null && a !== undefined && toCents(a) === toCents(b);

// What the search box looks at, per kind of row: its text fields and its amounts.
const SEARCHED = {
  expense: {
    text:    r => [r.id, r.description, r.payee, r.submittedBy, r.projectCode, r.address, r.categoryCode],
    amounts: r => [r.amount],
  },
  invoice: {
    text:    r => [r.number, r.reference, r.contact, r.projectCode, r.address, ...(r.candidates || [])],
    amounts: r => [r.total, r.due],
  },
};

/**
 * Every word of the query must match the row: as text in any of its fields, or as an
 * amount equal to one of its amounts to the cent ("4800" and "$4,800" both find 4800).
 */
export function matchesQuery(row, query, kind = 'expense') {
  const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const fields = SEARCHED[kind];
  const text = fields.text(row).map(v => String(v || '').toLowerCase());
  const amounts = fields.amounts(row);
  return words.every(word => {
    if (text.some(t => t.includes(word))) return true;
    const n = amountFromQuery(word);
    return n !== null && amounts.some(a => sameAmount(a, n));
  });
}

const monthOf = date => String(date || '').slice(0, 7);
const projectMatches = (row, project) => !project
  || (project === NO_PROJECT ? !row.projectCode : row.projectCode === project);

/** Expenses matching the search and filters: { project, category, month } ('' = all). */
export function filterExpenses(rows = [], { query = '', project = '', category = '', month = '' } = {}) {
  return rows.filter(r => projectMatches(r, project)
    && (!category || r.categoryCode === category)
    && (!month || monthOf(r.date) === month)
    && matchesQuery(r, query, 'expense'));
}

/** Invoices matching the search and filters: { project, paid: '' | 'paid' | 'unpaid', month }. */
export function filterInvoices(rows = [], { query = '', project = '', paid = '', month = '' } = {}) {
  return rows.filter(r => projectMatches(r, project)
    && (!paid || (paid === 'paid' ? r.state === 'paid' : isUnpaid(r)))
    && (!month || monthOf(r.date) === month)
    && matchesQuery(r, query, 'invoice'));
}

// ── Totals ───────────────────────────────────────────────────────────────────────────

/** An approved invoice with money still due. Drafts and credit notes never are. */
export const isUnpaid = r => r.kind === 'invoice' && !r.draft && ['unpaid', 'chase', 'overdue'].includes(r.state);

export const expenseTotal = (rows = []) => sumAmounts(rows, r => r.amount);

/**
 * What an invoice list adds up to: the total invoiced (credit notes subtract, drafts are
 * listed but never counted, as on the project Summary) and the amount still due.
 */
export function invoiceTotals(rows = []) {
  const counted = rows.filter(r => !r.draft);
  const sign = r => (r.kind === 'credit' ? -1 : 1);
  return {
    total: sumAmounts(counted, r => sign(r) * Number(r.total || 0)),
    due:   sumAmounts(counted.filter(isUnpaid), r => r.due),
  };
}

/** The headline tiles, over everything loaded (not the filtered view, except `inView`). */
export function headline({ expenses = [], invoices = [], expensesInView = expenses }) {
  const toAssign = expenses.filter(needsAssigning);
  const unpaid = invoices.filter(isUnpaid);
  const chase = unpaid.filter(r => r.state === 'chase' || r.state === 'overdue');
  return {
    inView:        { count: expensesInView.length, amount: expenseTotal(expensesInView) },
    toAssign:      { count: toAssign.length, amount: expenseTotal(toAssign) },
    unpaid:        { count: unpaid.length, amount: sumAmounts(unpaid, r => r.due) },
    toChase:       { count: chase.length, amount: sumAmounts(chase, r => r.due) },
  };
}

/** The months present in some rows, newest first, as YYYY-MM. */
export function monthsOf(...lists) {
  const set = new Set();
  for (const list of lists) for (const r of list) if (/^\d{4}-\d{2}/.test(r.date || '')) set.add(monthOf(r.date));
  return [...set].sort().reverse();
}
