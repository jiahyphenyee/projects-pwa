import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeRoute, PAUSED_MESSAGE } from '../lib/maintenance.mjs';
import { tokenStore, TOKEN_KEYS } from '../lib/xeroTokens.mjs';

test('MAINTENANCE=1: a write route answers 503 and runs nothing', async () => {
  let ran = 0;
  const POST = writeRoute(async () => { ran += 1; return Response.json({ ok: true }); });
  process.env.MAINTENANCE = '1';
  try {
    const res = await POST(new Request('http://x/api/quotes/bill', { method: 'POST' }));
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: PAUSED_MESSAGE });
    assert.equal(ran, 0);
  } finally {
    delete process.env.MAINTENANCE;
  }
  assert.equal((await POST(new Request('http://x', { method: 'POST' }))).status, 200);
  assert.equal(ran, 1);
});

test('every write route in app/api is wrapped, and no GET is', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  const routes = walk(new URL('../app/api', import.meta.url).pathname).filter(f => f.endsWith('route.js'));
  for (const file of routes) {
    const src = readFileSync(file, 'utf8');
    // Sign-in is the one POST left open: its only write is a wrong PIN's count (the lockout)
    if (file.endsWith('/auth/route.js')) continue;
    assert.doesNotMatch(src, /export (async )?function (POST|PUT|PATCH|DELETE)\b/, `${file}: a write route not wrapped in writeRoute()`);
    for (const m of src.matchAll(/export const (POST|PUT|PATCH|DELETE) = signedIn\((\w+)/g)) assert.equal(m[2], 'writeRoute', `${file} ${m[1]}`);
    assert.doesNotMatch(src, /export const GET = .*writeRoute/, file);
  }
});

test('MAINTENANCE=1: the Sheet token store refuses a refresh before Xero is asked, so no token is spent', async () => {
  const rows = Object.values(TOKEN_KEYS).map(key => [key, 'old']);
  const written = [];
  const store = tokenStore({ readRows: async () => rows, writeCells: async data => { written.push(...data); } }, "'System config'");
  let asked = 0;
  const exchange = async () => { asked += 1; return { accessToken: 'acc', refreshToken: 'ref', expiry: 1 }; };
  process.env.MAINTENANCE = '1';
  try {
    await assert.rejects(store.refresh(exchange), new RegExp(PAUSED_MESSAGE));
  } finally {
    delete process.env.MAINTENANCE;
  }
  assert.deepEqual([asked, written.length], [0, 0]);
  await store.refresh(exchange);
  assert.deepEqual(written, [
    { range: "'System config'!B1", values: [['acc']] },
    { range: "'System config'!B2", values: [['ref']] },
    { range: "'System config'!B3", values: [['1']] },
  ]);
});
