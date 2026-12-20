// Billing on the database, through the app's own lib/billing.js and lib/claimBilling.js, against
// a throwaway database and a fake Xero (tests/support/fakeXero.mjs). Checks the rules that are
// about money: one invoice per stage however often it is pressed, the stage and the VOs it
// settles recorded together, the invoice number kept unique, the Xero refresh token spent once,
// and a progress claim's attempt cancelled when Xero refuses it. Skipped without TEST_DATABASE_URL.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admin, createTestDatabase } from './support/testDatabase.mjs';
import { workbook, botRecords } from './support/workbook.mjs';
import { fakeXero } from './support/fakeXero.mjs';

const skip = !admin && 'TEST_DATABASE_URL not set';
let testDb, xero, billing, claims, quotes, db, xeroTokens;
// Every Xero API call, and those made while a project row was locked (there must be none)
let apiCalls = 0;
const lockedDuringXero = [];

before(async () => {
  if (skip) return;
  testDb = await createTestDatabase(`projects_test_billing_${process.pid}`, { ops: workbook(), bot: botRecords() });
  const file = join(mkdtempSync(join(tmpdir(), 'projects-')), 'book.json');
  writeFileSync(file, JSON.stringify(workbook()));
  Object.assign(process.env, {
    DATA_SOURCE: 'database', DATABASE_URL: testDb.url, XERO_DRY_RUN: 'false',
    XERO_CLIENT_ID: 'id', XERO_CLIENT_SECRET: 'secret', XERO_TENANT_ID: 'tenant',
    FAKE_WORKBOOK: file, GOOGLE_PRIVATE_KEY: 'BEGIN PRIVATE KEY', GOOGLE_CLIENT_EMAIL: 'test', GOOGLE_SHEET_ID: 'fake',
  });
  register('./support/hooks.mjs', import.meta.url);
  xero = fakeXero();
  const fake = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (new URL(url).hostname === 'api.xero.com') {
      apiCalls += 1;
      const [{ locked }] = await testDb.sql`
        select (select count(*) from ops.projects) - (select count(*) from (select 1 from ops.projects for no key update skip locked) free) as locked`;
      if (Number(locked)) lockedDuringXero.push(`${init?.method || 'GET'} ${url}`);
    }
    return fake(url, init);
  };
  // The deposit the workbook shows as billed is in Xero too
  xero.invoices.push({ InvoiceID: 'inv-1', InvoiceNumber: 'INV-261019-01', Total: 300, AmountDue: 0, Status: 'AUTHORISED', LineItems: [] });
  [billing, claims, quotes, db, xeroTokens] = await Promise.all(['@/lib/billing', '@/lib/claimBilling', '@/lib/quotes', '@/lib/database.mjs', '@/lib/xeroTokens.mjs'].map(m => import(m)));
});

after(async () => {
  await db?.closeDatabase();
  await testDb?.drop();
});

test('the final stage is billed once, with the VO it settles, however often it is pressed', { skip }, async () => {
  const prep = await billing.prepareStageBill({ quoteId: 'Q-0001', stageIds: 'ST-0002' });
  assert.deepEqual(prep.blockers, []);
  assert.equal(prep.preview.amount, 400);   // balance 300 + VO1 100
  const press = () => billing.billStage({ quoteId: 'Q-0001', stageIds: ['ST-0002'], name: 'Ann', pin: '1234', expected: { amount: 400, quoteVersion: 2 } });
  const [first, second] = await Promise.all([press(), press()]);

  assert.equal(xero.posts, 1);
  assert.equal(first.billed, true);
  assert.equal(second.alreadyBilled, true);
  const [stage] = await testDb.sql`select xero_invoice_id, xero_invoice_number, xero_sync_status, billed_amount, billed_by from ops.payment_stages where stage_id = 'ST-0002'`;
  assert.deepEqual({ ...stage }, {
    xero_invoice_id: first.invoiceId, xero_invoice_number: prep.preview.invoiceNumber, xero_sync_status: 'billed', billed_amount: '400.00', billed_by: 'Ann',
  });
  const [vo] = await testDb.sql`select status, settled_on_stage_id, xero_invoice_id, billed_amount from ops.quotes where quote_id = 'Q-0002'`;
  assert.deepEqual({ ...vo }, { status: 'billed', settled_on_stage_id: 'ST-0002', xero_invoice_id: first.invoiceId, billed_amount: '100.00' });
});

test('the expired Xero token was refreshed once, under the row lock, and saved', { skip }, async () => {
  assert.equal(xero.exchanges, 1);
  const [row] = await testDb.sql`select refresh_token, expires_at > now() as fresh from ops.xero_tokens where app = 'projects'`;
  assert.deepEqual({ ...row }, { refresh_token: xero.refreshToken, fresh: true });
});

