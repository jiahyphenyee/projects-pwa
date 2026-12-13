// The `Job labour budget` tab: planned man-days per trade per job (lib/labourBudget.mjs).
// This app owns it. Append-only: a change is a new row and the latest row wins, so no
// row is ever rewritten or deleted and no index can shift under a concurrent write.
// Created by scripts/setup-job-labour-budget-tab.mjs; until then reads return no budget
// and a save says which script to run.

import { getTab, readTab, appendRows, assertHeaders, safe, nextId } from '@/lib/sheets';
import { nowIsoSingapore } from '@/lib/dates';
import {
  LABOUR_BUDGET_HEADERS, BUDGET_ID, toBudgetRow, latestBudgets, checkBudgetEntry, changedEntries,
} from '@/lib/labourBudget.mjs';

const PROJECT_CODE = /^PRJ-\d+$/;
const isMissingTab = err => /unable to parse range/i.test(err?.message || '');
const missingTabMessage = tab =>
  `The "${tab}" tab is missing from the workbook. Run node scripts/setup-job-labour-budget-tab.mjs once.`;

async function budgetTab() {
  const tab = await getTab('JOB_LABOUR_BUDGET');
  await assertHeaders(tab, LABOUR_BUDGET_HEADERS);
  return tab;
}

async function allRows(tab) {
  return (await readTab(tab, 'A:H', BUDGET_ID)).map(({ row }) => toBudgetRow(row));
}

/** A project's live budget as { byTrade: { trade: days } }; no tab yet reads as none. */
export async function readProjectBudget(projectCode) {
  let tab;
  try {
    tab = await budgetTab();
    return { byTrade: Object.fromEntries(latestBudgets(await allRows(tab), projectCode)) };
  } catch (err) {
    if (isMissingTab(err)) {
      console.warn('[labourBudget]', missingTabMessage(tab || 'Job labour budget'));
      return { byTrade: {}, missingTab: true };
    }
    throw err;
  }
}

/**
 * Set a project's planned days for one or more trades (whole job). Writes one row per
 * trade whose figure changed, in one request; 0 removes a trade's budget.
 * Returns { ok, written, byTrade } or { ok: false, status, error }.
 */
export async function saveProjectBudget({ projectCode, entries = [], by = '', note = '' }) {
  const code = String(projectCode || '').trim();
  if (!PROJECT_CODE.test(code)) return { ok: false, status: 400, error: 'A valid project code is required' };
  if (!Array.isArray(entries) || !entries.length || entries.length > 30) {
    return { ok: false, status: 400, error: 'Nothing to save' };
  }
  const checked = entries.map(e => checkBudgetEntry({ ...e, note }));
  const bad = checked.find(e => e.error);
  if (bad) return { ok: false, status: 400, error: bad.error };

  let tab;
  try {
    tab = await budgetTab();
    const rows = await allRows(tab);
    const current = latestBudgets(rows, code);
    const changes = changedEntries(checked, current);
    if (!changes.length) return { ok: true, written: 0, byTrade: Object.fromEntries(current) };

    const ids = rows.map(r => r.budgetId);
    const now = nowIsoSingapore();
    const values = changes.map(e => {
      const id = nextId(ids, 'LBB-', 4);
      ids.push(id);
      return [id, code, '', safe(e.trade), e.plannedDays, safe(String(by).slice(0, 60)), now, safe(e.note)];
    });
    await appendRows(tab, 'A:A', values);

    // Read back, so the screen shows what the sheet now holds
    const after = latestBudgets(await allRows(tab), code);
    return { ok: true, written: values.length, byTrade: Object.fromEntries(after) };
  } catch (err) {
    if (isMissingTab(err)) return { ok: false, status: 500, error: missingTabMessage(tab || 'Job labour budget') };
    throw err;
  }
}
