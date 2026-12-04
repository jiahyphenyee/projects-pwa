import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitCells, parseNumber, guessColumns, toRows, addPasted, mappingProblem, usePair } from '../lib/pasteLines.mjs';

const plain = rows => rows.map(({ kind, description, service, qty, unit, unitPrice, include, problem }) =>
  ({ kind, description, service, qty, unit, unitPrice, include, problem }));

test('Excel text splits into cells, with quoted cells holding line breaks and quotes', () => {
  const text = 'Supply 13A "twin" socket\t2\t85\r\n"Rewire DB\nincl. RCCB"\t1\t1,200.00\r\n\r\n';
  assert.deepEqual(splitCells(text), [
    ['Supply 13A "twin" socket', '2', '85'],
    ['Rewire DB\nincl. RCCB', '1', '1,200.00'],
  ]);
});

test('numbers read with $, S$, commas and accounting brackets', () => {
  assert.equal(parseNumber('$1,200.50'), 1200.5);
  assert.equal(parseNumber('S$ 80'), 80);
  assert.equal(parseNumber('(50.00)'), -50);
  assert.equal(parseNumber('-3'), -3);
  assert.equal(parseNumber('12 nos'), null);
  assert.equal(parseNumber(''), null);
});

test('a header row names the columns and is not added as a line', () => {
  const grid = splitCells('Description\tQty\tUnit\tFinal Price\nPower point\t3\tnos\t85');
  const g = guessColumns(grid);
  assert.deepEqual({ columns: g.columns, hasHeader: g.hasHeader }, { columns: ['description', 'qty', 'unit', 'unitPrice'], hasHeader: true });
  const rows = toRows(grid, g.columns, { hasHeader: g.hasHeader, service: 'ELE' });
  assert.deepEqual(plain(rows), [
    { kind: 'item', description: 'Power point', service: 'ELE', qty: '3', unit: 'nos', unitPrice: '85.00', include: true, problem: '' },
  ]);
});

test('without headers: text is the description, then qty, unit, price and amount by position', () => {
  const grid = splitCells('Power point\t3\tnos\t85\t255\nLight point\t4\tnos\t65\t260');
  assert.deepEqual(guessColumns(grid).columns, ['description', 'qty', 'unit', 'unitPrice', 'amount']);
});

test('a description with no numbers is a section title; total and GST rows start unticked', () => {
  const grid = [['LIVING ROOM'], ['Power point', '2', '85'], ['Total', '', '170'], ['GST 9%', '', '15.30']];
  const rows = toRows(grid, ['description', 'qty', 'unitPrice']);
  assert.deepEqual(rows.map(r => [r.kind, r.description, r.include]), [
    ['title', 'LIVING ROOM', true], ['item', 'Power point', true], ['item', 'Total', false], ['item', 'GST 9%', false],
  ]);
});

test('no qty column means qty 1; unit price from amount only when exact to the cent', () => {
  const rows = toRows([['Lump sum works', '', '1,500'], ['Cable', '3', '100']], ['description', 'qty', 'amount']);
  assert.equal(rows[0].qty, '1');
  assert.equal(rows[0].unitPrice, '1500.00');
  assert.match(rows[1].problem, /not a whole-cent unit price/);
  assert.equal(rows[1].include, false);
});

test('bad numbers, missing descriptions and too many decimals are problems, never guessed', () => {
  const rows = toRows([
    ['Trunking', 'abc', '10'], ['', '1', '50'], ['Wire', '1.255', '3'], ['Socket', '1', '3.333'],
  ], ['description', 'qty', 'unitPrice']);
  assert.deepEqual(rows.map(r => r.problem), [
    'Qty "abc" is not a number', 'No description', 'Qty 1.255 has more than 2 decimals', 'Price 3.333 has more than 2 decimals',
  ]);
  assert.ok(rows.every(r => !r.include));
});

test('negative lines only on a variation order', () => {
  const grid = [['Omit light point', '1', '(65)']];
  assert.match(toRows(grid, ['description', 'qty', 'unitPrice'])[0].problem, /variation orders only/);
  const vo = toRows(grid, ['description', 'qty', 'unitPrice'], { allowNegative: true })[0];
  assert.equal(vo.problem, '');
  assert.equal(vo.unitPrice, '-65.00');
});

test('pasted lines replace the single blank row of a new quote, otherwise go at the end', () => {
  const blank = [{ key: 'b', id: '', kind: 'item', description: '', unitPrice: '' }];
  const existing = [{ key: 'e', id: 'L-1', kind: 'item', description: 'Old', unitPrice: '10.00' }];
  const pasted = toRows([['A', '1', '5'], ['B', 'x', '5'], ['C', '1', '5']], ['description', 'qty', 'unitPrice']);
  pasted[2].include = false;
  const fresh = addPasted(blank, pasted);
  assert.deepEqual(fresh.map(r => r.description), ['A']);
  assert.ok(!('include' in fresh[0]) && !('problem' in fresh[0]));
  assert.deepEqual(addPasted(existing, pasted).map(r => r.description), ['Old', 'A']);
});

