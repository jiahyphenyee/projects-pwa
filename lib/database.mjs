// The database side of the data layer, used when DATA_SOURCE=database (hfc-db, schema `ops`).
//
// The only code that knows where data lives in Postgres. Each function returns the shape the
// Sheets modules return today (same field names, same string/number forms), so screens and
// business rules run unchanged on either source. The modules above (lib/projects.js, lib/costs.js,
// lib/quotes.js, …) pick this or their Sheets code by `fromDatabase`; nothing else checks it.
//
// Server-only: DATABASE_URL (Supabase transaction pooler, as ops_app) never reaches the browser.
// Money is numeric in the database and read as its exact text; dates are 'YYYY-MM-DD'; times are
// ISO 8601 with the Singapore offset, as the sheet holds them. Plain .mjs with no `@/` imports, so
// `node --test` runs it against TEST_DATABASE_URL.

import postgres from 'postgres';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { PIN_FORMAT } from './constants.js';

/** Read once per process: 'database' moves every read and write here; anything else stays on the Sheet. */
export const fromDatabase = process.env.DATA_SOURCE === 'database';

/** A timestamptz as the sheet writes times: 2026-10-06T18:10:26+08:00 (Singapore has no DST). */
export function sgIso(value) {
  const ms = Date.parse(String(value).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
  return `${new Date(ms + 8 * 3600_000).toISOString().slice(0, 19)}+08:00`;
}

let pool = null;
const client = () => (pool ??= postgres(process.env.DATABASE_URL, {
  prepare: false,   // the transaction pooler (port 6543) cannot keep prepared statements
  max_pipeline: 1,  // and loses the answers to queries sent together on one connection
  query_timeout: 30,  // seconds, above the longest lock wait: a lost answer becomes an error instead of a hang
  max: 3,
  idle_timeout: 20,
  onnotice: () => {},
  types: {
    date:        { to: 1082, from: [1082], serialize: v => (v instanceof Date ? v.toISOString() : v), parse: v => v },
    timestamptz: { to: 1184, from: [1184], serialize: v => (v instanceof Date ? v.toISOString() : v), parse: sgIso },
  },
}));

/** Close the pool (tests and scripts). */
export async function closeDatabase() {
  await pool?.end();
  pool = null;
}

// Every query runs on the request's open transaction when there is one, else on the pool, so a
// function reads the same whether it is called alone or inside transaction().
const open = new AsyncLocalStorage();
const q = (...args) => (open.getStore() ?? client())(...args);

/**
 * Run `fn` in one transaction, joining the one already open unless `alone`. Rows locked inside
 * wait at most 20 s.
 */
export function transaction(fn, { alone = false } = {}) {
  if (open.getStore() && !alone) return fn();
  return client().begin(async tx => {
    await tx`set local lock_timeout = '20s'`;
    return open.run(tx, fn);
  });
}

/**
 * Lock a project for the rest of the transaction, named by its code or by one of its quotes' ids.
 * Every billing claim and quote save on a project takes this first, so two of them never interleave:
 * the database's answer to the Sheets code's write-pause-reread. NO KEY UPDATE, so costs can still be
 * added to the project meanwhile.
 */
export async function lockProject(codeOrQuoteId) {
  await q`select 1 from ops.projects where project_code = ${projectOf(codeOrQuoteId)} for no key update`;
}

/** A project's code, in SQL, from its code or one of its quotes' ids. */
const projectOf = codeOrQuoteId => q`coalesce((select project_code from ops.quotes where quote_id = ${codeOrQuoteId}), ${codeOrQuoteId})`;

const num = v => (v === null || v === undefined ? null : Number(v));
const nul = v => (v === '' || v === undefined ? null : v);
const TODAY = 'Asia/Singapore';   // the Singapore day, in SQL: (now() at time zone TODAY)::date
const sgToday = () => sgIso(new Date().toISOString()).slice(0, 10);

// ── Settings and reference data ───────────────────────────────────────────────────────────────

/** A System config value (ops.settings), or undefined. */
export async function getSetting(key) {
  const [row] = await q`select value from ops.settings where key = ${key}`;
  return row?.value;
}

/** Several settings at once: { key: value } for those present. */
export async function getSettings(keys) {
  return Object.fromEntries((await q`select key, value from ops.settings where key = any(${keys})`).map(r => [r.key, r.value]));
}

export async function listContacts() {
  return (await q`select contact_id, company_name, contact_person, array(select lower(t) from unnest(contact_types) t) as contact_types, xero_contact_id
                  from ops.contacts order by contact_id`)
    .map(r => ({
      id: r.contact_id, companyName: r.company_name, contactPerson: r.contact_person ?? '',
      types: r.contact_types, xeroContactId: r.xero_contact_id ?? '',
    }));
}

/** Every category, active or not: names stay readable on old rows. */
export async function listCategories() {
  return (await q`select category_code, category_name, is_active, xero_tracking_option from ops.categories order by sort_order, category_code`)
    .map(r => ({ code: r.category_code, name: r.category_name || r.category_code, active: r.is_active, xeroOption: r.xero_tracking_option ?? '' }));
}

// ── Projects ──────────────────────────────────────────────────────────────────────────────────

// Creation order, as the sheet's rows are: GEN-000 first, then PRJ-001, PRJ-002 … PRJ-1000.
const projectRows = where => q`
  select p.project_code, p.display_address, p.client_id, coalesce(c.company_name, p.client_name) as client_name,
         p.start_date, p.end_date, p.status, p.closed_date, p.lock_code, p.property_type
  from ops.projects p left join ops.contacts c on c.contact_id = p.client_id
  ${where}
  order by length(p.project_code), p.project_code`;

const toProject = r => ({
  code: r.project_code, address: r.display_address, clientId: r.client_id ?? '', clientName: r.client_name ?? '',
  startDate: r.start_date ?? '', endDate: r.end_date ?? '', status: r.status, closedDate: r.closed_date ?? '',
  lockCode: r.lock_code ?? '', propertyType: r.property_type ?? '',
});

export async function listProjects() {
  return (await projectRows(q``)).map(toProject);
}

export async function findProject(code) {
  const [row] = await projectRows(q`where p.project_code = ${code}`);
  return row ? toProject(row) : null;
}

/** A new project; the database makes its code. */
export async function insertProject({ address, clientId, startDate, lockCode }) {
  const [row] = await q`
    insert into ops.projects (display_address, client_id, start_date, status, lock_code)
    values (${address}, ${nul(clientId)}, ${startDate}, 'active', ${nul(lockCode)})
    returning project_code`;
  return findProject(row.project_code);
}

/** Set one of the two fields the app edits on a project. False when there is no such project. */
export async function setProjectField(code, field, value) {
  const column = { lockCode: 'lock_code', propertyType: 'property_type' }[field];
  const res = await q`update ops.projects set ${q({ [column]: nul(value) })} where project_code = ${code}`;
  return res.count > 0;
}

// ── Project costs ─────────────────────────────────────────────────────────────────────────────

const costRows = where => q`
  select pc.cost_id, pc.created_at, pc.project_code, coalesce(pc.address_as_entered, p.display_address) as display_address,
         pc.cost_date, pc.cost_type, pc.category_code, coalesce(cat.category_name, pc.category_code) as category_name,
         pc.description, pc.amount, pc.invoiced, pc.invoiced_date, pc.invoice_ref, pc.created_by, pc.quote_id
  from ops.project_costs pc
  join ops.projects p on p.project_code = pc.project_code
  left join ops.categories cat on cat.category_code = pc.category_code
  ${where}
  order by length(pc.cost_id), pc.cost_id`;

const toCost = r => ({
  id: r.cost_id, createdAt: r.created_at, projectCode: r.project_code, displayAddress: r.display_address,
  date: r.cost_date ?? '', costType: r.cost_type, categoryCode: r.category_code ?? '', categoryName: r.category_name ?? '',
  description: r.description, amount: num(r.amount), invoiced: r.invoiced, invoicedDate: r.invoiced_date ?? '',
  invoiceRef: r.invoice_ref ?? '', createdBy: r.created_by ?? '', quoteId: r.quote_id ?? '',
});

export async function listCosts(projectCode) {
  return (await costRows(projectCode ? q`where pc.project_code = ${projectCode}` : q``)).map(toCost);
}

async function findCost(id) {
  const [row] = await costRows(q`where pc.cost_id = ${id}`);
  return row ? toCost(row) : null;
}

/**
 * A new cost; the database makes its id. The address typed on it is kept only where it differs
 * from its project's. Null when there is no such project.
 */
export async function insertCost(c) {
  const [row] = await q`
    insert into ops.project_costs (project_code, address_as_entered, cost_date, cost_type, category_code, description, amount, created_by, quote_id)
    select p.project_code, nullif(nullif(${c.displayAddress ?? ''}::text, ''), p.display_address), ${c.date}::date, ${c.costType}::text,
           ${c.categoryCode}::text, ${c.description}::text, ${c.amount}::numeric, ${nul(c.createdBy)}::text, ${nul(c.quoteId)}::text
    from ops.projects p where p.project_code = ${c.projectCode}
    returning cost_id`;
  return row ? findCost(row.cost_id) : null;
}

/** Tick or untick. `ref` undefined leaves invoice_ref as it is. Null when there is no such cost. */
export async function setCostInvoiced(id, invoiced, ref) {
  const res = await q`
    update ops.project_costs
    set invoiced = ${invoiced}, invoiced_date = ${invoiced ? q`(now() at time zone ${TODAY})::date` : null},
        invoice_ref = ${ref === undefined ? q`invoice_ref` : nul(ref)}
    where cost_id = ${id}`;
  return res.count ? findCost(id) : null;
}

/** Rewrite the cost's own fields; `quoteId` undefined leaves the picked quote. Null when there is no such cost. */
export async function updateCostFields(id, { date, costType, categoryCode, description, amount, quoteId }) {
  const res = await q`
    update ops.project_costs
    set cost_date = ${date}, cost_type = ${costType}, category_code = ${categoryCode}, description = ${description},
        amount = ${amount}, quote_id = ${quoteId === undefined ? q`quote_id` : nul(quoteId)}
    where cost_id = ${id}`;
  return res.count ? findCost(id) : null;
}

export async function deleteCost(id) {
  return (await q`delete from ops.project_costs where cost_id = ${id}`).count > 0;
}

/** Mark every cost on a project invoiced (or not); rows already so are left, dates and all. */
export async function setProjectCostsInvoiced(projectCode, invoiced) {
  const res = await q`
    update ops.project_costs
    set invoiced = ${invoiced}, invoiced_date = ${invoiced ? q`(now() at time zone ${TODAY})::date` : null}
    where project_code = ${projectCode} and invoiced <> ${invoiced}`;
  return res.count;
}

// ── Receipted expenses (read-only here) and their invoiced state ──────────────────────────────

/** Not rejected, not a test entry; UNLINKED for one with no project, as the sheet has it. */
export async function listReceiptedExpenses(projectCode) {
  return (await q`
    select expense_id, coalesce(project_code, 'UNLINKED') as project_code, expense_date, category_code, description, amount,
           payee_name, submitted_by, cost_type, xero_bill_id, admin_status
    from ops.receipted_expenses
    where not is_test and lower(coalesce(admin_status, '')) <> 'rejected'
      ${projectCode ? q`and project_code is not distinct from nullif(${projectCode}, 'UNLINKED')` : q``}
    order by expense_date desc, expense_id desc`)
    .map(r => ({
      id: r.expense_id, projectCode: r.project_code, date: r.expense_date, category: r.category_code ?? '',
      description: r.description, amount: num(r.amount), payeeName: r.payee_name ?? '', submittedBy: r.submitted_by ?? '',
      costType: r.cost_type ?? '', xeroBillId: r.xero_bill_id ?? '', status: (r.admin_status || 'pending').toLowerCase(),
    }));
}

export async function findReceiptedExpense(id) {
  const [r] = await q`select expense_id, coalesce(project_code, 'UNLINKED') as project_code, xero_bill_id from ops.receipted_expenses where expense_id = ${id}`;
  return r ? { id: r.expense_id, projectCode: r.project_code, xeroBillId: r.xero_bill_id ?? '' } : null;
}

const toInvoicing = r => ({ id: r.expense_id, invoiced: r.invoiced, invoicedDate: r.invoiced_date ?? '', invoiceRef: r.invoice_ref ?? '' });

/** expense_id → { invoiced, invoicedDate, invoiceRef }, for every expense ever ticked. */
export async function readInvoicingMap() {
  const rows = await q`select expense_id, invoiced, invoiced_date, invoice_ref from ops.receipted_expenses
                       where invoiced or invoiced_date is not null or invoice_ref is not null`;
  return new Map(rows.map(r => [r.expense_id, toInvoicing(r)]));
}

/** Tick or untick one expense; `ref` undefined leaves invoice_ref. Null when there is no such expense. */
export async function setExpenseInvoiced(id, invoiced, ref) {
  const [row] = await q`
    update ops.receipted_expenses
    set invoiced = ${invoiced}, invoiced_date = ${invoiced ? q`(now() at time zone ${TODAY})::date` : null},
        invoice_ref = ${ref === undefined ? q`invoice_ref` : nul(ref)}
    where expense_id = ${id}
    returning expense_id, invoiced, invoiced_date, invoice_ref`;
  return row ? toInvoicing(row) : null;
}

/** Tick or untick several; those already so are left. Returns how many changed. */
export async function setExpensesInvoiced(ids, invoiced) {
  const res = await q`
    update ops.receipted_expenses
    set invoiced = ${invoiced}, invoiced_date = ${invoiced ? q`(now() at time zone ${TODAY})::date` : null}
    where expense_id = any(${ids}) and invoiced <> ${invoiced}`;
  return res.count;
}

// ── Xero links ────────────────────────────────────────────────────────────────────────────────

const toLink = r => ({ xeroId: r.xero_id, xeroNumber: r.xero_number ?? '', projectCode: r.project_code ?? '', linkedBy: r.linked_by ?? '', linkedAt: r.linked_at ?? '' });

/** Live links only: an unlinked invoice keeps its row with no project. */
export async function readXeroLinks() {
  return (await q`select * from ops.xero_links where project_code is not null order by xero_id`).map(toLink);
}

/** Link (or unlink, with no project) one invoice. Unlinking one never linked writes nothing and returns null. */
export async function setXeroLink({ xeroId, xeroNumber, projectCode, by }) {
  const [row] = await q`
    insert into ops.xero_links (xero_id, xero_number, project_code, linked_by, linked_at)
    select ${xeroId}, ${nul(xeroNumber)}, ${nul(projectCode)}, ${nul(by)}, now()
    where ${nul(projectCode)}::text is not null or exists (select 1 from ops.xero_links where xero_id = ${xeroId})
    on conflict (xero_id) do update set project_code = excluded.project_code, linked_by = excluded.linked_by, linked_at = excluded.linked_at
    returning *`;
  return row ? toLink(row) : null;
}

// ── Price history ─────────────────────────────────────────────────────────────────────────────

export async function listPriceHistory() {
  return (await q`select * from ops.price_history order by length(history_id), history_id`).map(r => ({
    id: r.history_id, description: r.description, service: r.service ?? '', unit: r.unit ?? '',
    unitPrice: num(r.unit_price), qty: num(r.qty), propertyType: r.property_type ?? '', client: r.client ?? '',
    quotedAt: r.quoted_at, source: r.source, quoteId: r.quote_id ?? '', lineId: r.line_id ?? '',
    xeroInvoiceId: r.xero_invoice_id ?? '', xeroLineId: r.xero_line_id ?? '',
  }));
}

/** Make a quote's history rows exactly `lines` (keyed on line_id); new rows get database ids. */
export async function syncPriceHistory({ quoteId, propertyType, clientName, source, lines }) {
  const rows = lines.map(l => ({
    description: l.description, service: nul(l.service), unit: nul(l.unit), unit_price: l.unitPrice, qty: l.qty,
    property_type: nul(propertyType), client: nul(clientName), quoted_at: sgToday(), source, quote_id: quoteId, line_id: l.id,
  }));
  const written = rows.length ? await q`
    insert into ops.price_history ${q(rows)}
    on conflict (line_id) where line_id is not null do update set
      description = excluded.description, service = excluded.service, unit = excluded.unit, unit_price = excluded.unit_price,
      qty = excluded.qty, property_type = excluded.property_type, client = excluded.client, quoted_at = excluded.quoted_at,
      source = excluded.source, quote_id = excluded.quote_id
    returning xmax = 0 as added` : [];
  const removed = await q`delete from ops.price_history where quote_id = ${quoteId} and line_id <> all(${rows.map(r => r.line_id)})`;
  const added = written.filter(r => r.added).length;
  return { updated: written.length - added, added, removed: removed.count };
}

// ── Quotes, lines, stages, claims ─────────────────────────────────────────────────────────────

const toQuote = r => ({
  id: r.quote_id, projectCode: r.project_code, kind: r.kind, voNumber: r.vo_number, propertyType: r.property_type ?? '',
  showUnit: r.show_unit, discountMode: r.discount_mode ?? '', discountValue: num(r.discount_value),
  subtotal: num(r.subtotal), contractSum: num(r.contract_sum), status: r.status, currentVersion: r.current_version,
  nextLineNo: r.next_line_no, xeroInvoiceId: r.xero_invoice_id ?? '', xeroInvoiceNumber: r.xero_invoice_number ?? '',
  billedAmount: num(r.billed_amount), billedAt: r.billed_at ?? '', billedBy: r.billed_by ?? '', createdAt: r.created_at,
  createdBy: r.created_by ?? '', updatedAt: r.updated_at, updatedBy: r.updated_by ?? '', issueVersion: r.issue_version ?? 1,
  voReason: r.vo_reason ?? '', voTitle: r.vo_title ?? '', settledOnStageId: r.settled_on_stage_id ?? '',
  clientStatus: r.client_status ?? '', clientSentAt: r.client_sent_at ?? '', clientAcceptedAt: r.client_accepted_at ?? '',
  title: r.title ?? '', trade: r.trade ?? '', parentQuoteId: r.parent_quote_id ?? '',
});

const toLine = r => ({
  id: r.line_id, quoteId: r.quote_id, version: r.version, position: r.position, kind: r.kind, description: r.description,
  service: r.service ?? '', qty: num(r.qty), unit: r.unit ?? '', unitPrice: num(r.unit_price), amount: num(r.amount) ?? 0,
});

const toStage = r => ({
  id: r.stage_id, quoteId: r.quote_id, position: r.position, name: r.name, sharePct: num(r.share_pct), isFinal: r.is_final,
  billedAmount: num(r.billed_amount), billedAt: r.billed_at ?? '', billedBy: r.billed_by ?? '',
  xeroInvoiceId: r.xero_invoice_id ?? '', xeroInvoiceNumber: r.xero_invoice_number ?? '', xeroSyncStatus: r.xero_sync_status ?? '',
  quoteVersion: r.quote_version, updatedAt: r.updated_at, pdfAttachedAt: r.pdf_attached_at ?? '',
});

const toClaim = r => ({
  id: r.claim_id, quoteId: r.quote_id, claimNo: r.claim_no, pctDone: num(r.pct_done), contractSum: num(r.contract_sum),
  grossToDate: num(r.gross_to_date), billedBefore: num(r.billed_before), mainAmount: num(r.main_amount), voIds: r.vo_ids,
  voAmount: num(r.vo_amount), total: num(r.total), xeroInvoiceId: r.xero_invoice_id ?? '', xeroInvoiceNumber: r.xero_invoice_number ?? '',
  xeroSyncStatus: r.xero_sync_status ?? '', billedAt: r.billed_at ?? '', billedBy: r.billed_by ?? '', createdAt: r.created_at,
  createdBy: r.created_by ?? '', updatedAt: r.updated_at,
});

export const listQuotes = async () => (await q`select * from ops.quotes order by length(quote_id), quote_id`).map(toQuote);
/**
 * Quote lines. `project` (its code or one of its quotes' ids): the live version of each of its
 * quotes, plus every version of `quoteId`. `quoteId` alone: that quote's, of `version` if given.
 * Neither: every line.
 */
export async function listQuoteLines({ project, quoteId, version } = {}) {
  const where = project ? q`where (qt.project_code = ${projectOf(project)} and l.version = qt.current_version) or l.quote_id = ${quoteId ?? null}`
    : quoteId ? q`where l.quote_id = ${quoteId} ${version === undefined ? q`` : q`and l.version = ${version}`}`
    : q``;
  return (await q`select l.* from ops.quote_lines l join ops.quotes qt using (quote_id) ${where}
                  order by l.quote_id, l.version, l.position`).map(toLine);
}

/** Payment stages: a project's (its code or one of its quotes' ids), one quote's, or every one. */
export async function listStages({ project, quoteId } = {}) {
  const where = project ? q`where s.quote_id in (select quote_id from ops.quotes where project_code = ${projectOf(project)})`
    : quoteId ? q`where s.quote_id = ${quoteId}`
    : q``;
  return (await q`select s.* from ops.payment_stages s ${where} order by length(s.stage_id), s.stage_id`).map(toStage);
}
export const listClaims = async () => (await q`select * from ops.progress_claims order by created_at, claim_id`).map(toClaim);

/** A new quote id from the database's sequence (Q-0012). */
export async function newQuoteId() {
  return (await q`select ops.next_id('Q-', 'ops.quote_seq', 4) as id`)[0].id;
}

// The quote row in three parts, as the sheet writes it: the core (A:Z) that saves and billing
// rewrite, the name (AD:AF) a save adds, and the client's answer (AA:AC) only setClientStatus writes.
const quoteCore = x => ({
  project_code: x.projectCode, kind: x.kind, vo_number: x.voNumber ?? null, property_type: nul(x.propertyType),
  show_unit: !!x.showUnit, discount_mode: nul(x.discountMode), discount_value: x.discountValue ?? null,
  subtotal: x.subtotal, contract_sum: x.contractSum, status: x.status, current_version: x.currentVersion,
  next_line_no: x.nextLineNo, xero_invoice_id: nul(x.xeroInvoiceId), xero_invoice_number: nul(x.xeroInvoiceNumber),
  billed_amount: x.billedAmount ?? null, billed_at: nul(x.billedAt), billed_by: nul(x.billedBy), created_by: nul(x.createdBy),
  updated_by: nul(x.updatedBy), issue_version: x.issueVersion ?? 1, vo_reason: nul(x.voReason), vo_title: nul(x.voTitle),
  settled_on_stage_id: nul(x.settledOnStageId),
});
const quoteName = x => ({ title: nul(x.title), trade: nul(x.trade), parent_quote_id: nul(x.parentQuoteId) });

/** A brand-new quote or VO row, every column. */
export async function insertQuote(x) {
  await q`insert into ops.quotes ${q({
    quote_id: x.id, ...quoteCore(x), ...quoteName(x), created_at: nul(x.createdAt) ?? new Date().toISOString(),
    client_status: nul(x.clientStatus), client_sent_at: nul(x.clientSentAt), client_accepted_at: nul(x.clientAcceptedAt),
  })}`;
}

/** A save: the core and the name, never the client's answer. */
export async function updateSavedQuote(x) {
  await q`update ops.quotes set ${q({ ...quoteCore(x), ...quoteName(x) })} where quote_id = ${x.id}`;
}

/** Rewrite the core of several quote rows (a VO's billed state, VOs settled on an invoice). */
export async function writeQuotes(list) {
  if (!list.length) return;
  await transaction(() => Promise.all(list.map(async x => {
    const res = await q`update ops.quotes set ${q(quoteCore(x))} where quote_id = ${x.id}`;
    if (!res.count) throw new Error(`${x.id} is no longer in the quotes table`);
  })));
}

/** Raise the client-facing version, only if it is still `from`. False when it has moved on. */
export async function setIssueVersion(quoteId, from, next) {
  const res = await q`update ops.quotes set issue_version = ${next} where quote_id = ${quoteId} and issue_version = ${from}`;
  return res.count > 0;
}

export async function setClientAnswer(quoteId, { clientStatus, clientSentAt, clientAcceptedAt }) {
  await q`update ops.quotes set client_status = ${nul(clientStatus)}, client_sent_at = ${nul(clientSentAt)},
          client_accepted_at = ${nul(clientAcceptedAt)} where quote_id = ${quoteId}`;
}

/** One saved version of a quote's lines, as a block. */
export async function insertLines(lines) {
  if (!lines.length) return;
  const item = l => l.kind === 'item';
  await q`insert into ops.quote_lines ${q(lines.map(l => ({
    line_id: l.id, version: l.version, quote_id: l.quoteId, position: l.position, kind: l.kind, description: l.description,
    service: nul(l.service), qty: item(l) ? l.qty : null, unit: item(l) ? nul(l.unit) : null,
    unit_price: item(l) ? l.unitPrice : null, amount: item(l) ? l.amount : null,
  })))}`;
}

export async function deleteLineVersions(quoteId, versions) {
  if (!versions.length) return 0;
  return (await q`delete from ops.quote_lines where quote_id = ${quoteId} and version = any(${versions})`).count;
}

const stageRow = s => ({
  quote_id: s.quoteId, position: s.position, name: s.name, share_pct: s.sharePct ?? null, is_final: !!s.isFinal,
  billed_amount: s.billedAmount ?? null, billed_at: nul(s.billedAt), billed_by: nul(s.billedBy),
  xero_invoice_id: nul(s.xeroInvoiceId), xero_invoice_number: nul(s.xeroInvoiceNumber), xero_sync_status: nul(s.xeroSyncStatus),
  quote_version: s.quoteVersion ?? null, pdf_attached_at: nul(s.pdfAttachedAt),
});

/** Rewrite stage rows in place, all or none. */
export async function writeStages(list) {
  if (!list.length) return;
  await transaction(() => Promise.all(list.map(async s => {
    const res = await q`update ops.payment_stages set ${q(stageRow(s))} where stage_id = ${s.id}`;
    if (!res.count) throw new Error(`Stage ${s.id} is no longer in the payment stages table`);
  })));
}

/** A save's stage changes. Returns `inserts` with the ids the database gave them, in order. */
export async function saveStages({ updates, inserts, deletes }) {
  await writeStages(updates);
  // Matched back by position (one quote's stages, each at its own), not by the order rows return in
  const made = inserts.length ? await q`insert into ops.payment_stages ${q(inserts.map(stageRow))} returning stage_id, position` : [];
  if (deletes.length) await q`delete from ops.payment_stages where stage_id = any(${deletes.map(s => s.id)})`;
  return inserts.map(s => ({ ...s, id: made.find(r => r.position === s.position).stage_id }));
}

/** An invoice on its stages and the VOs it settles, together. */
export function writeBilled(stages, vos = []) {
  return transaction(async () => { await writeStages(stages); await writeQuotes(vos); });
}

const claimRow = c => ({
  quote_id: c.quoteId, claim_no: c.claimNo, pct_done: c.pctDone, contract_sum: c.contractSum, gross_to_date: c.grossToDate,
  billed_before: c.billedBefore, main_amount: c.mainAmount, vo_ids: c.voIds || [], vo_amount: c.voAmount ?? 0, total: c.total,
  xero_invoice_id: nul(c.xeroInvoiceId), xero_invoice_number: nul(c.xeroInvoiceNumber), xero_sync_status: nul(c.xeroSyncStatus),
  billed_at: nul(c.billedAt), billed_by: nul(c.billedBy), created_by: nul(c.createdBy),
});

export async function insertClaim(c) {
  await q`insert into ops.progress_claims ${q({ claim_id: c.id, ...claimRow(c), created_at: c.createdAt })}`;
}

export async function writeClaims(list) {
  if (!list.length) return;
  await transaction(() => Promise.all(list.map(async c => {
    const res = await q`update ops.progress_claims set ${q(claimRow(c))} where claim_id = ${c.id}`;
    if (!res.count) throw new Error(`Claim ${c.id} is no longer in the progress claims table`);
  })));
}

export function writeClaimBilled(claim, vos = []) {
  return transaction(async () => { await writeClaims([claim]); await writeQuotes(vos); });
}

/**
 * Whether another bill holds this invoice number. Invoice numbers are the app's own
 * (INV-YYMMDD-XX); this keeps each on one invoice across every project. Rows in `ownIds` (the
 * attempt's own stages, VO or claim) don't count. Call inside a transaction: the number stays
 * locked until it commits, so two bills can't both take it.
 */
export async function invoiceNumberTaken(number, ownIds = []) {
  await q`select pg_advisory_xact_lock(hashtext(${'invoice-number:' + number}))`;
  const [row] = await q`
    select exists (select 1 from ops.payment_stages where xero_invoice_number = ${number} and stage_id <> all(${ownIds})
                   union all select 1 from ops.quotes where xero_invoice_number = ${number} and quote_id <> all(${ownIds})
                   union all select 1 from ops.progress_claims where xero_invoice_number = ${number} and claim_id <> all(${ownIds})) as taken`;
  return row.taken;
}

// ── Sign-in ───────────────────────────────────────────────────────────────────────────────────

const scryptAsync = promisify(scrypt);

/** `scrypt$<salt>$<hash>` (hfc-db) against a typed PIN, in constant time. */
export async function pinMatches(pin, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = await scryptAsync(pin, Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(want, got);
}

/** Checked for an unknown or locked name, so every try costs one scrypt and timing doesn't tell names apart. */
const NO_USER_HASH = `scrypt$${randomBytes(16).toString('base64')}$${Buffer.alloc(32).toString('base64')}`;

/**
 * { name, role } when `pin` is this user's, else null; the name is matched without regard to case.
 * Current 4-digit PINs and new 6-digit ones both work. Each try is counted before the PIN is
 * checked, in the one statement that refuses a locked user, so parallel guesses can't all get in
 * ahead of the lock: from the 5th wrong PIN in a row that user waits 2^(n-5) minutes (at most an
 * hour) before any PIN is tried again. A right one clears the count.
 */
export async function verifyPin(name, pin) {
  if (typeof pin !== 'string' || !PIN_FORMAT.test(pin) || !String(name ?? '').trim()) return null;
  const [user] = await q`
    update ops.users set failed_attempts = failed_attempts + 1,
      locked_until = case when failed_attempts + 1 >= 5
        then now() + least(interval '1 minute' * power(2, failed_attempts + 1 - 5), interval '1 hour') end
    where lower(name) = lower(${String(name).trim()}) and active and role is not null
      and (locked_until is null or locked_until <= now())
    returning name, role, pin_hash`;
  if (!await pinMatches(pin, user?.pin_hash ?? NO_USER_HASH) || !user) return null;
  await q`update ops.users set failed_attempts = 0, locked_until = null where name = ${user.name}`;
  return { name: user.name, role: user.role };
}

// ── Xero tokens ───────────────────────────────────────────────────────────────────────────────

const toTokens = r => ({ accessToken: r?.access_token ?? '', refreshToken: r?.refresh_token ?? '', expiry: r ? Date.parse(r.expires_at) : 0 });

export async function loadXeroTokens(app) {
  const [row] = await q`select access_token, refresh_token, expires_at from ops.xero_tokens where app = ${app}`;
  return toTokens(row);
}

/**
 * Refresh under the app's row lock, so two requests never spend the same single-use refresh token.
 * `seen` is the refresh token the caller last read: if the row holds another, a request refreshed it
 * meanwhile and that pair is returned untouched. Otherwise `exchange(refreshToken)` asks Xero and the
 * new pair is written before the lock is let go. Always its own transaction, even when called
 * inside another (a billing claim reading Xero): the token Xero has just spent must be saved
 * whatever becomes of that one.
 */
export function refreshXeroTokens(app, seen, exchange) {
  return transaction(async () => {
    const [row] = await q`select access_token, refresh_token, expires_at from ops.xero_tokens where app = ${app} for update`;
    if (!row) throw new Error(`No Xero tokens stored for "${app}": run scripts/xero-auth.mjs`);
    if (row.refresh_token !== seen) return toTokens(row);
    const t = await exchange(row.refresh_token);
    await writeXeroTokens(app, t);
    return t;
  }, { alone: true });
}

/** Store an app's token pair, adding its row the first time (scripts/xero-auth.mjs). */
export async function writeXeroTokens(app, { accessToken, refreshToken, expiry }) {
  await q`insert into ops.xero_tokens (app, access_token, refresh_token, expires_at)
          values (${app}, ${accessToken}, ${refreshToken}, ${new Date(expiry)})
          on conflict (app) do update set access_token = excluded.access_token, refresh_token = excluded.refresh_token,
            expires_at = excluded.expires_at, updated_at = now()`;
}
