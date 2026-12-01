// Quote lines pasted from Excel. Excel (and Google Sheets) copy a block of cells as text:
// one row per line, cells separated by tabs, a cell holding a line break wrapped in quotes.
// This turns that text into editor rows, through a column map the person confirms in a
// preview first. Pure, tested; the screen is app/components/quote/PasteLines.js.

import { newKey, formatPrice } from './quoteEditor.mjs';
import { lineAmount, round2 } from './quoteMaths.mjs';

const TWO_DP = n => round2(n) === n;

export const FIELDS = ['description', 'qty', 'unit', 'unitPrice', 'amount', 'ignore'];
export const FIELD_LABELS = {
  description: 'Description', qty: 'Qty', unit: 'Unit', unitPrice: 'Unit price', amount: 'Amount', ignore: 'Skip',
};

/** Tab-separated text → array of rows of cells. Quoted cells may hold tabs, line breaks and "". */
export function splitCells(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = String(text ?? '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows
    .map(r => r.map(c => c.trim()))
    .filter(r => r.some(c => c !== ''));
}

/** "$1,200.50", "S$ 80", "(50.00)", "12" → number; anything else → null. */
export function parseNumber(cell) {
  let t = String(cell ?? '').trim();
  if (!t) return null;
  let negative = false;
  if (/^\(.*\)$/.test(t)) { negative = true; t = t.slice(1, -1); }
  t = t.replace(/^-/, () => { negative = true; return ''; }).replace(/^(S\$|\$|SGD)\s*/i, '').trim();
  // Commas only as thousands separators: "1,20" is a typo, not 120
  if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d+)?$/.test(t) || !/\d/.test(t)) return null;
  const n = Number(t.replace(/,/g, ''));
  return negative ? -n : n;
}

// Headings as people write them. Order matters: amount before price ("Final Amount"),
// and a price column only counts when it is plainly the client's price — "Yeasin price",
// "Cost" or "List price" are someone else's numbers and are skipped.
const HEADER_WORDS = [
  ['description', /desc|item|scope|particular|^works?$|details?/],
  ['qty',         /^(qty|quantity|qty\.|pcs)$|^qty\b|quantity/],
  ['unit',        /^(unit|units|uom)$/],
  ['amount',      /amount|total/],
  ['unitPrice',   /final|^(unit\s*price|price|rate|unit\s*rate|u\/price|selling\s*price)$/],
];

function headerField(cell) {
  const t = String(cell).toLowerCase().replace(/[()$]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || parseNumber(t) !== null) return null;
  if (/cost|yeasin|list|guide|supplier|budget/.test(t)) return null;   // internal figures, never the client's
  return HEADER_WORDS.find(([, re]) => re.test(t))?.[0] || null;
}

/**
 * A first guess at what each column is. A header row naming the columns wins (and is
 * then not a line). Otherwise: the column with the most text is the description; of the
 * number columns (three or more), the first is qty, the last the amount and the one
 * before it the unit price; with fewer, the person picks them. A short-text column is the unit.
 * The person sees and can change every choice before anything is added.
 */
export function guessColumns(grid) {
  const width = Math.max(0, ...grid.map(r => r.length));
  const header = grid[0] || [];
  const named = header.map(headerField);
  if (named.filter(Boolean).length >= 2 && named.includes('description')) {
    return { columns: Array.from({ length: width }, (_, i) => named[i] || 'ignore'), hasHeader: true };
  }

  const body = grid;
  // Share of the column's filled cells: section, total and GST rows leave qty blank
  const share = test => Array.from({ length: width }, (_, i) => {
    const cells = body.map(r => r[i] ?? '').filter(c => c !== '');
    return cells.length ? cells.filter(test).length / cells.length : 0;
  });
  const numeric = share(c => parseNumber(c) !== null);
  const textLen = Array.from({ length: width }, (_, i) =>
    body.reduce((sum, r) => sum + (parseNumber(r[i]) === null ? String(r[i] ?? '').length : 0), 0));

  const columns = Array(width).fill('ignore');
  const desc = textLen.indexOf(Math.max(...textLen));
  if (desc >= 0 && textLen[desc] > 0) columns[desc] = 'description';

  // Only with three number columns is the guess checkable (qty × price = amount). With one
  // or two, qty and price cannot be told apart safely, so the person picks them.
  const nums = numeric.map((s, i) => (s >= 0.5 && i !== desc ? i : -1)).filter(i => i >= 0);
  if (nums.length >= 3) {
    columns[nums[0]] = 'qty';
    columns[nums[nums.length - 2]] = 'unitPrice';
    columns[nums[nums.length - 1]] = 'amount';
  }
  // A short word column next to qty (m, sqft, nos, lot) is the unit
  const unitCol = textLen.findIndex((len, i) => columns[i] === 'ignore' && len > 0
    && body.every(r => String(r[i] ?? '').length <= 8 && parseNumber(r[i]) === null));
  if (unitCol >= 0) columns[unitCol] = 'unit';
  return { columns, hasHeader: false };
}

