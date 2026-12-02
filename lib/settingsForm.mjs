// The Settings screen's rules: which System config rows it may show and change, what a
// valid value is, and exactly which cells a save writes. Pure, so `node --test` runs it;
// lib/settings.js wires it to the sheet and the PIN check.
//
// Only the five dashboard thresholds (DASHBOARD_SETTINGS in lib/projectFigures.mjs) are
// ever read out or written. Every other System config row — tokens, PINs, tab names — is
// refused by key, and a save writes the Value cell (column B) of a row that still holds
// the same key and the same value the screen loaded, or nothing at all.

import { DASHBOARD_SETTINGS } from './projectFigures.mjs';

const d = DASHBOARD_SETTINGS;

/** The editable rows, in screen order. `whole`: days take whole numbers only. */
export const SETTING_FIELDS = [
  { field: 'targetMarginPct',  key: d.targetMarginPct.key,  label: 'Target margin',  unit: '%',    whole: false, fallback: d.targetMarginPct.fallback },
  { field: 'watchLevelPct',    key: d.watchLevelPct.key,    label: 'Watch level',    unit: '%',    whole: false, fallback: d.watchLevelPct.fallback },
  { field: 'overLevelPct',     key: d.overLevelPct.key,     label: 'Over level',     unit: '%',    whole: false, fallback: d.overLevelPct.fallback },
  { field: 'chaseAfterDays',   key: d.chaseAfterDays.key,   label: 'Chase after',    unit: 'days', whole: true,  fallback: d.chaseAfterDays.fallback },
  { field: 'overdueAfterDays', key: d.overdueAfterDays.key, label: 'Overdue after',  unit: 'days', whole: true,  fallback: d.overdueAfterDays.fallback },
];

export const EDITABLE_KEYS = SETTING_FIELDS.map(f => f.key);
const EDITABLE = new Set(EDITABLE_KEYS);
const byKey = new Map(SETTING_FIELDS.map(f => [f.key, f]));

/** Matches exactly the five keys in column A, for reading only those rows. */
export const EDITABLE_KEY_PATTERN = new RegExp(`^(${EDITABLE_KEYS.join('|')})$`);

export const isEditableKey = key => EDITABLE.has(String(key));

const text = v => String(v ?? '').trim();

// ── Validation ───────────────────────────────────────────────────────────────────────

/** "35", "35.5" → 35, 35.5; days whole only; anything else (blank, "-1", "3e2", "35%") → null. */
export function parseSettingValue(value, { whole = false } = {}) {
  const s = text(value);
  const ok = whole ? /^\d{1,5}$/.test(s) : /^\d{1,5}(\.\d{1,2})?$/.test(s);
  return ok ? Number(s) : null;
}

/**
 * Check a full set of the five values ({ KEY: text }). Returns { ok, values, errors }:
 * `values` the numbers by key, `errors` a message by key (or `_form`). The rules:
 * margin 0–90; watch 1–200 and over 1–300, watch below over; chase at least 1 day and
 * overdue more days than chase. Any key other than the five is refused outright.
 */
export function validateSettings(input = {}) {
  const errors = {};
  const values = {};

  const extra = Object.keys(input).filter(k => !isEditableKey(k));
  if (extra.length) errors._form = `${extra.join(', ')} cannot be changed here.`;

  for (const f of SETTING_FIELDS) {
    const n = parseSettingValue(input[f.key], { whole: f.whole });
    if (n === null) errors[f.key] = f.whole ? 'Enter a whole number of days.' : 'Enter a number (up to 2 decimals).';
    else values[f.key] = n;
  }

  const [margin, watch, over, chase, overdue] = EDITABLE_KEYS.map(k => values[k]);
  const range = (key, n, lo, hi) => {
    if (n !== undefined && !errors[key] && (n < lo || n > hi)) errors[key] = `Between ${lo} and ${hi}.`;
  };
  range(d.targetMarginPct.key, margin, 0, 90);
  range(d.watchLevelPct.key, watch, 1, 200);
  range(d.overLevelPct.key, over, 1, 300);
  if (!errors[d.watchLevelPct.key] && !errors[d.overLevelPct.key] && watch !== undefined && over !== undefined && watch >= over) {
    errors[d.watchLevelPct.key] = `Must be below the Over level (${over}%).`;
  }
  if (chase !== undefined && !errors[d.chaseAfterDays.key] && chase < 1) errors[d.chaseAfterDays.key] = 'At least 1 day.';
  if (!errors[d.chaseAfterDays.key] && !errors[d.overdueAfterDays.key] && chase !== undefined && overdue !== undefined && overdue <= chase) {
    errors[d.overdueAfterDays.key] = `Must be more than Chase after (${chase} days).`;
  }

  return { ok: Object.keys(errors).length === 0, values, errors };
}

// ── Reading the rows ─────────────────────────────────────────────────────────────────

/**
 * The five rows as the screen shows them, from System config rows already filtered to
 * the five keys ([{ row: [key, value, description], rowNumber }]). A key missing from the
 * tab, or in it twice, is reported and not editable: the screen never adds a row, and
 * with two rows it cannot tell which one the app reads.
 */
