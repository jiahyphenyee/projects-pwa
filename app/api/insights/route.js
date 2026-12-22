// The Insights screen's figures, in one round trip.
//
//   GET /api/insights
//     → { services, propertyTypes, owed, winRate, ahead, vos, settings, xero: { error? | fetchedAt }, fetchedAt }
//
// Read-only. The same reads as /api/overview — each tab once (Projects, Project costs,
// Receipted expenses, Quotes, Quote lines, plus the matching inputs) and Xero once — never
// one read per project: the service account has 60 Sheets reads a minute. Wrapped in
// sharedReads(), so opening Overview and Insights together shares those reads.
//
// The sums are lib/insights.mjs, over lib/overview.mjs's per-project rows, so a job's
// figures match its Summary and the Overview. Xero failing never fails the screen: the
// figures that need it come back null, with `xero.error` saying why.

import { readTab, getConfig, sharedReads } from '@/lib/sheets';
import { projectsTab, PROJECT_COL } from '@/lib/projects';
import { listCosts } from '@/lib/costs';
import { listReceiptedExpenses } from '@/lib/expenses';
import { allProjectQuoteFigures, listAllQuotes, billedInvoiceIndex } from '@/lib/quotes';
import { loadMatching } from '@/lib/invoiceMatching';
import { todaySingapore } from '@/lib/dates';
import { DASHBOARD_SETTINGS, readSettings, assignDocuments, labelStages } from '@/lib/projectFigures.mjs';
import { overviewRows } from '@/lib/overview.mjs';
import {
  marginByService, marginByPropertyType, moneyOwedByAge, quoteWinRate, workAhead, variationOrders,
} from '@/lib/insights.mjs';
import { signedIn } from '@/lib/signIn.mjs';
import { PERMISSIONS } from '@/lib/roles.mjs';

const PROJECT_ID = /^(PRJ-|GEN-)/;
const COL = PROJECT_COL;

async function readProjects() {
  const tab  = await projectsTab();
  const rows = await readTab(tab, 'A:M', PROJECT_ID);
  return rows.map(({ row }) => ({
    code:         row[COL.code]         || '',
    address:      row[COL.address]      || '',
    clientName:   row[COL.clientName]   || '',
    status:       row[COL.status]       || '',
    closedDate:   row[COL.closedDate]   || '',
    propertyType: row[COL.propertyType] || '',
  }));
}

async function settings() {
  const entries = await Promise.all(
    Object.values(DASHBOARD_SETTINGS).map(async ({ key }) => [key, await getConfig(key)])
  );
  return readSettings(Object.fromEntries(entries));
}

/** Map project code → its matched Xero documents, as on the Overview: ambiguous ones nowhere. */
function docsByProject({ docs, projects, links, billed }) {
  const assigned = assignDocuments(docs, projects, { links, billed });
  const map = new Map();
  for (const doc of docs) {
    const { codes } = assigned.get(doc);
    if (codes.length !== 1) continue;
    if (!map.has(codes[0])) map.set(codes[0], []);
    map.get(codes[0]).push(doc);
  }
  for (const [code, list] of map) map.set(code, labelStages(list));
  return map;
}

// Page-load read: identical Sheets reads are shared with other page loads (lib/readCache.mjs)
export const GET = signedIn(sharedReads(async () => {
  try {
    // listAllQuotes() is the same Quotes read as allProjectQuoteFigures(), shared by sharedReads()
    // billedInvoiceIndex() is a Sheets record (the same reads loadMatching() makes, shared), read
    // on its own so "billed before the acceptance rule" does not depend on Xero being up
    const [projects, costs, receipted, quotes, allQuotes, billed, config, matching] = await Promise.all([
      readProjects(),
      listCosts(),
      listReceiptedExpenses(),
      allProjectQuoteFigures().catch(err => {
        console.error('Insights quotes error:', err.message);
        return new Map();
      }),
      listAllQuotes().catch(err => {
        console.error('Insights quote list error:', err.message);
        return null;
      }),
      billedInvoiceIndex().catch(err => {
        console.error('Insights billed index error:', err.message);
        return [];
      }),
      settings().catch(() => readSettings()),
      loadMatching().then(m => ({ ok: true, ...m })).catch(err => {
        console.error('Insights Xero error:', err.message);
        return { ok: false, error: 'Could not load Xero invoices' };
      }),
    ]);

    const today = todaySingapore();
    const docs = matching.ok ? matching.docs : null;
    const invoiceDocs = matching.ok ? docsByProject(matching) : null;
    const { rows } = overviewRows({ projects, costs, receipted, quotes, invoiceDocs, today, settings: config });

    return Response.json({
      services:      marginByService({ projects, costs, receipted, quotes, settings: config }),
      propertyTypes: marginByPropertyType(rows, config),
      owed:          moneyOwedByAge(docs, today, config),
      winRate:       allQuotes ? quoteWinRate(allQuotes, today) : null,
      ahead:         allQuotes ? workAhead({ quotes: allQuotes, rows, billed, docs, today }) : null,
      vos:           allQuotes ? variationOrders({ quotes: allQuotes, projects, docs }) : null,
      settings: config,
      xero: matching.ok ? { fetchedAt: matching.xeroFetchedAt } : { error: matching.error },
      fetchedAt: Date.now(),
    });
  } catch (err) {
    console.error('Insights read error:', err.message);
    return Response.json({ error: 'Could not load the insights' }, { status: 500 });
  }
}), PERMISSIONS.SUMMARY);
