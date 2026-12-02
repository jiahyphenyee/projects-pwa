import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SETTING_FIELDS, EDITABLE_KEYS, EDITABLE_KEY_PATTERN, parseSettingValue, validateSettings,
  settingRows, checkRequest, planSave, saveSettings, exampleFigures, CONFLICT_MESSAGE,
} from '../lib/settingsForm.mjs';
import { DASHBOARD_SETTINGS } from '../lib/projectFigures.mjs';

const good = {
  TARGET_MARGIN_PCT: '35', WATCH_LEVEL_PCT: '80', OVER_LEVEL_PCT: '100', CHASE_AFTER_DAYS: '30', OVERDUE_AFTER_DAYS: '60',
};

// ── The five keys ────────────────────────────────────────────────────────────────────

test('the editable keys are exactly DASHBOARD_SETTINGS, nothing more', () => {
  assert.deepEqual([...EDITABLE_KEYS].sort(), Object.values(DASHBOARD_SETTINGS).map(s => s.key).sort());
  assert.equal(SETTING_FIELDS.length, 5);
  for (const k of EDITABLE_KEYS) assert.ok(EDITABLE_KEY_PATTERN.test(k));
  for (const k of ['XERO_PROJECTS_ACCESS_TOKEN', 'PWA_USER_1', 'TAB_PROJECTS', 'TARGET_MARGIN_PCT_OLD', 'X_TARGET_MARGIN_PCT', ''])
    assert.equal(EDITABLE_KEY_PATTERN.test(k), false, k);
});

// ── Validation ───────────────────────────────────────────────────────────────────────

test('values: numbers up to 2 decimals for %, whole numbers for days', () => {
  assert.equal(parseSettingValue(' 35 '), 35);
  assert.equal(parseSettingValue('35.25'), 35.25);
  for (const bad of ['', '35%', '-1', '1e2', '35.123', 'abc', null]) assert.equal(parseSettingValue(bad), null, String(bad));
  assert.equal(parseSettingValue('30', { whole: true }), 30);
  assert.equal(parseSettingValue('30.5', { whole: true }), null);
});

test('the current defaults are valid', () => {
  const out = validateSettings(good);
  assert.equal(out.ok, true);
  assert.deepEqual(out.values, { TARGET_MARGIN_PCT: 35, WATCH_LEVEL_PCT: 80, OVER_LEVEL_PCT: 100, CHASE_AFTER_DAYS: 30, OVERDUE_AFTER_DAYS: 60 });
});

test('margin 0–90', () => {
  assert.equal(validateSettings({ ...good, TARGET_MARGIN_PCT: '0' }).ok, true);
  assert.equal(validateSettings({ ...good, TARGET_MARGIN_PCT: '90' }).ok, true);
  assert.match(validateSettings({ ...good, TARGET_MARGIN_PCT: '90.5' }).errors.TARGET_MARGIN_PCT, /0 and 90/);
});

test('watch 1–200, over 1–300, watch below over', () => {
  assert.match(validateSettings({ ...good, WATCH_LEVEL_PCT: '0' }).errors.WATCH_LEVEL_PCT, /1 and 200/);
  assert.match(validateSettings({ ...good, WATCH_LEVEL_PCT: '201', OVER_LEVEL_PCT: '250' }).errors.WATCH_LEVEL_PCT, /1 and 200/);
  assert.match(validateSettings({ ...good, OVER_LEVEL_PCT: '301' }).errors.OVER_LEVEL_PCT, /1 and 300/);
  assert.match(validateSettings({ ...good, WATCH_LEVEL_PCT: '100', OVER_LEVEL_PCT: '100' }).errors.WATCH_LEVEL_PCT, /below the Over level/);
  assert.equal(validateSettings({ ...good, WATCH_LEVEL_PCT: '200', OVER_LEVEL_PCT: '300' }).ok, true);
});

test('chase at least 1 day, overdue more than chase', () => {
  assert.match(validateSettings({ ...good, CHASE_AFTER_DAYS: '0' }).errors.CHASE_AFTER_DAYS, /At least 1/);
  assert.match(validateSettings({ ...good, OVERDUE_AFTER_DAYS: '30' }).errors.OVERDUE_AFTER_DAYS, /more than Chase/);
  assert.equal(validateSettings({ ...good, CHASE_AFTER_DAYS: '1', OVERDUE_AFTER_DAYS: '2' }).ok, true);
});

test('a missing value, or any other key, is refused', () => {
  const { TARGET_MARGIN_PCT, ...rest } = good;
  assert.ok(validateSettings(rest).errors.TARGET_MARGIN_PCT);
  assert.match(validateSettings({ ...good, XERO_PROJECTS_ACCESS_TOKEN: 'x' }).errors._form, /cannot be changed/);
});

// ── Reading the rows ─────────────────────────────────────────────────────────────────

