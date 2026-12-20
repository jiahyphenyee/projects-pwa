// lib/database.mjs on its own, against a throwaway database filled from the made-up workbook:
// what the database adds over the Sheet (transactions, the project lock, the Singapore day,
// hashed PINs, the delete log). The same-results-as-the-Sheet checks are in dataSource.test.mjs.
// Skipped without TEST_DATABASE_URL.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { admin, createTestDatabase } from './support/testDatabase.mjs';
import { workbook, botRecords } from './support/workbook.mjs';
import * as db from '../lib/database.mjs';

const skip = !admin && 'TEST_DATABASE_URL not set';
let testDb;

before(async () => {
  if (skip) return;
  testDb = await createTestDatabase(`projects_test_db_${process.pid}`, { ops: workbook(), bot: botRecords() });
  process.env.DATABASE_URL = testDb.url;   // the pool opens on the first query
});

after(async () => {
  await db.closeDatabase();
  await testDb?.drop();
});

const sgDay = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

test('times read as Singapore time; a UTC evening is the next Singapore day', () => {
  assert.equal(db.sgIso('2026-10-05 16:30:00+00'), '2026-10-06T00:30:00+08:00');
  assert.equal(db.sgIso('2026-10-05 09:00:00.123456+00'), '2026-10-05T17:00:00+08:00');
  assert.equal(db.sgIso('2026-10-06 00:30:00+08'), '2026-10-06T00:30:00+08:00');
});

test('a cost ticked as invoiced is dated the Singapore day', { skip }, async () => {
  const cost = await db.setCostInvoiced('PC-0003', true, undefined);
  assert.equal(cost.invoicedDate, sgDay());
  assert.equal(cost.invoiceRef, '');
});

test('a cost created just after midnight in Singapore shows that day', { skip }, async () => {
  await testDb.sql`update ops.project_costs set created_at = '2026-10-05 16:30:00+00' where cost_id = 'PC-0001'`;
  const [cost] = (await db.listCosts('PRJ-001')).filter(c => c.id === 'PC-0001');
  assert.equal(cost.createdAt, '2026-10-06T00:30:00+08:00');
});

test('money comes back exact, never through float sums', { skip }, async () => {
  const added = await db.insertCost({ projectCode: 'PRJ-001', date: '2026-11-01', costType: 'material', categoryCode: 'PLMB', description: 'x', amount: 0.1 + 0.2 });
  assert.equal(added.amount, 0.3);
  const [row] = await testDb.sql`select amount::text from ops.project_costs where cost_id = ${added.id}`;
  assert.equal(row.amount, '0.30');
});

test('test expense claims are left out of every list', { skip }, async () => {
  await testDb.sql`update ops.receipted_expenses set is_test = true where expense_id = 'EXP-204'`;
  assert.ok(!(await db.listReceiptedExpenses()).some(e => e.id === 'EXP-204'));
  await testDb.sql`update ops.receipted_expenses set is_test = false where expense_id = 'EXP-204'`;
});

test('two transactions locking one project run one after the other', { skip }, async () => {
  const seen = [];
  const claim = (who, wait) => db.transaction(async () => {
    await db.lockProject('Q-0001');   // by a quote's id: its project
    const [stage] = await db.listStages().then(list => list.filter(s => s.id === 'ST-0002'));
    seen.push([who, stage.xeroSyncStatus]);
    await new Promise(r => setTimeout(r, wait));
    if (!stage.xeroSyncStatus) await db.writeStages([{ ...stage, xeroSyncStatus: `sending:${who}` }]);
  });
  await Promise.all([claim('a', 150), new Promise(r => setTimeout(r, 30)).then(() => claim('b', 0))]);
  assert.deepEqual(seen, [['a', ''], ['b', 'sending:a']]);
  await testDb.sql`update ops.payment_stages set xero_sync_status = null where stage_id = 'ST-0002'`;
});

test('a cost can still be added while its project is locked', { skip }, async () => {
  await db.transaction(async () => {
    await db.lockProject('PRJ-001');
    const other = (await import('postgres')).default(testDb.url, { max: 1, onnotice: () => {} });
    try {
      await other`set lock_timeout = '2s'`;
      await other`insert into ops.project_costs (project_code, cost_date, cost_type, amount) values ('PRJ-001', '2026-11-01', 'material', 1)`;
    } finally {
      await other.end();
    }
  });
});