// Cases from review: each would otherwise put a wrong price on the quote without a word

test('qty × price must equal the amount, so the wrong price column is caught', () => {
  const grid = splitCells('Power point\t3\tnos\t60\t85');   // Yeasin 60, Final 85: no amount column at all
  const g = guessColumns(grid);
  const [row] = toRows(grid, g.columns);
  assert.match(row.problem, /check which column is the price/);
  assert.equal(row.include, false);
});

test('two columns on one field is refused until one is skipped', () => {
  const grid = splitCells('Description\tQty\tPrice\tFinal price\nPower point\t3\t60\t85');
  const g = guessColumns(grid);
  assert.match(mappingProblem(g.columns), /Two columns are set to Unit price/);
  assert.deepEqual(toRows(grid, g.columns, { hasHeader: true }), []);
  assert.equal(mappingProblem(['description', 'qty', 'ignore', 'unitPrice']), '');
});

test('a "No." serial column is not read as qty', () => {
  const g = guessColumns(splitCells('No.\tDescription\tQty\tUnit Price\n1\tPower point\t3\t85'));
  assert.deepEqual(g.columns, ['ignore', 'description', 'qty', 'unitPrice']);
});

test('section and total rows do not stop the qty column being found', () => {
  const grid = [['LIVING ROOM'], ['Power point', '2', '85', '170'], ['Light point', '3', '65', '195'], ['Total', '', '', '365'], ['GST', '', '', '32.85']];
  assert.deepEqual(guessColumns(grid).columns, ['description', 'qty', 'unitPrice', 'amount']);
});

test('no price, or a blank qty with nothing to prove it is 1, is flagged', () => {
  const rows = toRows([['Socket', '2', ''], ['Trunking', '', '40'], ['Lump sum', '', '', '500']], ['description', 'qty', 'unitPrice', 'amount']);
  assert.deepEqual(rows.map(r => r.problem), ['No price', 'No qty', '']);
  assert.equal(rows[2].unitPrice, '500.00');
});

test('both qty and price negative on a VO is flagged, not turned into a charge', () => {
  const [row] = toRows([['Omit', '(1)', '(65)']], ['description', 'qty', 'unitPrice'], { allowNegative: true });
  assert.match(row.problem, /both negative/);
});

test('commas only as thousands separators', () => {
  assert.equal(parseNumber('1,20'), null);
  assert.equal(parseNumber('1,2,3'), null);
  assert.equal(parseNumber('12,345,678.9'), 12345678.9);
  assert.equal(parseNumber('.5'), 0.5);
  assert.equal(parseNumber('.'), null);
});

test('with fewer than three number columns and no headings, qty and price are left for the person', () => {
  for (const text of ['Hacking\t1200\t1500', 'Power point\t85\t3', 'Lump sum\t1500']) {
    const { columns } = guessColumns(splitCells(text));
    assert.equal(columns[0], 'description');
    assert.ok(columns.slice(1).every(c => c === 'ignore'), text);
    assert.match(mappingProblem(columns), /Pick which prices/);
  }
});

test('headings as written in real sheets; internal price columns are skipped', () => {
  const g = guessColumns(splitCells('S/N\tItem Description\tQty\tUnit\tYeasin Price\tYeasin Total\tFinal Price\tFinal Amount\nA1\tPower point\t3\tnos\t60\t180\t85\t255'));
  assert.equal(g.hasHeader, true);
  assert.deepEqual(g.columns, ['ignore', 'description', 'qty', 'unit', 'ignore', 'ignore', 'unitPrice', 'amount']);
  const [row] = toRows(splitCells('S/N\tItem Description\tQty\tUnit\tYeasin Price\tYeasin Total\tFinal Price\tFinal Amount\nA1\tPower point\t3\tnos\t60\t180\t85\t255'), g.columns, { hasHeader: true });
  assert.equal(row.unitPrice, '85.00');
  assert.equal(row.include, true);
  assert.deepEqual(guessColumns(splitCells('Description\tQty\tCost\tPrice\nX\t1\t5\t9')).columns, ['description', 'qty', 'ignore', 'unitPrice']);
});

// William's electrical sheet (528 Bukit Batok tab, 4 Dec 2026): Yeasin's price, the final
// price and the list rate sit side by side, and Sheets copies the hidden ones too.
const SHEET = [
  ['JOB DESCRIPTION', 'Quantity', "Yeasin's unit cost", "Yeasin's amount", 'Unit Cost', 'Amount', 'Unit Cost', 'Amount'],
  ['AREA OF WORKS : LIVING ROOM'],
  [' To supply material and labour to install Downlight Point ', '7', '$35.00', '$245.00', '$28.00', '$196.00', '$28.00', ' $ 196.00 '],
  [' To supply material and labour to install Ubiq Power Track Point ', '2', '$80.00', '$160.00', 'TBC', '$160.00', 'TBC', ' $ -   '],
  [' To supply material and labour to install 16 Way DB Box ', '1', '$390.00', '$390.00', '$400.00', '$400.00', '$400.00', ' $ 400.00 '],
  [' TOTAL FOR LIVING ROOM: ', '', '', ' $ 1,741.00 ', '', ' $ 1,644.00 ', '', ' $ 844.00 '],
].map(r => r.join('\t')).join('\n');

