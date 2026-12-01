import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReadCache } from '../lib/readCache.mjs';

function setup() {
  let t = 0;
  const cache = createReadCache({ ttlMs: 1000, now: () => t });
  let calls = 0;
  const load = value => () => { calls += 1; return Promise.resolve(value); };
  return { cache, load, calls: () => calls, tick: ms => { t += ms; } };
}

test('outside shared(), every read is real', async () => {
  const { cache, load, calls } = setup();
  await cache.read('k', load(1));
  await cache.read('k', load(1));
  assert.equal(calls(), 2);
});

test('inside shared(), identical reads within the TTL make one call', async () => {
  const { cache, load, calls } = setup();
  const [a, b] = await cache.shared(() => Promise.all([cache.read('k', load(1)), cache.read('k', load(2))]));
  assert.deepEqual([a, b], [1, 1]);
  assert.equal(calls(), 1);
});

test('shared reads carry across requests until the TTL runs out', async () => {
  const { cache, load, calls, tick } = setup();
  await cache.shared(() => cache.read('k', load(1)));
  tick(999);
  assert.equal(await cache.shared(() => cache.read('k', load(2))), 1);
  tick(1);
  assert.equal(await cache.shared(() => cache.read('k', load(3))), 3);
  assert.equal(calls(), 2);
});

test('different keys are different reads', async () => {
  const { cache, load, calls } = setup();
  await cache.shared(() => Promise.all([cache.read('a', load(1)), cache.read('b', load(2))]));
  assert.equal(calls(), 2);
});

test('a write clears everything, including a read still in flight', async () => {
  const { cache, load, calls } = setup();
  let release;
  const slow = () => new Promise(r => { release = r; });
  const first = cache.shared(() => cache.read('k', slow));
  cache.clear();
  release('old');
  assert.equal(await first, 'old');
  assert.equal(await cache.shared(() => cache.read('k', load('new'))), 'new');
  assert.equal(calls(), 1);
});

test('a failed read is not reused', async () => {
  const { cache, load } = setup();
  await assert.rejects(cache.shared(() => cache.read('k', () => Promise.reject(new Error('quota')))));
  assert.equal(await cache.shared(() => cache.read('k', load(1))), 1);
});

test('shared() reaches reads after an await inside it', async () => {
  const { cache, load, calls } = setup();
  await cache.shared(async () => {
    await new Promise(r => setTimeout(r, 1));
    await cache.read('k', load(1));
    await cache.read('k', load(1));
  });
  assert.equal(calls(), 1);
});
