// Every expense across projects, for the Money screen.
//
//   GET /api/money
//     → { expenses, projects, fetchedAt }
//
// Read-only. Each tab is read once (Projects, Project costs, Receipted expenses), never
// once per project: the service account has 60 Sheets reads a minute. Searching,
// filtering and totals are lib/money.mjs on the client.

import { sharedReads } from '@/lib/sheets';
import { listCosts } from '@/lib/costs';
import { listReceiptedExpenses } from '@/lib/expenses';
import { projectAddresses } from '@/lib/invoiceMatching';
import { expenseRows } from '@/lib/money.mjs';

// Page-load read: identical Sheets reads are shared with other page loads (lib/readCache.mjs)
export const GET = sharedReads(async () => {
  try {
    const [projects, costs, receipted] = await Promise.all([
      projectAddresses(),
      listCosts(),
      listReceiptedExpenses(),
    ]);

    return Response.json({
      expenses: expenseRows({ costs, receipted, projects }),
      projects,
      fetchedAt: Date.now(),
    });
  } catch (err) {
    console.error('Money read error:', err.message);
    return Response.json({ error: 'Could not load expenses' }, { status: 500 });
  }
});