test('a Xero refresh inside another transaction is saved even when that one rolls back', { skip }, async () => {
  const seen = (await db.loadXeroTokens('projects')).refreshToken;
  const fresh = { accessToken: 'acc-new', refreshToken: 'ref-new', expiry: Date.now() + 1800e3 };
  await assert.rejects(db.transaction(async () => {
    await db.refreshXeroTokens('projects', seen, async () => fresh);
    throw new Error('the claim failed');
  }), /the claim failed/);
  assert.equal((await db.loadXeroTokens('projects')).refreshToken, 'ref-new');
});

test('writing several stages is all or nothing', { skip }, async () => {
  const [stage] = (await db.listStages()).filter(s => s.id === 'ST-0002');
  await assert.rejects(db.writeStages([{ ...stage, name: 'Changed' }, { ...stage, id: 'ST-9999' }]), /ST-9999/);
  const [after] = (await db.listStages()).filter(s => s.id === 'ST-0002');
  assert.equal(after.name, stage.name);
});

test('PINs: by name and PIN; the 4-digit PIN and a new 6-digit one sign in; an inactive user does not', { skip }, async () => {
  assert.deepEqual(await db.verifyPin('ann', '1234'), { name: 'Ann', role: 'admin' });
  assert.equal(await db.verifyPin('Bob', '1234'), null);   // Ann's PIN under another name
  assert.equal(await db.verifyPin('', '1234'), null);
  const salt = randomBytes(16);
  const hash = `scrypt$${salt.toString('base64')}$${scryptSync('246810', salt, 32).toString('base64')}`;
  await testDb.sql`insert into ops.users (name, role, pin_hash) values ('Dee', 'office', ${hash})`;
  assert.deepEqual(await db.verifyPin('Dee', '246810'), { name: 'Dee', role: 'office' });
  await testDb.sql`update ops.users set active = false where name = 'Dee'`;
  assert.equal(await db.verifyPin('Dee', '246810'), null);
  assert.equal(await db.verifyPin('Ann', '12a4'), null);
});

test('PINs: from the 5th wrong PIN in a row that user waits 1, 2, 4 … minutes, at most an hour; others are not locked', { skip }, async () => {
  await testDb.sql`update ops.users set failed_attempts = 0, locked_until = null`;
  const state = async () => (await testDb.sql`
    select failed_attempts as n, round(extract(epoch from locked_until - now()) / 60) as minutes from ops.users where name = 'Ann'`)[0];
  for (let i = 0; i < 4; i++) assert.equal(await db.verifyPin('Ann', '0000'), null);
  assert.deepEqual({ ...(await state()) }, { n: 4, minutes: null });
  assert.equal(await db.verifyPin('Ann', '0000'), null);
  assert.deepEqual({ ...(await state()) }, { n: 5, minutes: '1' });
  // Locked: even the right PIN is refused, and the count does not move
  assert.equal(await db.verifyPin('Ann', '1234'), null);
  assert.equal((await state()).n, 5);
  // Bob is not locked by Ann's wrong tries
  assert.deepEqual(await db.verifyPin('Bob', '5678'), { name: 'Bob', role: 'office' });

  await testDb.sql`update ops.users set locked_until = now() - interval '1 second' where name = 'Ann'`;
  assert.equal(await db.verifyPin('Ann', '0000'), null);
  assert.deepEqual({ ...(await state()) }, { n: 6, minutes: '2' });
  await testDb.sql`update ops.users set failed_attempts = 20, locked_until = null where name = 'Ann'`;
  assert.equal(await db.verifyPin('Ann', '0000'), null);
  assert.equal((await state()).minutes, '60');

  // A right PIN once the wait is over clears both
  await testDb.sql`update ops.users set locked_until = now() - interval '1 second' where name = 'Ann'`;
  assert.deepEqual(await db.verifyPin('ANN', '1234'), { name: 'Ann', role: 'admin' });
  const [ann] = await testDb.sql`select failed_attempts, locked_until from ops.users where name = 'Ann'`;
  assert.deepEqual({ ...ann }, { failed_attempts: 0, locked_until: null });
});

