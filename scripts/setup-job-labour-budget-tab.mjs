// One-off workbook setup for labour budgets (planned man-days per trade per job). Safe to
// run more than once: it only creates what is missing, and never deletes or rewrites.
//
//   node scripts/setup-job-labour-budget-tab.mjs --dry-run  # only report what would change
//   node scripts/setup-job-labour-budget-tab.mjs            # make the changes
//
// 1. Creates the `Job labour budget` tab: one header row, data from row 2. No ℹ note row:
//    the WhatsApp bot reads this tab too.
// 2. Adds TAB_JOB_LABOUR_BUDGET to System config.
//
// The headers come from lib/labourBudget.mjs; the app asserts them on first use, so any
// drift fails loudly rather than writing into the wrong column. Days only, never money:
// this workbook is shared by link.

import { sheets, spreadsheetId, q, configMap } from './_shared.mjs';
import { LABOUR_BUDGET_HEADERS } from '../lib/labourBudget.mjs';

const DRY_RUN = process.argv.includes('--dry-run');
const CONFIG_TAB = 'System config';
const CONFIG_KEY = 'TAB_JOB_LABOUR_BUDGET';
const log = (...a) => console.log(DRY_RUN ? '[dry-run]' : '[setup]', ...a);

const config = await configMap();
const title = String(config[CONFIG_KEY] || '').trim() || 'Job labour budget';

const meta = await sheets().spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title' });
if (meta.data.sheets.some(s => s.properties.title === title)) {
  const header = (await sheets().spreadsheets.values.get({ spreadsheetId, range: `${q(title)}!1:1` })).data.values?.[0] || [];
  const ok = LABOUR_BUDGET_HEADERS.every((h, i) => String(header[i] ?? '').trim().toLowerCase() === h);
  log(`tab "${title}" already exists${ok ? '' : ` but its headers differ: ${header.join(', ')} (left as is)`}`);
} else {
  log(`create tab "${title}" with headers ${LABOUR_BUDGET_HEADERS.join(', ')}`);
  if (!DRY_RUN) {
    await sheets().spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{
      addSheet: { properties: { title, gridProperties: { rowCount: 1000, columnCount: LABOUR_BUDGET_HEADERS.length, frozenRowCount: 1 } } },
    }] } });
    await sheets().spreadsheets.values.update({
      spreadsheetId, range: `${q(title)}!A1`, valueInputOption: 'RAW', requestBody: { values: [LABOUR_BUDGET_HEADERS] },
    });
  }
}

if (CONFIG_KEY in config) {
  log(`${CONFIG_KEY} already in System config`);
} else {
  log(`add ${CONFIG_KEY} = ${title} to System config`);
  if (!DRY_RUN) {
    await sheets().spreadsheets.values.append({
      spreadsheetId, range: `${q(CONFIG_TAB)}!A:B`, valueInputOption: 'RAW', requestBody: { values: [[CONFIG_KEY, title]] },
    });
  }
}
log('done');