test('a refresh another request already made is used, not spent again', { skip }, async () => {
  const seen = (await db.loadXeroTokens('projects')).refreshToken;
  const exchange = async token => {
    const res = await fetch('https://identity.xero.com/connect/token', { method: 'POST', body: new URLSearchParams({ refresh_token: token }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return { accessToken: data.access_token, refreshToken: data.refresh_token, expiry: Date.now() + 1800e3 };
  };
  const [a, b] = await Promise.all([db.refreshXeroTokens('projects', seen, exchange), db.refreshXeroTokens('projects', seen, exchange)]);
  assert.equal(xero.exchanges, 2);
  assert.equal(a.refreshToken, b.refreshToken);
});

test('an invoice number held by another bill is not taken again', { skip }, async () => {
  const number = (await testDb.sql`select xero_invoice_number from ops.payment_stages where stage_id = 'ST-0002'`)[0].xero_invoice_number;
  assert.equal(await quotes.atomically('Q-0001', () => quotes.invoiceNumberTaken(number, [])), true);
  // The final's own rows: the stage, and the VO settled on its invoice
  assert.equal(await quotes.atomically('Q-0001', () => quotes.invoiceNumberTaken(number, ['ST-0002', 'Q-0002'])), false);
});

test('a progress claim Xero refuses is cancelled and takes nothing', { skip }, async () => {
  // A new job with one accepted quote, billed by claims
  await testDb.sql`insert into ops.quotes (quote_id, project_code, kind, subtotal, contract_sum, current_version, next_line_no, client_status, client_sent_at, client_accepted_at, property_type)
                   values ('Q-0050', 'PRJ-002', 'quote', 1000, 1000, 1, 2, 'accepted', '2026-10-05', '2026-10-06', 'Condo')`;
  await testDb.sql`insert into ops.quote_lines (line_id, version, quote_id, position, kind, description, service, qty, unit_price, amount)
                   values ('Q-0050-L1', 1, 'Q-0050', 1, 'item', 'work', 'PLMB', 1, 1000, 1000)`;
  await testDb.sql`insert into ops.payment_stages (quote_id, position, name, is_final) values ('Q-0050', 1, 'Final payment (balance)', true)`;
  await testDb.sql`update ops.projects set client_id = 'CON-001' where project_code = 'PRJ-002'`;

  const prep = await claims.prepareClaim({ quoteId: 'Q-0050', pct: 40 });
  assert.deepEqual(prep.blockers, []);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (init?.method === 'POST' && String(url).endsWith('/Invoices')
    ? new Response(JSON.stringify({ Elements: [{ ValidationErrors: [{ Message: 'Account code is not valid.' }] }] }), { status: 400 })
    : realFetch(url, init));
  try {
    const out = await claims.billClaim({ quoteId: 'Q-0050', pct: 40, name: 'Ann', pin: '1234', expected: { amount: prep.preview.amount, quoteVersion: 1 } });
    assert.equal(out.status, 502);
  } finally {
    globalThis.fetch = realFetch;
  }
  const rows = await testDb.sql`select xero_sync_status, xero_invoice_number from ops.progress_claims where quote_id = 'Q-0050'`;
  assert.deepEqual(rows.map(r => ({ ...r })), [{ xero_sync_status: 'cancelled', xero_invoice_number: null }]);
});

test('a wrong PIN, or the right PIN under another name, bills nothing', { skip }, async () => {
  for (const [name, pin] of [['Ann', '0000'], ['Bob', '1234']]) {
    const out = await billing.billStage({ quoteId: 'Q-0001', stageIds: ['ST-0001'], name, pin, expected: {} });
    assert.equal(out.status, 401);
  }
  await testDb.sql`update ops.users set failed_attempts = 0, locked_until = null`;
});

test('under the project lock billing reads no Xero: an invoice missing from the list stays billed until a read outside confirms it gone', { skip }, async () => {
  await testDb.sql`update ops.payment_stages set xero_invoice_id = 'inv-gone', xero_invoice_number = 'INV-261001-09', xero_sync_status = 'billed', billed_amount = 10
                   where quote_id = 'Q-0050'`;
  const docs = await quotes.xeroBeforeLock();
  const calls = apiCalls;
  const locked = await quotes.atomically('Q-0050', () => quotes.readForBilling('Q-0050', docs));
  assert.equal(apiCalls, calls);
  assert.equal(locked.stages[0].xeroInvoiceId, 'inv-gone');
  const outside = await quotes.readForBilling('Q-0050');
  assert.ok(apiCalls > calls);   // the fresh read that confirms it gone
  assert.equal(outside.stages[0].xeroInvoiceId, '');
  // Once confirmed gone, the check under the lock counts it as voided too
  assert.equal((await quotes.atomically('Q-0050', () => quotes.readForBilling('Q-0050', docs))).stages[0].xeroInvoiceId, '');
  await testDb.sql`update ops.payment_stages set xero_invoice_id = null, xero_invoice_number = null, xero_sync_status = null, billed_amount = null
                   where quote_id = 'Q-0050'`;
});

test('MAINTENANCE=1: the token is not refreshed, so Xero never spends it', { skip }, async () => {
  const store = xeroTokens.tokenStore();
  const before = await db.loadXeroTokens('projects');
  let asked = 0;
  process.env.MAINTENANCE = '1';
  try {
    await assert.rejects(store.refresh(async () => { asked += 1; return before; }), /Paused for an upgrade/);
  } finally {
    delete process.env.MAINTENANCE;
  }
  assert.equal(asked, 0);
  assert.deepEqual(await db.loadXeroTokens('projects'), before);
});

test('no Xero call was made while a project was locked', { skip }, () => {
  assert.ok(apiCalls > 0);
  assert.deepEqual(lockedDuringXero, []);
});