test('PINs: 20 wrong PINs at once count no more than the 5 that lock the user', { skip }, async () => {
  await testDb.sql`update ops.users set failed_attempts = 0, locked_until = null`;
  const results = await Promise.all(Array.from({ length: 20 }, () => db.verifyPin('Ann', '0000')));
  assert.ok(results.every(r => r === null));
  const [ann] = await testDb.sql`select failed_attempts, locked_until > now() as locked from ops.users where name = 'Ann'`;
  assert.deepEqual({ ...ann }, { failed_attempts: 5, locked: true });
  assert.equal(await db.verifyPin('Ann', '1234'), null);
  await testDb.sql`update ops.users set failed_attempts = 0, locked_until = null`;
});

test('PINs: an unknown name costs the same one scrypt as a known one', { skip }, async () => {
  const time = async name => { const t = performance.now(); await db.verifyPin(name, '0000'); return performance.now() - t; };
  await time('Nobody');   // warm up
  const known = await time('Bob'), unknown = await time('Nobody');
  assert.ok(unknown > known / 3, `unknown ${unknown.toFixed(1)} ms vs known ${known.toFixed(1)} ms`);
  await testDb.sql`update ops.users set failed_attempts = 0, locked_until = null`;
});

test('Xero tokens: the auth script adds an app\'s row the first time and replaces it after', { skip }, async () => {
  const expiry = Date.parse('2026-12-20T10:00:00Z');
  await db.writeXeroTokens('dashboard', { accessToken: 'a1', refreshToken: 'r1', expiry });
  await db.writeXeroTokens('dashboard', { accessToken: 'a2', refreshToken: 'r2', expiry: expiry + 60e3 });
  assert.deepEqual(await db.loadXeroTokens('dashboard'), { accessToken: 'a2', refreshToken: 'r2', expiry: expiry + 60e3 });
});

test('quote lines and stages are read for one quote, one version or one project in SQL', { skip }, async () => {
  const all = await db.listQuoteLines();
  const [quote] = (await db.listQuotes()).filter(x => x.id === 'Q-0001');
  await testDb.sql`insert into ops.quote_lines (line_id, version, quote_id, position, kind, description, qty, unit_price, amount)
                   values ('Q-0001-L9', ${quote.currentVersion + 5}, 'Q-0001', 1, 'item', 'orphan', 1, 1, 1)`;
  const live = l => l.version === quote.currentVersion;
  assert.deepEqual(await db.listQuoteLines({ quoteId: 'Q-0001', version: quote.currentVersion }), all.filter(l => l.quoteId === 'Q-0001' && live(l)));
  assert.ok((await db.listQuoteLines({ quoteId: 'Q-0001' })).some(l => l.description === 'orphan'));
  // A project: each quote's live version, and every version of the quote being saved
  const project = await db.listQuoteLines({ project: 'Q-0001' });
  assert.ok(project.length && project.every(l => ['Q-0001', 'Q-0002'].includes(l.quoteId)));
  assert.ok(!project.some(l => l.description === 'orphan'));
  assert.ok((await db.listQuoteLines({ project: 'PRJ-001', quoteId: 'Q-0001' })).some(l => l.description === 'orphan'));
  await testDb.sql`delete from ops.quote_lines where line_id = 'Q-0001-L9'`;

  assert.deepEqual((await db.listStages({ quoteId: 'Q-0001' })).map(st => st.id), (await db.listStages()).filter(st => st.quoteId === 'Q-0001').map(st => st.id));
  assert.deepEqual(await db.listStages({ project: 'PRJ-002' }), []);
});

test('new stages get their ids by position, not by the order the insert returns them', { skip }, async () => {
  const base = { quoteId: 'Q-0001', isFinal: false, sharePct: 10 };
  const added = await db.transaction(async () => {
    const out = await db.saveStages({ updates: [], inserts: [{ ...base, name: 'b', position: 9 }, { ...base, name: 'a', position: 8 }], deletes: [] });
    const stored = await db.listStages({ quoteId: 'Q-0001' });
    for (const st of out) assert.equal(stored.find(x => x.id === st.id).name, st.name);
    await db.saveStages({ updates: [], inserts: [], deletes: out });
    return out;
  });
  assert.equal(added.length, 2);
});

