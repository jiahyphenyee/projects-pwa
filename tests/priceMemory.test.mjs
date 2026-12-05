import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMemory, suggest, quoteHistory, tradeWords, guessService, lastFor, applyPick, priceCheck, words, monthLabel, IMPORTED_LABEL,
} from '../lib/priceMemory.mjs';

const row = (description, propertyType, unitPrice, quotedAt, extra = {}) => ({
  description, propertyType, unitPrice, quotedAt, client: 'Client ' + quotedAt, service: 'ELEC', unit: 'pcs', source: propertyType ? 'quote' : 'xero_import', ...extra,
});

const history = [
  row('Supply & install 13A double socket outlet', 'HDB', 85, '2026-03-02'),
  row('Supply & install 13A double socket outlet', 'Condo', 95, '2026-07-10'),
  row('supply & install 13a DOUBLE socket outlet ', 'HDB', 88, '2026-09-01'),   // same item, other casing
  row('Supply & install 13A single socket outlet', 'Condo', 70, '2026-08-20'),
  row('Supply & install 13A single socket outlet', '', 60, '2026-11-12'),        // imported, future date
  row('Gypsum board partition wall', 'HDB', 6.5, '2026-02-01', { service: 'CEIL', unit: 'sqft' }),
  row('Old socket repair', '', 40, '2025-01-01'),
  row('Own line on this quote', 'HDB', 10, '2026-10-01', { quoteId: 'Q-0009' }),
  row('Zero priced', 'HDB', 0, '2026-10-01'),
];
const memory = buildMemory(history, { excludeQuoteId: 'Q-0009' });

test('groups by description ignoring case and spacing; skips own quote and unpriced rows', () => {
  const keys = memory.items.map(i => i.key);
  assert.equal(keys.filter(k => k.includes('double socket')).length, 1);
  assert.ok(!keys.some(k => k.includes('own line')));
  assert.ok(!keys.some(k => k.includes('zero priced')));
  assert.equal(memory.byKey.get('supply & install 13a double socket outlet').quotes.length, 3);
});

test('"13a socket" on an HDB quote suggests the socket items, HDB-priced first', () => {
  const hits = suggest(memory, '13a socket', 'HDB');
  assert.deepEqual(hits.map(h => h.key), [
    'supply & install 13a double socket outlet',   // has an HDB quote
    'supply & install 13a single socket outlet',
  ]);
  assert.equal(lastFor(hits[0], 'HDB').price, 88);
  assert.equal(lastFor(hits[1], 'HDB'), null);
});

test('matching needs every word of 2+ characters, at least 3 characters typed, at most 4 results', () => {
  assert.deepEqual(words('13A x socket'), ['13a', 'socket']);
  assert.equal(suggest(memory, 'so', 'HDB').length, 0);
  assert.equal(suggest(memory, 'socket repair', 'HDB').length, 1);
  assert.equal(suggest(memory, 'socket gypsum', 'HDB').length, 0);
  const many = buildMemory(Array.from({ length: 9 }, (_, i) => row(`tile type ${i}`, 'HDB', 5, '2026-01-01')));
  assert.equal(suggest(many, 'tile', 'HDB').length, 4);
});

test('imported rows never count as a price for any type', () => {
  const single = memory.byKey.get('supply & install 13a single socket outlet');
  assert.equal(lastFor(single, ''), null);
  assert.equal(lastFor(single, 'HDB'), null);
  assert.equal(lastFor(memory.byKey.get('old socket repair'), 'HDB'), null);
});

test('picking fills the last price for this type only, and only into a blank price', () => {
  const dbl = memory.byKey.get('supply & install 13a double socket outlet');
  assert.equal(applyPick({ unitPrice: '' }, dbl, 'HDB').change.unitPrice, '88.00');
  assert.equal(applyPick({ unitPrice: '' }, dbl, 'Commercial').change.unitPrice, undefined);
  assert.equal(applyPick({ unitPrice: '90.00' }, dbl, 'HDB').change.unitPrice, undefined);
  const single = memory.byKey.get('supply & install 13a single socket outlet');
  assert.equal(applyPick({ unitPrice: '' }, single, 'HDB').change.unitPrice, undefined);
});

test('picking an item priced per sqft or ft run turns on Show unit', () => {
  assert.equal(applyPick({ unitPrice: '' }, memory.byKey.get('gypsum board partition wall'), 'HDB').showUnit, true);
  assert.equal(applyPick({ unitPrice: '' }, memory.byKey.get('old socket repair'), 'HDB').showUnit, false);
});

test('price check: blank, higher, lower, same, and no quote for this type', () => {
  const d = 'Supply & install 13A double socket outlet';
  assert.equal(priceCheck(memory, d, '', 'HDB').kind, 'last');
  assert.deepEqual([priceCheck(memory, d, '91.50', 'HDB').kind, priceCheck(memory, d, '91.50', 'HDB').diff], ['higher', 3.5]);
  assert.deepEqual([priceCheck(memory, d, '80', 'HDB').kind, priceCheck(memory, d, '80', 'HDB').diff], ['lower', 8]);
  assert.equal(priceCheck(memory, d, '88.00', 'HDB').kind, 'same');
  const none = priceCheck(memory, 'supply & install 13a single socket outlet', '', 'HDB');
  assert.equal(none.kind, 'none');
  assert.deepEqual(none.others.map(o => [o.label, o.price]), [[IMPORTED_LABEL, 60], ['Condo', 70]]);
  assert.equal(priceCheck(memory, 'something never quoted', '', 'HDB'), null);
});

