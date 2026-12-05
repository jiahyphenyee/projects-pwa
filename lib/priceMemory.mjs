// Price memory: suggestions while typing, and the price check under a row. Pure, and run in
// the browser on price history loaded once with the screen — no request per keystroke.
//
// The one rule that must never bend: a price is only ever FILLED from a past quote of the
// same property type. Rows with a blank property type (imported from past Xero invoices)
// are shown for reference and never fill a price.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const IMPORTED_LABEL = 'Past invoice';

/** "2026-09-14" → "Sep 2026". */
export function monthLabel(iso) {
  const m = /^(\d{4})-(\d{2})/.exec(String(iso || ''));
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}

const keyOf = description => String(description || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Group history rows by description, ignoring case and spacing. Rows from `excludeQuoteId`
 * are left out, so a quote never suggests (or price-checks against) its own saved lines.
 *
 * Each item: { key, description, service, unit, quotes: [{ propertyType, price, date, client, source }] }
 * with quotes oldest first. Description, service and unit come from the newest row.
 */
export function buildMemory(rows, { excludeQuoteId } = {}) {
  const groups = new Map();
  for (const r of rows) {
    if (excludeQuoteId && r.quoteId === excludeQuoteId) continue;
    const price = Number(r.unitPrice);
    const key = keyOf(r.description);
    if (!key || !Number.isFinite(price) || price <= 0) continue;
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key).rows.push(r);
  }

  const items = [];
  for (const { key, rows: list } of groups.values()) {
    list.sort((a, b) => String(a.quotedAt || '').localeCompare(String(b.quotedAt || '')));
    const newest = list[list.length - 1];
    const newestWith = field => [...list].reverse().find(r => r[field])?.[field] || '';
    items.push({
      key,
      description: String(newest.description).trim(),
      service: newestWith('service'),
      unit: newestWith('unit'),
      quotes: list.map(r => ({
        propertyType: r.propertyType || '',
        price: Number(r.unitPrice),
        date: r.quotedAt || '',
        client: r.client || '',
        source: r.source || '',
      })),
    });
  }
  return { items, byKey: new Map(items.map(i => [i.key, i])) };
}

/** The most recent quote for this property type, or null. Blank type never counts. */
export function lastFor(item, propertyType) {
  if (!propertyType) return null;
  for (let i = item.quotes.length - 1; i >= 0; i--) {
    if (item.quotes[i].propertyType === propertyType) return item.quotes[i];
  }
  return null;
}

/** The most recent quote of each OTHER type, imported rows grouped as "Past invoice". */
export function otherTypesLast(item, propertyType) {
  const seen = new Map();
  for (let i = item.quotes.length - 1; i >= 0; i--) {
    const q = item.quotes[i];
    if (q.propertyType && q.propertyType === propertyType) continue;
    const label = q.propertyType || IMPORTED_LABEL;
    if (!seen.has(label)) seen.set(label, q);
  }
  return [...seen.entries()].map(([label, q]) => ({ label, ...q }));
}

/** Words of 2 or more characters, lower case. */
export function words(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9]+/i).filter(w => w.length >= 2);
}

// Words every trade uses; they say nothing about which trade a line is
const COMMON = new Set(['supply', 'supplies', 'material', 'materials', 'labour', 'labor', 'install', 'installation',
  'and', 'the', 'for', 'with', 'from', 'into', 'all', 'new', 'existing', 'works', 'work', 'remove', 'provide']);

const tradeWordCache = new WeakMap();

/**
 * Which words belong to which trade, learned from the lines saved under a specific trade:
 * a word is a trade's when at least two of its lines use it, three quarters of the lines
 * using it are that trade's, and it is at least twice as common there as the trade's share
 * of all lines. "paint" → Painting, "13a" → Electrical; "ceiling" (lights, fans, false
 * ceilings, painting) belongs to no one. Learned once per memory.
 */
export function tradeWords(memory, isGeneral) {
  if (tradeWordCache.has(memory)) return tradeWordCache.get(memory);
  const byWord = new Map();   // word -> Map(trade -> count)
  const perTrade = new Map();
  let tagged = 0;
  for (const item of memory.items) {
    if (isGeneral(item.service)) continue;
    tagged += 1;
    perTrade.set(item.service, (perTrade.get(item.service) || 0) + 1);
    for (const w of new Set(words(item.key))) {
      if (w.length < 3 || COMMON.has(w)) continue;
      if (!byWord.has(w)) byWord.set(w, new Map());
      const m = byWord.get(w);
      m.set(item.service, (m.get(item.service) || 0) + 1);
    }
  }
  const owner = new Map();   // word -> trade
  for (const [w, m] of byWord) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    for (const [trade, n] of m) {
      const share = n / total;
      if (n >= 2 && share >= 0.75 && share >= 2 * (perTrade.get(trade) / tagged)) owner.set(w, trade);
    }
  }
  tradeWordCache.set(memory, owner);
  return owner;
}

/** The trade an item belongs to: its own when saved under one, else the trade its words point to, else ''. */
function tradeOf(item, owner, isGeneral) {
  if (!isGeneral(item.service)) return item.service;
  const votes = new Map();
  for (const w of words(item.key)) {
    const t = owner.get(w);
    if (t) votes.set(t, (votes.get(t) || 0) + 1);
  }
  const ranked = [...votes].sort((x, y) => y[1] - x[1]);
  return ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? ranked[0][0] : '';
}