test('rows: value and column C description; other keys never shown; missing and doubled reported', () => {
  const { settings, problems } = settingRows([
    { row: ['TARGET_MARGIN_PCT', '35', 'Margin we aim for'], rowNumber: 40 },
    { row: ['XERO_PROJECTS_ACCESS_TOKEN', 'secret', 'token'], rowNumber: 41 },
    { row: ['WATCH_LEVEL_PCT', '80'], rowNumber: 42 },
    { row: ['OVER_LEVEL_PCT', '100', ''], rowNumber: 43 },
    { row: ['CHASE_AFTER_DAYS', '30', ''], rowNumber: 44 },
    { row: ['CHASE_AFTER_DAYS', '45', ''], rowNumber: 50 },
  ]);
  assert.deepEqual(settings.map(s => s.key), EDITABLE_KEYS);
  assert.deepEqual(settings[0], {
    key: 'TARGET_MARGIN_PCT', label: 'Target margin', unit: '%', whole: false, fallback: 35,
    rowNumber: 40, value: '35', description: 'Margin we aim for', editable: true,
  });
  assert.equal(settings[1].description, '');
  assert.equal(settings[3].editable, false);   // in twice
  assert.equal(settings[4].editable, false);   // missing
  assert.equal(problems.length, 2);
  assert.ok(!JSON.stringify(settings).includes('secret'));
});

// ── The save: row targeting against a mocked sheet ───────────────────────────────────

// System config as the API returns A:B, with the five rows among tokens, PINs and tabs
const SHEET = [
  ['Key', 'Value', 'Description'],
  ['TAB_PROJECTS', 'Projects'],
  ['PWA_USER_1', 'William|1234|admin'],
  ['PWA_USER_2', 'Sumon|5678|office'],
  ['XERO_PROJECTS_ACCESS_TOKEN', 'secret-token'],
  ['TARGET_MARGIN_PCT', '35'],
  ['WATCH_LEVEL_PCT', '80'],
  ['OVER_LEVEL_PCT', '100'],
  ['CHASE_AFTER_DAYS', '30'],
  ['OVERDUE_AFTER_DAYS', '60'],
];
const asRows = sheet => sheet.map((row, i) => ({ row, rowNumber: i + 1 })).filter(({ row }) => /\S/.test(row[0] || ''));
const ROW = { TARGET_MARGIN_PCT: 6, WATCH_LEVEL_PCT: 7, OVER_LEVEL_PCT: 8, CHASE_AFTER_DAYS: 9, OVERDUE_AFTER_DAYS: 10 };

/** The request the screen sends: every key with the value and row it loaded, and the new values. */
const request = (values = {}) => Object.fromEntries(Object.entries(good).map(([k, v]) => [k, {
  value: values[k] ?? v, expected: v, rowNumber: ROW[k],
}]));

function mockSheet(sheet = SHEET) {
  const cells = sheet.map(r => [...r]);
  const calls = { reads: 0, writes: [] };
  return {
    cells, calls,
    deps: {
      verifyPin: async pin => (pin === '1234' ? { name: 'William', role: 'admin' } : pin === '5678' ? { name: 'Sumon', role: 'office' } : null),
      canEdit: role => role === 'admin',
      readColumns: async () => { calls.reads++; return asRows(cells); },
      writeCells: async edits => {
        calls.writes.push(edits);
        for (const { a1, values } of edits) {
          const [, col, n] = a1.match(/^([A-Z]+)(\d+)$/);
          assert.equal(col, 'B');
          cells[Number(n) - 1][1] = values[0];
        }
      },
    },
  };
}

test('save: writes only the B cell of each changed row, found by key', async () => {
  const m = mockSheet();
  const out = await saveSettings({ pin: '1234', changes: request({ TARGET_MARGIN_PCT: '30', OVERDUE_AFTER_DAYS: '75' }) }, m.deps);
  assert.deepEqual(out, { ok: true, saved: ['TARGET_MARGIN_PCT', 'OVERDUE_AFTER_DAYS'], by: 'William' });
  assert.deepEqual(m.calls.writes, [[{ a1: 'B6', values: [30] }, { a1: 'B10', values: [75] }]]);
  // Every other cell, including tokens and PINs, is untouched; no row was added
  const after = SHEET.map(r => [...r]);
  after[5][1] = 30; after[9][1] = 75;
  assert.deepEqual(m.cells, after);
});

test('save: nothing changed writes nothing', async () => {
  const m = mockSheet();
  const out = await saveSettings({ pin: '1234', changes: request({ TARGET_MARGIN_PCT: '35.0' }) }, m.deps);
  assert.deepEqual(out.saved, []);
  assert.equal(m.calls.writes.length, 0);
});