// Rows Excel sheets carry that are not lines of work
const NOT_A_LINE = /^(sub\s*-?\s*total|total|grand\s*total|gst|less\s*discount|discount|nett?\s*total)\b/i;

/** Why the column map cannot be used yet, or ''. */
export function mappingProblem(columns) {
  if (!columns.includes('description')) return 'Pick which column is the Description';
  if (!columns.includes('unitPrice') && !columns.includes('amount')) return 'Pick which column is the Unit price or Amount';
  const twice = FIELDS.find(f => f !== 'ignore' && columns.filter(c => c === f).length > 1);
  return twice ? `Two columns are set to ${FIELD_LABELS[twice]}: pick one, set the other to Skip` : '';
}

/**
 * The pasted rows as editor rows, each with `include` (the preview's tick) and `problem`
 * (why it cannot be added as it stands). A row with a description and no numbers is a
 * section title. Qty and price keep the editor's 2 decimals. When the paste has both a
 * price and an amount, qty × price must equal the amount, which catches a wrong column
 * (e.g. Yeasin's price read as the final one). With no price column, the price is
 * amount ÷ qty only when that is exact to the cent.
 */
export function toRows(grid, columns, { hasHeader = false, service = '', allowNegative = false } = {}) {
  if (mappingProblem(columns)) return [];
  const at = field => row => {
    const i = columns.indexOf(field);
    return i === -1 ? '' : String(row[i] ?? '').trim();
  };
  const get = Object.fromEntries(FIELDS.map(f => [f, at(f)]));

  return grid.slice(hasHeader ? 1 : 0).map(cells => {
    const description = get.description(cells);
    const qtyCell = get.qty(cells);
    const priceCell = get.unitPrice(cells);
    const amountCell = get.amount(cells);
    const base = { key: newKey(), id: '', description, service: '', qty: '', unit: '', unitPrice: '', suggestDone: description };

    if (!qtyCell && !priceCell && !amountCell) {
      return { ...base, kind: 'title', include: !!description && !NOT_A_LINE.test(description), problem: description ? '' : 'Empty row' };
    }

    const amount = amountCell ? parseNumber(amountCell) : null;
    // A blank qty is 1 only where nothing says otherwise: no qty column, or an amount that proves it
    const qty = qtyCell ? parseNumber(qtyCell) : 1;
    let price = priceCell ? parseNumber(priceCell) : null;
    let problem = '';
    if (qty === null) problem = `Qty "${qtyCell}" is not a number`;
    else if (!TWO_DP(qty)) problem = `Qty ${qtyCell} has more than 2 decimals`;
    else if (priceCell && price === null) problem = `Price "${priceCell}" is not a number`;
    else if (price !== null && !TWO_DP(price)) problem = `Price ${priceCell} has more than 2 decimals`;
    else if (amountCell && amount === null) problem = `Amount "${amountCell}" is not a number`;
    else if (price === null && amount === null) problem = 'No price';
    else if (price === null) {
      const p = qty ? round2(amount / qty) : null;
      if (p === null || lineAmount(qty, p) !== round2(amount)) problem = `${amountCell} ÷ ${qtyCell || 1} is not a whole-cent unit price`;
      else price = p;
    } else if (amount !== null && lineAmount(qty, price) !== round2(amount)) {
      // The cross-check that catches a wrong column: qty × price must be the sheet's own amount
      problem = `${qtyCell || 1} × ${priceCell} is not ${amountCell}: check which column is the price`;
    }
    if (!problem && !qtyCell && columns.includes('qty') && amount === null) problem = 'No qty';
    if (!problem && !description) problem = 'No description';
    if (!problem && (qty < 0 || price < 0)) {
      if (!allowNegative) problem = 'Negative amounts are for variation orders only';
      else if (qty < 0 && price < 0) problem = 'Qty and price are both negative: make only one negative';
    }

    return {
      ...base,
      kind: 'item',
      service,
      qty: qty === null ? '' : String(qty),
      unit: get.unit(cells),
      unitPrice: price === null ? '' : formatPrice(price),
      include: !problem && !NOT_A_LINE.test(description),
      problem,
    };
  });
}

/**
 * Add the ticked rows to the quote: at the end, or in place of the table when it holds only
 * the one blank row a new quote starts with. Returns the new rows.
 */
export function addPasted(rows, pasted) {
  const add = pasted.filter(r => r.include && !r.problem).map(({ include, problem, ...r }) => r);
  const onlyBlank = rows.length === 1 && !rows[0].description.trim() && String(rows[0].unitPrice).trim() === '';
  return onlyBlank ? add : [...rows, ...add];
}
