// The Settings screen's sheet access: the five dashboard thresholds in System config.
// The rules (which keys, valid values, which cells) are lib/settingsForm.mjs; this file
// only connects them to the sheet and the PIN check.
//
// Reads go through readTab() and the one write through updateRanges() (lib/sheets.js):
// Value cells (column B) of existing rows, one request, numbers only. No row is ever
// appended or deleted, and no other column or key is written.

import { readTab, updateRanges, safe } from '@/lib/sheets';
import { verifyPin } from '@/lib/pin';
import { can, PERMISSIONS } from '@/lib/roles.mjs';
import { EDITABLE_KEY_PATTERN, settingRows, saveSettings as save } from '@/lib/settingsForm.mjs';

// The config tab itself: its name cannot come from config (lib/sheets.js and lib/pin.js
// name it the same way).
const CONFIG_TAB = 'System config';

/** Admins: the same permission as the Summary, Overview and Money screens. */
const canEdit = role => can(role, PERMISSIONS.SUMMARY);

/**
 * The five rows with their values and column C descriptions, read now (not shared: the
 * values loaded here are what a save is checked against). Rows for any other key are
 * dropped by the read's key filter and never leave the server.
 */
export async function loadSettings() {
  const rows = await readTab(CONFIG_TAB, 'A:C', EDITABLE_KEY_PATTERN);
  return settingRows(rows);
}

/** Save the five values: PIN, re-read, check, then write only the changed B cells. */
export async function saveSettings({ pin, changes }) {
  const result = await save({ pin, changes }, {
    verifyPin,
    canEdit,
    readColumns: () => readTab(CONFIG_TAB, 'A:B', /\S/),
    writeCells: edits => updateRanges(CONFIG_TAB, edits.map(({ a1, values }) => ({ a1, values: values.map(safe) }))),
  });
  if (result.ok && result.saved.length) {
    console.info(`[settings] ${result.by} changed ${result.saved.join(', ')}`);
  }
  return result;
}
