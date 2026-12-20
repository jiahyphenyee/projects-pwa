// Server-side PIN check by name and PIN, for sign-in and for actions that must not rest on the
// browser's session alone (billing creates approved invoices in Xero). Users are
// `PWA_USER_n = name|PIN|role` rows in System config, the same rows expense-pwa reads; on the
// database, ops.users with hashed PINs and a per-user lockout (lib/database.mjs verifyPin).
// The name is matched without regard to case. Returns { name, role } or null.

import { getSheetsClient, getSheetId } from '@/lib/google';
import { quoteTab } from '@/lib/sheets';
import * as db from '@/lib/database.mjs';

export const verifyPin = db.fromDatabase ? db.verifyPin : async (name, pin) => {
  const wanted = String(name ?? '').trim().toLowerCase();
  if (!wanted || typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return null;
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: getSheetId(),
    range: `${quoteTab('System config')}!A:B`,
  });
  for (const row of res.data.values || []) {
    if (!/^PWA_USER/.test(String(row[0] || ''))) continue;
    const [userName, userPin, role] = String(row[1] || '').split('|').map(s => s?.trim());
    if (userPin === pin && userName?.toLowerCase() === wanted) return { name: userName, role: role || 'user' };
  }
  return null;
};