export function settingRows(rows = []) {
  const found = new Map();
  for (const { row, rowNumber } of rows) {
    const key = text(row[0]);
    if (!isEditableKey(key)) continue;   // never shown, whatever the caller passed
    if (!found.has(key)) found.set(key, []);
    found.get(key).push({ rowNumber, value: text(row[1]), description: text(row[2]) });
  }
  const problems = [];
  const settings = SETTING_FIELDS.map(f => {
    const hits = found.get(f.key) || [];
    const base = { key: f.key, label: f.label, unit: f.unit, whole: f.whole, fallback: f.fallback };
    if (hits.length === 1) return { ...base, ...hits[0], editable: true };
    problems.push(hits.length
      ? `${f.key} is in System config ${hits.length} times (rows ${hits.map(h => h.rowNumber).join(', ')}); remove the extra row in the Sheet.`
      : `${f.key} is not in System config, so the app uses ${f.fallback}; add the row in the Sheet to change it here.`);
    return { ...base, rowNumber: null, value: '', description: hits[0]?.description || '', editable: false };
  });
  return { settings, problems };
}

// ── The save ─────────────────────────────────────────────────────────────────────────

export const CONFLICT_MESSAGE = 'Someone else changed this; reload.';

const fail = (status, error, extra = {}) => ({ ok: false, status, error, ...extra });

/**
 * Check a save request's shape before anything is read: exactly the five keys, each
 * { value, expected, rowNumber } with a real row number. A token, PIN or tab key — any
 * key but the five — refuses the whole request.
 */
export function checkRequest(changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return fail(400, 'Nothing to save.');
  const keys = Object.keys(changes);
  const refused = keys.filter(k => !isEditableKey(k));
  if (refused.length) return fail(403, `${refused.join(', ')} cannot be changed here.`);
  const missing = EDITABLE_KEYS.filter(k => !keys.includes(k));
  if (missing.length) return fail(400, `Missing ${missing.join(', ')}. Reload and try again.`);
  for (const k of keys) {
    const c = changes[k];
    if (!c || typeof c !== 'object' || !Number.isInteger(c.rowNumber) || c.rowNumber < 1) {
      return fail(400, `${k} has no row. Reload and try again.`);
    }
  }
  return { ok: true };
}

/** Whether `value` (a number) is what the cell already holds, so nothing need be written. */
const unchanged = (expected, value) => text(expected) !== '' && Number(text(expected)) === value;

/**
 * Which cells to write. `fresh` is System config column A:B read just now, as
 * [{ row, rowNumber }]. For each of the five: the row the screen loaded must still hold
 * that key in A (else it moved) and the value the screen loaded in B (else someone
 * changed it). Any mismatch refuses the whole save with CONFLICT_MESSAGE; nothing about
 * the row found there is passed back. Edits are only the B cells whose value changes.
 */
export function planSave(changes, fresh = []) {
  const shape = checkRequest(changes);
  if (!shape.ok) return shape;

  const check = validateSettings(Object.fromEntries(EDITABLE_KEYS.map(k => [k, changes[k].value])));
  if (!check.ok) return fail(400, 'Some values are not allowed.', { errors: check.errors });

  const sheet = new Map(fresh.map(({ row, rowNumber }) => [rowNumber, row]));
  const edits = [];
  for (const key of EDITABLE_KEYS) {
    const { rowNumber, expected } = changes[key];
    const row = sheet.get(rowNumber) || [];
    if (text(row[0]) !== key) return fail(409, CONFLICT_MESSAGE, { conflict: 'moved', key });
    if (text(row[1]) !== text(expected)) return fail(409, CONFLICT_MESSAGE, { conflict: 'changed', key });
    const value = check.values[key];
    if (!unchanged(expected, value)) edits.push({ key, a1: `B${rowNumber}`, values: [value] });
  }
  return { ok: true, edits };
}

/**
 * The whole save, with the sheet and the PIN check passed in (lib/settings.js gives the
 * real ones; the tests give a mocked sheet):
 *   verifyPin(pin)      → { name, role } | null
 *   canEdit(role)       → boolean
 *   readColumns()       → System config A:B as [{ row, rowNumber }], read now
 *   writeCells(edits)   → writes each { a1: 'B<n>', values: [number] }, one request
 * Order: request shape (no reads), PIN, re-read, plan, write. Returns { ok, saved } or a
 * failure { ok: false, status, error, errors?, conflict? }.
 */
export async function saveSettings({ pin, changes }, { verifyPin, canEdit, readColumns, writeCells }) {
  const shape = checkRequest(changes);
  if (!shape.ok) return shape;

  const user = await verifyPin(String(pin || ''));
  if (!user) return fail(401, 'That PIN is not right.');
  if (!canEdit(user.role)) return fail(403, `${user.name} cannot change settings.`);

  const plan = planSave(changes, await readColumns());
  if (!plan.ok) return plan;
  if (plan.edits.length) await writeCells(plan.edits.map(({ a1, values }) => ({ a1, values })));
  return { ok: true, saved: plan.edits.map(e => e.key), by: user.name };
}

// ── The side panel ───────────────────────────────────────────────────────────────────

const toCents = n => Math.round(Number(n) * 100);

/**
 * What the thresholds mean on an example quote, with the same arithmetic as
 * lib/projectFigures.mjs: cost budget = quote × (1 − target margin); Watch from
 * budget × watch level; Over budget above budget × over level; an unpaid invoice is
 * Chase from day chase + 1 and Overdue from day overdue + 1. `values` are numbers by key.
 */
export function exampleFigures(values, quote = 48000) {
  const v = k => values[k];
  const quoteC = toCents(quote);
  const budgetC = Math.round(quoteC * (100 - v(d.targetMarginPct.key)) / 100);
  return {
    quote,
    budget:      budgetC / 100,
    minProfit:   (quoteC - budgetC) / 100,
    watchFrom:   Math.round(budgetC * v(d.watchLevelPct.key) / 100) / 100,
    overAbove:   Math.round(budgetC * v(d.overLevelPct.key) / 100) / 100,
    chaseFromDay:   v(d.chaseAfterDays.key) + 1,
    overdueFromDay: v(d.overdueAfterDays.key) + 1,
  };
}
