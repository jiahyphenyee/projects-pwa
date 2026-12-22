// Every expense and every Xero sales invoice, across projects, for the Money screen.
//
//   GET /api/money
//     → { expenses, invoices, projects, settings, xero: { error? | fetchedAt, creditNotesRead }, fetchedAt }
//
// Read-only. Each tab is read once (Projects, Project costs, Categories, Receipted
// expenses, plus the matching inputs: Xero links and the billed-invoice index) and Xero
// once (memoised 10 minutes), never once per project: the service account has 60 Sheets
// reads a minute. Invoices are placed on a project by the same assignDocuments() as the
// project screen; one fitting several projects, or none, is left unassigned.
//
// Invoice state (Paid / Unpaid / Chase / Overdue) is worked out on the client from
// `settings`, through lib/money.mjs, so a cached copy still ages correctly. Xero failing
// never fails the screen: expenses still come back, with `xero.error`.

import { getConfig, sharedReads } from '@/lib/sheets';
import { listCosts } from '@/lib/costs';
import { listReceiptedExpenses } from '@/lib/expenses';
import { loadMatching, projectAddresses } from '@/lib/invoiceMatching';
import { DASHBOARD_SETTINGS, readSettings, assignDocuments } from '@/lib/projectFigures.mjs';
import { expenseRows, invoiceRows } from '@/lib/money.mjs';
import { signedIn } from '@/lib/signIn.mjs';
import { PERMISSIONS } from '@/lib/roles.mjs';

async function settings() {
  const entries = await Promise.all(
    Object.values(DASHBOARD_SETTINGS).map(async ({ key }) => [key, await getConfig(key)])
  );
  return readSettings(Object.fromEntries(entries));
}

// Page-load read: identical Sheets reads are shared with other page loads (lib/readCache.mjs)
export const GET = signedIn(sharedReads(async () => {
  try {
    const [projects, costs, receipted, config, matching] = await Promise.all([
      projectAddresses(),
      listCosts(),
      listReceiptedExpenses(),
      settings().catch(() => readSettings()),
      loadMatching().then(m => ({ ok: true, ...m })).catch(err => {
        console.error('Money Xero error:', err.message);
        return { ok: false, error: 'Could not load Xero invoices' };
      }),
    ]);

    const invoices = matching.ok
      ? invoiceRows(matching.docs, assignDocuments(matching.docs, matching.projects, matching), projects)
      : [];

    return Response.json({
      expenses: expenseRows({ costs, receipted, projects }),
      invoices,
      projects,
      settings: config,
      xero: matching.ok
        ? { fetchedAt: matching.xeroFetchedAt, creditNotesRead: matching.creditNotesRead }
        : { error: matching.error },
      fetchedAt: Date.now(),
    });
  } catch (err) {
    console.error('Money read error:', err.message);
    return Response.json({ error: 'Could not load expenses and invoices' }, { status: 500 });
  }
}), PERMISSIONS.SUMMARY);
