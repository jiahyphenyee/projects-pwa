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

test('PINs: the hashed 4-digit PIN and a new 6-digit one sign in; a locked or inactive user does not', { skip }, async () => {
  assert.deepEqual(await db.verifyPin('1234'), { name: 'Ann', role: 'admin' });
  const salt = randomBytes(16);
  const hash = `scrypt$${salt.toString('base64')}$${scryptSync('246810', salt, 32).toString('base64')}`;
  await testDb.sql`insert into ops.users (name, role, pin_hash) values ('Dee', 'office', ${hash})`;
  assert.deepEqual(await db.verifyPin('246810'), { name: 'Dee', role: 'office' });
  await testDb.sql`update ops.users set locked_until = now() + interval '5 minutes', failed_attempts = 6 where name = 'Dee'`;
  assert.equal(await db.verifyPin('246810'), null);
  await testDb.sql`update ops.users set locked_until = null, active = false where name = 'Dee'`;
  assert.equal(await db.verifyPin('246810'), null);
  assert.equal(await db.verifyPin('12a4'), null);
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