test('month labels', () => {
  assert.equal(monthLabel('2026-09-14'), 'Sep 2026');
  assert.equal(monthLabel(''), '');
});

// William, 5 Dec 2026: "if painting is selected then the suggestions should be more related to painting"
const NAMES = { GENL: 'General', ELEC: 'Electrical', PAINT: 'Painting', TILE: 'Tiling' };
const serviceName = c => NAMES[c] || c;
const trades = buildMemory([
  row('To supply material and labour to paint all internal walls', 'HDB', 1500, '2026-03-01', { service: 'PAINT' }),
  row('To supply material and labour to touch up paint at kitchen', 'HDB', 200, '2026-04-01', { service: 'PAINT' }),
  row('To supply material and labour to install 13A power point (single)', 'HDB', 50, '2026-10-01', { service: 'ELEC' }),
  row('To supply material and labour to install 13A power point (double)', 'HDB', 60, '2026-10-01', { service: 'ELEC' }),
  row('To supply material and labour to install ceiling fan', 'HDB', 55, '2026-10-01', { service: 'ELEC' }),
  row('To supply material and labour to lay floor tiles', 'HDB', 8, '2026-11-01', { service: 'TILE' }),
  // Saved as General: read by their words
  row('To supply material and labour to install 2x13A Power Point', 'HDB', 60, '2026-12-01', { service: 'GENL' }),
  row('To supply material and labour to paint main door', 'HDB', 180, '2026-09-01', { service: 'GENL' }),
  row('To supply material and labour for site protection', 'HDB', 120, '2026-08-01', { service: 'GENL' }),
]);
const opts = service => ({ service, serviceName });

test('trade words are learned from saved lines; shared words like "ceiling" belong to no one', () => {
  const owner = tradeWords(trades, c => !c || c === 'GENL');
  assert.equal(owner.get('paint'), 'PAINT');
  assert.equal(owner.get('power'), 'ELEC');
  assert.equal(owner.get('supply'), undefined);
});

test('on a Painting line: painting lines first, then neutral ones; electrical lines never', () => {
  const hits = suggest(trades, 'supply material and labour', 'HDB', 10, opts('PAINT')).map(h => h.description);
  assert.deepEqual(hits.slice(0, 3).map(d => /paint/.test(d)), [true, true, true]);
  assert.ok(hits.includes('To supply material and labour for site protection'));
  assert.ok(!hits.some(d => /13A|ceiling fan|tiles/i.test(d)));
});

test('on an Electrical line, electrical lines saved as General still show', () => {
  const hits = suggest(trades, 'power point', 'HDB', 10, opts('ELEC')).map(h => h.description);
  assert.ok(hits.includes('To supply material and labour to install 2x13A Power Point'));
});

test('a General line, or no trade, sees every trade as before', () => {
  assert.equal(suggest(trades, 'supply material and labour', 'HDB', 20, opts('GENL')).length, 9);
  assert.equal(suggest(trades, 'supply material and labour', 'HDB', 20).length, 9);
});

test('picking a suggestion keeps the row\'s trade; a General row takes the item\'s', () => {
  const item = trades.items.find(i => /main door/.test(i.key));
  assert.equal(applyPick({ service: 'PAINT', unitPrice: '' }, item, 'HDB', { serviceName }).change.service, undefined);
  const elec = trades.items.find(i => /single/.test(i.key));
  assert.equal(applyPick({ service: 'GENL', unitPrice: '' }, elec, 'HDB', { serviceName }).change.service, 'ELEC');
});

test('history repeats are folded: same type, price, month and client shown once with a count', () => {
  const item = buildMemory([1, 2, 3].map(() => row('Fan point', 'HDB', 50, '2026-12-02', { client: 'Koel' }))
    .concat(row('Fan point', 'HDB', 45, '2026-10-02', { client: 'Koel' }))).items[0];
  assert.deepEqual(quoteHistory(item).map(q => [q.price, q.times]), [[50, 3], [45, 1]]);
});

test('a General line takes the trade its wording reads as; an exact past line keeps its saved trade', () => {
  assert.equal(guessService(trades, 'To supply material and labour to install 13A power point at kitchen', serviceName), 'ELEC');
  assert.equal(guessService(trades, 'Touch up paint for bedroom', serviceName), 'PAINT');
  assert.equal(guessService(trades, 'To supply material and labour to lay floor tiles', serviceName), 'TILE');   // exact past line
  assert.equal(guessService(trades, 'Site protection and cleaning', serviceName), '');   // reads as no trade: left as is
  assert.equal(guessService(null, 'paint', serviceName), '');
});

test('picking a suggestion replaces a service only guessed from wording, never one picked by hand', () => {
  const item = trades.items.find(i => /single/.test(i.key));   // ELEC
  const guessed = applyPick({ service: 'PAINT', serviceGuessed: true, unitPrice: '' }, item, 'HDB', { serviceName }).change;
  assert.equal(guessed.service, 'ELEC');
  assert.equal(guessed.serviceGuessed, false);
  assert.equal(applyPick({ service: 'PAINT', unitPrice: '' }, item, 'HDB', { serviceName }).change.service, undefined);
});
