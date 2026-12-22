// Every project's headline figures for the Overview screen, in one round trip.
//
//   GET /api/overview
//     → { rows, totals, settings, xero: { error? , fetchedAt }, fetchedAt }
//
// Reads each tab once (Projects, Project costs, Receipted expenses, Quotes, Quote lines,
// Payment stages, Xero links) and Xero once, then groups by project — never one read per
// project, which would exhaust the 60-a-minute Sheets quota on a dozen jobs. The sums are
// lib/overview.mjs, on the same per-project arithmetic as the project Summary, so a job
// shows the same figures on both screens.
//
// Xero failing never fails the screen: rows come back with null invoice figures and
// `xero.error` says why, as on the project Summary.

import { sharedReads } from '@/lib/sheets';
import { listProjects } from '@/lib/projects';
import { dashboardSettings } from '@/lib/reference';
import { listCosts } from '@/lib/costs';
import { listReceiptedExpenses } from '@/lib/expenses';
import { allProjectQuoteFigures } from '@/lib/quotes';
import { loadMatching } from '@/lib/invoiceMatching';
import { todaySingapore } from '@/lib/dates';
import { readSettings, assignDocuments, labelStages } from '@/lib/projectFigures.mjs';
import { overviewRows } from '@/lib/overview.mjs';
import { signedIn } from '@/lib/signIn.mjs';
import { PERMISSIONS } from '@/lib/roles.mjs';

/** Map project code → its matched Xero documents, assigning every document once. */
function docsByProject({ docs, projects, links, billed }) {
  const assigned = assignDocuments(docs, projects, { links, billed });
  const map = new Map();
  for (const doc of docs) {
    const { codes, how, stage, quoteId } = assigned.get(doc);
    if (codes.length !== 1) continue;        // ambiguous: for a person to link, never guessed
    const code = codes[0];
    if (!map.has(code)) map.set(code, []);
    map.get(code).push({ ...doc, matchedBy: how, ...(stage ? { stage } : {}), ...(quoteId ? { quoteId } : {}) });
  }
  for (const [code, list] of map) map.set(code, labelStages(list));
  return map;
}

// Page-load read: identical Sheets reads are shared with other page loads (lib/readCache.mjs)
export const GET = signedIn(sharedReads(async () => {
  try {
    const [projects, costs, receipted, quotes, config, matching] = await Promise.all([
      listProjects(),
      listCosts(),
      listReceiptedExpenses(),
      allProjectQuoteFigures().catch(err => {
        console.error('Overview quotes error:', err.message);
        return new Map();
      }),
      dashboardSettings().catch(() => readSettings()),
      loadMatching().then(m => ({ ok: true, ...m })).catch(err => {
        console.error('Overview Xero error:', err.message);
        return { ok: false, error: 'Could not load Xero invoices' };
      }),
    ]);

    const invoiceDocs = matching.ok ? docsByProject(matching) : null;
    const { rows, totals } = overviewRows({
      projects, costs, receipted, quotes, invoiceDocs, today: todaySingapore(), settings: config,
    });

    return Response.json({
      rows, totals, settings: config,
      xero: matching.ok ? { fetchedAt: matching.xeroFetchedAt } : { error: matching.error },
      fetchedAt: Date.now(),
    });
  } catch (err) {
    console.error('Overview read error:', err.message);
    return Response.json({ error: 'Could not load the overview' }, { status: 500 });
  }
}), PERMISSIONS.SUMMARY);
