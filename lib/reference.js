// Reference data, read-only here: System config settings, contacts and categories (the
// dropdowns, the client on a project, a quote's Xero tracking option). One reader each, from
// the sheet or the database (lib/database.mjs).

import { getTab, readTab, getConfig as getConfigFromSheet } from '@/lib/sheets';
import { DASHBOARD_SETTINGS, readSettings } from '@/lib/projectFigures.mjs';
import * as db from '@/lib/database.mjs';

const text = v => String(v ?? '').trim();

/** A System config value (a setting, never a tab name or a secret), or undefined. */
export const getConfig = db.fromDatabase ? db.getSetting : getConfigFromSheet;

/** Several settings at once: { key: value }, absent keys left out or undefined. */
const getSettings = db.fromDatabase ? db.getSettings
  : async keys => Object.fromEntries(await Promise.all(keys.map(async key => [key, await getConfigFromSheet(key)])));

/** The dashboard thresholds, each with its default when absent or blank (lib/projectFigures.mjs). */
export async function dashboardSettings() {
  return readSettings(await getSettings(Object.values(DASHBOARD_SETTINGS).map(s => s.key)));
}

/** Every contact: { id, companyName, contactPerson, types: ['client', …], xeroContactId }. */
export const listContacts = db.fromDatabase ? db.listContacts : async () => {
  // A contact_id, B company_name, C contact_person, F contact_types, H xero_contact_id
  const rows = await readTab(await getTab('CONTACTS'), 'A:H', /^CON-/);
  return rows.map(({ row }) => ({
    id:            row[0] || '',
    companyName:   row[1] || '',
    contactPerson: row[2] || '',
    types:         String(row[5] || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean),
    xeroContactId: text(row[7]),
  }));
};

/** Every category, active or not: { code, name, active, xeroOption }. */
export const listCategories = db.fromDatabase ? db.listCategories : async () => {
  // No ID column: A is the code. C is headed active_codes and holds TRUE; E xero_tracking_option.
  const rows = await readTab(await getTab('CATEGORIES'), 'A:E', /^[A-Z]{3,6}$/);
  return rows.map(({ row }) => ({
    code:       text(row[0]),
    name:       text(row[1]) || text(row[0]),
    active:     text(row[2]).toUpperCase() === 'TRUE',
    xeroOption: text(row[4]),
  }));
};
