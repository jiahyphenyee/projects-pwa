// Where this app's Xero tokens live, for lib/xero.js and the scripts alike (scripts/_shared.mjs),
// so a script spends the same token the app does, under the same rules. System config rows
// XERO_PROJECTS_* on the sheet, or ops.xero_tokens row 'projects' on the database. The expense
// app's XERO_* tokens are never touched: refresh tokens are single-use, and two apps sharing one
// set would take turns invalidating it.
//
// While MAINTENANCE=1 no refresh is made: Xero would spend the refresh token while its new pair
// might land in the store that is being copied away. Reads with a live access token still work;
// a read that needs a refresh fails softly where its caller already allows for Xero being down.
//
// Plain .mjs with no `@/` imports, so the scripts can load it.

import * as db from './database.mjs';
import { XeroError } from './xeroClient.mjs';
import { PAUSED_MESSAGE, paused } from './maintenance.mjs';

export const TOKEN_KEYS = {
  accessToken:  'XERO_PROJECTS_ACCESS_TOKEN',
  refreshToken: 'XERO_PROJECTS_REFRESH_TOKEN',
  expiry:       'XERO_PROJECTS_TOKEN_EXPIRY',
};

const refuseWhilePaused = () => { if (paused()) throw new XeroError(PAUSED_MESSAGE); };

/**
 * System config through the caller's Sheets access: `readRows()` gives A:B, `writeCells(data)`
 * writes [{ range, values }] RAW, so a token is never parsed as a formula or a number. Rows are
 * found by key on every save, so moving them in the sheet is harmless. No lock: one refresh at a
 * time per process (lib/xeroClient.mjs), as today.
 */
function sheetStore({ readRows, writeCells }, tab) {
  const load = async () => {
    const rows = await readRows();
    const find = key => rows.find(r => String(r[0] ?? '').trim() === key)?.[1] || '';
    return { accessToken: find(TOKEN_KEYS.accessToken), refreshToken: find(TOKEN_KEYS.refreshToken), expiry: Number(find(TOKEN_KEYS.expiry)) || 0 };
  };
  return {
    load,
    async refresh(exchange) {
      refuseWhilePaused();
      const tokens = await exchange((await load()).refreshToken);
      const rows = await readRows();
      await writeCells(Object.entries(TOKEN_KEYS).map(([field, key]) => {
        const index = rows.findIndex(r => String(r[0] ?? '').trim() === key);
        if (index === -1) throw new Error(`${key} is missing from System config — run scripts/xero-auth.mjs`);
        return { range: `${tab}!B${index + 1}`, values: [[String(tokens[field])]] };
      }));
      return tokens;
    },
  };
}

/**
 * ops.xero_tokens, row `app`. A refresh runs under that row's lock (lib/database.mjs
 * refreshXeroTokens): `seen` is the refresh token last read, so a request that waited for the
 * lock uses the pair another one just got instead of spending a dead token.
 */
function databaseStore(app) {
  let seen = '';
  const load = async () => {
    const tokens = await db.loadXeroTokens(app);
    seen = tokens.refreshToken;
    return tokens;
  };
  return {
    load,
    async refresh(exchange) {
      refuseWhilePaused();
      if (!seen) await load();
      try {
        const tokens = await db.refreshXeroTokens(app, seen, exchange);
        seen = tokens.refreshToken;
        return tokens;
      } catch (err) {
        console.error(`[ALERT] Xero token refresh failed for "${app}": ${err.message}`);
        throw err;
      }
    },
  };
}

/** This app's token store: the database when DATA_SOURCE=database, else System config (`tab` is its quoted name). */
export const tokenStore = (sheets, tab) => (db.fromDatabase ? databaseStore('projects') : sheetStore(sheets, tab));