test('unlinking a Xero invoice never linked writes nothing; linking again updates the one row', { skip }, async () => {
  assert.equal(await db.setXeroLink({ xeroId: 'never-linked', projectCode: '', by: 'Ann' }), null);
  assert.equal((await testDb.sql`select count(*)::int as n from ops.xero_links where xero_id = 'never-linked'`)[0].n, 0);
  const linked = await db.setXeroLink({ xeroId: 'x-9', xeroNumber: 'INV-9', projectCode: 'PRJ-001', by: 'Ann' });
  const moved = await db.setXeroLink({ xeroId: 'x-9', xeroNumber: 'INV-9', projectCode: 'PRJ-002', by: 'Bob' });
  assert.deepEqual([linked.projectCode, moved.projectCode, moved.linkedBy, moved.xeroNumber], ['PRJ-001', 'PRJ-002', 'Bob', 'INV-9']);
  assert.equal((await db.setXeroLink({ xeroId: 'x-9', projectCode: '', by: 'Bob' })).projectCode, '');
});

test('price history: one statement adds new lines, updates held ones, and drops the quote\'s others', { skip }, async () => {
  const line = (id, price) => ({ id, description: `line ${id}`, service: 'PLMB', unit: 'lot', unitPrice: price, qty: 1 });
  const sync = lines => db.syncPriceHistory({ quoteId: 'Q-0077', propertyType: 'HDB', clientName: 'Acme', source: 'quote', lines });
  assert.deepEqual(await sync([line('Q-0077-L1', 10), line('Q-0077-L2', 20)]), { updated: 0, added: 2, removed: 0 });
  assert.deepEqual(await sync([line('Q-0077-L1', 11), line('Q-0077-L3', 30)]), { updated: 1, added: 1, removed: 1 });
  const rows = await testDb.sql`select line_id, unit_price::text from ops.price_history where quote_id = 'Q-0077' order by line_id`;
  assert.deepEqual(rows.map(r => [r.line_id, r.unit_price]), [['Q-0077-L1', '11.00'], ['Q-0077-L3', '30.00']]);
});

test('expenses with no project are found as UNLINKED; contact types read in lower case', { skip }, async () => {
  await testDb.sql`update ops.receipted_expenses set project_code = null where expense_id = 'EXP-204'`;
  assert.deepEqual((await db.listReceiptedExpenses('UNLINKED')).map(e => e.id), ['EXP-204', 'EXP-202']);   // EXP-202 has none in the workbook
  assert.ok(!(await db.listReceiptedExpenses('PRJ-001')).some(e => e.id === 'EXP-204'));
  await testDb.sql`update ops.contacts set contact_types = '{Client,SUPPLIER}' where contact_id = 'CON-001'`;
  assert.deepEqual((await db.listContacts()).find(c => c.id === 'CON-001').types, ['client', 'supplier']);
});

test('several settings in one read', { skip }, async () => {
  assert.deepEqual(await db.getSettings(['TARGET_MARGIN_PCT', 'NO_SUCH_KEY']), { TARGET_MARGIN_PCT: '30' });
});

test('deletes are logged for the rollback', { skip }, async () => {
  assert.equal(await db.deleteCost('PC-0003'), true);
  const [row] = await testDb.sql`select old_row->>'amount' as amount from ops.deleted_rows where table_name = 'project_costs' and old_row->>'cost_id' = 'PC-0003'`;
  assert.ok(row);
});

test('a new project and a new cost get the next ids from the database', { skip }, async () => {
  const project = await db.insertProject({ address: '9 Test Lane', startDate: '2026-11-01' });
  assert.equal(project.code, 'PRJ-003');
  assert.equal(await db.newQuoteId(), 'Q-0003');
});

test('a setting reads from ops.settings', { skip }, async () => {
  assert.equal(await db.getSetting('TARGET_MARGIN_PCT'), '30');
  assert.equal(await db.getSetting('NO_SUCH_KEY'), undefined);
});
