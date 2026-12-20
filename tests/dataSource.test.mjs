// The Sheet-or-database switch: the same calls give the same results from both sources.
//
// tests/support/scenario.mjs runs every read and write of the data layer twice, in two child
// processes (DATA_SOURCE is read once per process): once on the fake Sheet holding the made-up
// workbook, once on a throwaway database that hfc-db's copy filled from that same workbook.
// Everything they return must match, apart from what only one source has (sheet row numbers)
// and clock times. Skipped without TEST_DATABASE_URL.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admin, createTestDatabase } from './support/testDatabase.mjs';
import { workbook, botRecords } from './support/workbook.mjs';

const skip = !admin && 'TEST_DATABASE_URL not set';
const root = new URL('../', import.meta.url).pathname;
let testDb, results;

function run(env) {
  const res = spawnSync(process.execPath, ['--import', './tests/support/register.mjs', 'tests/support/scenario.mjs'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) throw new Error(`scenario (${env.DATA_SOURCE}) failed:\n${res.stderr}`);
  return JSON.parse(res.stdout);
}

// Row numbers exist on the sheet only; times, and claim ids (made from the time), are when each run happened.
const CLOCK = /^(createdAt|updatedAt|billedAt|linkedAt|fetchedAt|quotedAt)$/;
const strip = v => (Array.isArray(v) ? v.map(strip)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'rowNumber').map(([k, x]) => [k, CLOCK.test(k) ? !!x : strip(x)]))
  : typeof v === 'string' && /^CLM-\d+$/.test(v) ? 'CLM-…' : v);

before(async () => {
  if (skip) return;
  const file = join(mkdtempSync(join(tmpdir(), 'projects-')), 'book.json');
  writeFileSync(file, JSON.stringify(workbook()));
  testDb = await createTestDatabase(`projects_test_switch_${process.pid}`, { ops: workbook(), bot: botRecords() });
  const common = { FAKE_WORKBOOK: file, GOOGLE_PRIVATE_KEY: 'BEGIN PRIVATE KEY', GOOGLE_CLIENT_EMAIL: 'test', GOOGLE_SHEET_ID: 'fake' };
  results = {
    sheets: strip(run({ ...common, DATA_SOURCE: 'sheets' })),
    database: strip(run({ ...common, DATA_SOURCE: 'database', DATABASE_URL: testDb.url })),
  };
});

after(async () => { await testDb?.drop(); });

for (const phase of ['before', 'writes', 'after']) {
  test(`${phase}: the Sheet and the database answer alike`, { skip }, () => {
    const { sheets, database } = results;
    for (const key of Object.keys(sheets[phase])) assert.deepEqual(database[phase][key], sheets[phase][key], `${phase}.${key}`);
  });
}
