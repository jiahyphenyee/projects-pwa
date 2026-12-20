// googleapis for tests: an in-memory workbook behind the few Sheets API calls the app makes
// (values get/append/update/batchUpdate, spreadsheets get/batchUpdate for row deletes). The
// workbook is { tab: rows[][] } in the API's raw form, read from the JSON file FAKE_WORKBOOK.
//
// It behaves like the real API where the app depends on it: an append lands after the last
// row with a value in column A; USER_ENTERED turns 'TRUE'/'FALSE' into booleans, numbers into
// numbers and YYYY-MM-DD into a date serial, and a leading ' keeps text as typed; a formatted
// read gives text (dates in a column headed …date as YYYY-MM-DD).

import { readFileSync } from 'node:fs';

const book = JSON.parse(readFileSync(process.env.FAKE_WORKBOOK, 'utf8'));
const titles = Object.keys(book);

const colIndex = letters => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const colLetter = i => (i >= 26 ? colLetter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** "'Tab'!A3:O3" → { tab, c1, r1, c2, r2 } (0-based; open ends as Infinity). */
function parse(range) {
  const m = /^'((?:[^']|'')+)'!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/.exec(range);
  if (!m) throw Object.assign(new Error(`Unable to parse range: ${range}`), { code: 400 });
  const tab = m[1].replace(/''/g, "'");
  if (!book[tab]) throw Object.assign(new Error(`Unable to parse range: ${range}`), { code: 400 });
  const c1 = colIndex(m[2]);
  return {
    tab, c1, r1: m[3] ? Number(m[3]) - 1 : 0,
    c2: m[4] ? colIndex(m[4]) : c1, r2: m[5] ? Number(m[5]) - 1 : m[4] || !m[3] ? Infinity : Number(m[3]) - 1,
  };
}

const SERIAL_EPOCH = Date.UTC(1899, 11, 30);
function entered(v) {
  if (typeof v !== 'string') return v ?? '';
  if (v.startsWith("'")) return v.slice(1);
  if (/^(TRUE|FALSE)$/i.test(v)) return v.toUpperCase() === 'TRUE';
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return (Date.parse(`${v}T00:00:00Z`) - SERIAL_EPOCH) / 86400000;
  return v;
}

function formatted(v, header) {
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number' && /date/i.test(header || '')) return new Date(SERIAL_EPOCH + v * 86400000).toISOString().slice(0, 10);
  return v === null || v === undefined ? '' : String(v);
}

function read({ range, valueRenderOption }) {
  const { tab, c1, r1, c2, r2 } = parse(range);
  const rows = book[tab];
  const raw = valueRenderOption === 'UNFORMATTED_VALUE';
  const out = rows.slice(r1, r2 === Infinity ? undefined : r2 + 1).map(row => {
    const cells = row.slice(c1, c2 === Infinity ? undefined : c2 + 1).map((v, j) => (raw ? v ?? '' : formatted(v, rows[0][c1 + j])));
    while (cells.length && cells.at(-1) === '') cells.pop();   // the API leaves off trailing blanks
    return cells;
  });
  while (out.length && !out.at(-1).length) out.pop();
  return { data: { values: out } };
}

function write(range, values, input) {
  const { tab, c1, r1 } = parse(range);
  const rows = book[tab];
  values.forEach((vals, i) => {
    const row = (rows[r1 + i] ??= []);
    vals.forEach((v, j) => { row[c1 + j] = input === 'RAW' ? v : entered(v); });
  });
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  if (tab === 'Projects') fillClientIds();
  return `'${tab}'!${colLetter(c1)}${r1 + 1}:${colLetter(c1 + values[0].length - 1)}${r1 + values.length}`;
}

// Projects column C is the workbook's formula: the contact_id whose company_name is in D.
function fillClientIds() {
  const ids = new Map(book.Contacts.filter(r => /^CON-/.test(r[0])).map(r => [r[1], r[0]]));
  for (const row of book.Projects.slice(1)) if (/^(PRJ|GEN)-/.test(row[0] ?? '')) row[2] = ids.get(row[3]) ?? '';
}

const sheetsApi = {
  spreadsheets: {
    values: {
      get: async req => read(req),
      update: async ({ range, valueInputOption, requestBody }) => ({ data: { updatedRange: write(range, requestBody.values, valueInputOption) } }),
      batchUpdate: async ({ requestBody }) => {
        for (const { range, values } of requestBody.data) write(range, values, requestBody.valueInputOption);
        return { data: {} };
      },
      append: async ({ range, valueInputOption, requestBody }) => {
        const { tab } = parse(range);
        const last = book[tab].findLastIndex(r => r?.[0] !== undefined && r?.[0] !== '' && r?.[0] !== null);
        const at = `'${tab.replace(/'/g, "''")}'!A${last + 2}`;
        return { data: { updates: { updatedRange: write(at, requestBody.values, valueInputOption) } } };
      },
    },
    get: async () => ({
      data: { sheets: titles.map((title, sheetId) => ({ properties: { sheetId, title, gridProperties: { columnCount: book[title][0].length } } })) },
    }),
    batchUpdate: async ({ requestBody }) => {
      for (const { deleteDimension: { range } } of requestBody.requests) book[titles[range.sheetId]].splice(range.startIndex, range.endIndex - range.startIndex);
      return { data: {} };
    },
  },
};

export const google = {
  auth: { GoogleAuth: class { async getClient() { return {}; } } },
  sheets: () => sheetsApi,
};

/** The workbook as it is now, for a test to look at. */
export const workbook = book;
