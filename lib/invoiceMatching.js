// Everything needed to decide which project each Xero sales document belongs to, read in
// one parallel wave: the documents, every project's address, the manual links and this
// app's own billing record. The decision itself is pure, in lib/projectFigures.mjs.
//
// Matching needs every project, not just the one on screen: an address shared by two
// projects is only ambiguous because both are in the list.

import { listProjects } from '@/lib/projects';
import { billedInvoiceIndex } from '@/lib/quotes';
import { listSalesDocuments } from '@/lib/projectInvoices';
import { readXeroLinks } from '@/lib/xeroLinks';

/** Every project's code, address and client, for matching. */
export async function projectAddresses() {
  return (await listProjects()).map(({ code, address, clientName }) => ({ code, address, clientName }));
}

/**
 * { docs, creditNotesRead, xeroFetchedAt, projects, links, billed }.
 * The billing record failing to read is not fatal: matching falls back to links and
 * Reference, exactly as before this record was used, and says so in the server log.
 */
export async function loadMatching() {
  const [sales, projects, links, billed] = await Promise.all([
    listSalesDocuments(),
    projectAddresses(),
    readXeroLinks(),
    billedInvoiceIndex().catch(err => {
      console.error('Billed invoice index unreadable, matching by Reference only:', err.message);
      return [];
    }),
  ]);
  return {
    docs: sales.docs, creditNotesRead: sales.creditNotesRead, xeroFetchedAt: sales.fetchedAt,
    projects, links, billed,
  };
}