test('several price columns: none is picked silently; the person chooses, with an example', () => {
  const grid = splitCells(SHEET.split('\n').slice(1).join('\n'));   // copied without the heading row
  const g = guessColumns(grid);
  assert.equal(g.hasHeader, false);
  assert.deepEqual(g.pairs.filter(p => p.price % 2 === 0).map(p => [p.price, p.amount]), [[2, 3], [4, 5], [6, 7]]);
  assert.match(g.pairs[0].example, /Downlight Point: 7 × \$35\.00 = \$245\.00/);
  assert.match(mappingProblem(g.columns), /Pick which prices/);
  assert.deepEqual(usePair(g.columns, g.pairs.find(p => p.price === 4)), ['description', 'qty', 'ignore', 'ignore', 'unitPrice', 'amount', 'ignore', 'ignore']);
});

test('the final price pair: a "TBC" price takes the billed amount beside it, as the sheet does', () => {
  const grid = splitCells(SHEET.split('\n').slice(1).join('\n'));
  const g = guessColumns(grid);
  const rows = toRows(grid, usePair(g.columns, g.pairs.find(p => p.price === 4)));
  assert.deepEqual(rows.map(r => [r.kind, r.qty, r.unitPrice, r.include]), [
    ['title', '', '', true],
    ['item', '7', '28.00', true],
    ['item', '2', '80.00', true],
    ['item', '1', '400.00', true],
    ['item', '1', '1644.00', false],
  ]);
});

test('the list-rate pair: "TBC" with no amount is still flagged, never added at $0', () => {
  const grid = splitCells(SHEET.split('\n').slice(1).join('\n'));
  const g = guessColumns(grid);
  const [, , ubiq] = toRows(grid, usePair(g.columns, g.pairs.find(p => p.price === 6)));
  assert.match(ubiq.problem, /TBC/);
  assert.equal(ubiq.include, false);
});

test('with the heading row: Yeasin\'s columns are skipped, the two "Unit Cost / Amount" pairs are offered', () => {
  const g = guessColumns(splitCells(SHEET));
  assert.equal(g.hasHeader, true);
  assert.deepEqual(g.pairs.map(p => [p.price, p.amount]), [[4, 5], [6, 7]]);
  assert.match(g.pairs[0].label, /“Unit Cost” \/ “Amount” \(columns 5–6\)/);
});

// Review cases: none may put a wrong price on the quote without a word

test('one checking pair is not picked when another price column could be the real one', () => {
  const grid = splitCells('Wall hacking\t2\t50\t100\t80\t150\nTiling floor\t10\t5\t50\t9\t85');
  const g = guessColumns(grid);
  const rows = toRows(grid, g.columns);
  assert.ok(rows.every(r => r.unitPrice !== '50.00' && r.unitPrice !== '5.00' || !r.include));
});

test('a stray pair across two sets (Yeasin amount × final price) is never picked alone', () => {
  const grid = splitCells('Wall\t2\tTBC\t50\t100\t200');
  const g = guessColumns(grid);
  assert.equal(g.pairs.length, 2);   // asked, not picked
  assert.deepEqual(toRows(grid, g.columns), []);
});

test('the TBC fallback is only for placeholders, not any text in the price column', () => {
  const [row] = toRows([['Socket', '2', 'nos', '100']], ['description', 'qty', 'unitPrice', 'amount']);
  assert.match(row.problem, /not a number/);
});

test('headings that name one price and one amount are kept, even with other number columns', () => {
  const g = guessColumns(splitCells('Description\tQty\t\t\tFinal Unit Price\tFinal Amount\nWall\t2\t50\t100\t80\t160'));
  assert.deepEqual(g.columns, ['description', 'qty', 'ignore', 'ignore', 'unitPrice', 'amount']);
});

test('the TBC fallback needs a proven pair: a wrong amount column, or an all-TBC price column, is flagged', () => {
  const cols = ['description', 'qty', 'unitPrice', 'amount'];
  const wrongAmount = toRows([['A', '7', '28', '245'], ['B', '2', 'TBC', '160']], cols);   // amount is Yeasin's
  assert.ok(wrongAmount.every(r => !r.include));
  const allTbc = toRows([['A', '2', 'TBC', '160'], ['B', '1', 'TBC', '30']], cols);
  assert.ok(allTbc.every(r => !r.include));
});