/**
 * The trade a description reads as, for filling a General line's service: the trade it
 * was saved under when the exact line was quoted before, else the trade its words point
 * to (tradeWords), else ''. Tested on the saved history: 93% right where it answers.
 */
export function guessService(memory, description, serviceName = c => c) {
  if (!memory) return '';
  const isGeneral = generalTest(serviceName);
  const key = keyOf(description);
  if (!key) return '';
  const past = memory.byKey.get(key);
  if (past && !isGeneral(past.service)) return past.service;
  return tradeOf({ service: '', key }, tradeWords(memory, isGeneral), isGeneral);
}

/** A General (or blank) service. GENL is the sheet's code for General. */
export const generalTest = serviceName => code => !code || code === 'GENL'
  || /^general$/i.test(String(serviceName(code) || '').trim());

/**
 * Matching: an item matches when its description contains every typed word. Only for text
 * of 3 or more characters. At most `limit` results, ordered so the useful ones come first.
 *
 * When the row has a trade (`service`, with `serviceName` to read its name), suggestions
 * follow it. Many lines were saved as General, so each General line is read by its words
 * (tradeWords): an electrical-sounding General line counts as Electrical. Then:
 *   - lines of the row's trade (saved or read) come first;
 *   - lines that belong to no trade fill the remaining places;
 *   - lines of another trade are left out: a Painting line is never offered power points.
 * A General row, or one with no trade, sees everything as before.
 * Within each group: items with a quote for this property type, then the most recent.
 */
export function suggest(memory, text, propertyType, limit = 4, { service = '', serviceName = c => c } = {}) {
  if (String(text || '').trim().length < 3) return [];
  const ws = words(text);
  if (!ws.length) return [];
  const isGeneral = generalTest(serviceName);
  const trade = isGeneral(service) ? '' : service;
  const owner = trade ? tradeWords(memory, isGeneral) : null;

  const fitOf = item => {
    if (!trade) return 0;
    const t = tradeOf(item, owner, isGeneral);
    return t === trade ? 1 : t ? -1 : 0;
  };
  const hits = memory.items
    .filter(item => ws.every(w => item.key.includes(w)))
    .map(item => ({ item, fit: fitOf(item) }))
    .filter(h => h.fit >= 0);
  const rank = ({ item, fit }) => {
    const last = lastFor(item, propertyType);
    const newest = item.quotes[item.quotes.length - 1]?.date || '';
    return [fit, last ? 1 : 0, last?.date || newest];
  };
  hits.sort((a, b) => {
    const [af, ah, ad] = rank(a);
    const [bf, bh, bd] = rank(b);
    return bf - af || bh - ah || String(bd).localeCompare(String(ad));
  });
  return hits.slice(0, limit).map(h => h.item);
}

/**
 * Past quotes for display, newest first, with repeats folded: the same type, price, month
 * and client shown once with how many times ("HDB $50.00 (Dec 2026, Koel) ×6").
 */
export function quoteHistory(item) {
  const seen = new Map();
  for (const q of [...item.quotes].reverse()) {
    const k = [q.propertyType, q.price, monthLabel(q.date), q.client].join('|');
    if (seen.has(k)) seen.get(k).times += 1;
    else seen.set(k, { ...q, times: 1 });
  }
  return [...seen.values()];
}

/**
 * What picking a suggestion changes on a row. The price is filled only from a past quote
 * of this property type, and only when the row has no price yet: a price already typed is
 * never replaced.
 */
export function applyPick(row, item, propertyType, { serviceName = c => c } = {}) {
  const last = lastFor(item, propertyType);
  const change = { description: item.description, suggestDone: item.description };
  // A row whose trade was picked by hand keeps it; a General row, or one only guessed from wording, takes the item's
  if (item.service && (row.serviceGuessed || generalTest(serviceName)(row.service))) {
    change.service = item.service;
    change.serviceGuessed = false;
  }
  if (item.unit) change.unit = item.unit;
  if (last && String(row.unitPrice ?? '').trim() === '') change.unitPrice = last.price.toFixed(2);
  const showUnit = item.unit === 'sqft' || item.unit === 'ft run';
  return { change, showUnit };
}

/**
 * The price check line under a row whose description exactly matches a past item.
 * Returns null when there is no exact match.
 *   { kind: 'last', last }                  price blank, a quote exists for this type
 *   { kind: 'higher' | 'lower', diff, last } price entered and differs
 *   { kind: 'same', last }                  price entered and equal
 *   { kind: 'none', others }                no quote for this type; other types for reference
 */
export function priceCheck(memory, description, unitPrice, propertyType) {
  const item = memory.byKey.get(keyOf(description));
  if (!item) return null;
  const last = lastFor(item, propertyType);
  if (!last) return { kind: 'none', item, others: otherTypesLast(item, propertyType) };

  const typed = String(unitPrice ?? '').trim();
  if (typed === '') return { kind: 'last', item, last };
  const cents = Math.round(Number(typed) * 100) - Math.round(last.price * 100);
  if (cents === 0) return { kind: 'same', item, last };
  return { kind: cents > 0 ? 'higher' : 'lower', item, last, diff: Math.abs(cents) / 100 };
}