test('save: a key that has moved since the page loaded is refused, and nothing is written', async () => {
  // A row inserted above: TARGET_MARGIN_PCT is now row 7, and row 6 holds a new key
  const moved = [...SHEET.slice(0, 5), ['XERO_PROJECTS_REFRESH_TOKEN', 'refresh-secret'], ...SHEET.slice(5)];
  const m = mockSheet(moved);
  const out = await saveSettings({ pin: '1234', changes: request({ TARGET_MARGIN_PCT: '30' }) }, m.deps);
  assert.equal(out.ok, false);
  assert.equal(out.status, 409);
  assert.equal(out.error, CONFLICT_MESSAGE);
  assert.equal(out.conflict, 'moved');
  assert.ok(!JSON.stringify(out).includes('refresh-secret'));   // what was found there is never passed back
  assert.equal(m.calls.writes.length, 0);
});

test('save: a value someone else changed since the page loaded is refused', async () => {
  const sheet = SHEET.map(r => [...r]);
  sheet[6][1] = '75';   // WATCH_LEVEL_PCT changed in the Sheet meanwhile
  const m = mockSheet(sheet);
  const out = await saveSettings({ pin: '1234', changes: request({ TARGET_MARGIN_PCT: '30' }) }, m.deps);
  assert.deepEqual([out.status, out.conflict, out.key, out.error], [409, 'changed', 'WATCH_LEVEL_PCT', 'Someone else changed this; reload.']);
  assert.equal(m.calls.writes.length, 0);
});

test('save: a row number pointing at a token row is refused, not written', async () => {
  const m = mockSheet();
  const changes = request({ TARGET_MARGIN_PCT: '30' });
  changes.TARGET_MARGIN_PCT.rowNumber = 5;   // XERO_PROJECTS_ACCESS_TOKEN
  changes.TARGET_MARGIN_PCT.expected = 'secret-token';
  const out = await saveSettings({ pin: '1234', changes }, m.deps);
  assert.deepEqual([out.status, out.conflict], [409, 'moved']);
  assert.equal(m.calls.writes.length, 0);
});

test('save: a token key, or any unknown key, is refused before the PIN or any read', async () => {
  for (const key of ['XERO_PROJECTS_ACCESS_TOKEN', 'PWA_USER_1', 'TAB_PROJECTS', 'MADE_UP_KEY']) {
    const m = mockSheet();
    let pinChecked = false;
    m.deps.verifyPin = async () => { pinChecked = true; return { name: 'William', role: 'admin' }; };
    const changes = { ...request(), [key]: { value: '1', expected: 'x', rowNumber: 5 } };
    const out = await saveSettings({ pin: '1234', changes }, m.deps);
    assert.deepEqual([out.ok, out.status], [false, 403], key);
    assert.match(out.error, new RegExp(`${key} cannot be changed here`));
    assert.equal(pinChecked, false);
    assert.equal(m.calls.reads, 0);
    assert.equal(m.calls.writes.length, 0);
  }
});

test('save: a request missing one of the five, or with no row, is refused', () => {
  const { OVER_LEVEL_PCT, ...four } = request();
  assert.equal(checkRequest(four).status, 400);
  const noRow = request();
  noRow.OVER_LEVEL_PCT.rowNumber = '8';
  assert.equal(checkRequest(noRow).status, 400);
  assert.equal(checkRequest(null).status, 400);
});

test('save: wrong PIN, or a PIN without the permission, writes nothing', async () => {
  const bad = mockSheet();
  assert.equal((await saveSettings({ pin: '0000', changes: request({ TARGET_MARGIN_PCT: '30' }) }, bad.deps)).status, 401);
  const office = mockSheet();
  const out = await saveSettings({ pin: '5678', changes: request({ TARGET_MARGIN_PCT: '30' }) }, office.deps);
  assert.equal(out.status, 403);
  assert.equal(bad.calls.writes.length + office.calls.writes.length + bad.calls.reads + office.calls.reads, 0);
});

test('save: values are checked on the server too', async () => {
  const m = mockSheet();
  const out = await saveSettings({ pin: '1234', changes: request({ WATCH_LEVEL_PCT: '120' }) }, m.deps);
  assert.equal(out.status, 400);
  assert.match(out.errors.WATCH_LEVEL_PCT, /below the Over level/);
  assert.equal(m.calls.writes.length, 0);
});

test('plan: a blank cell (app using the default) can be given a value', () => {
  const sheet = SHEET.map(r => [...r]);
  sheet[7][1] = '';
  const changes = request();
  changes.OVER_LEVEL_PCT.expected = '';
  const plan = planSave(changes, asRows(sheet));
  assert.deepEqual(plan.edits, [{ key: 'OVER_LEVEL_PCT', a1: 'B8', values: [100] }]);
});

// ── The side panel ───────────────────────────────────────────────────────────────────

test('example: a $48,000 quote at the defaults', () => {
  assert.deepEqual(exampleFigures(validateSettings(good).values), {
    quote: 48000, budget: 31200, minProfit: 16800, watchFrom: 24960, overAbove: 31200, chaseFromDay: 31, overdueFromDay: 61,
  });
  const f = exampleFigures(validateSettings({ ...good, TARGET_MARGIN_PCT: '27.5', OVER_LEVEL_PCT: '110' }).values);
  assert.equal(f.budget, 34800);
  assert.equal(f.overAbove, 38280);
});
