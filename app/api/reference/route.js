// Dropdown sources, fetched in one call: client contacts and active categories.

import { sharedReads } from '@/lib/sheets';
import { listContacts, listCategories } from '@/lib/reference';
import { signedIn } from '@/lib/signIn.mjs';

// Page-load read: identical Sheets reads are shared with other page loads (lib/readCache.mjs)
export const GET = signedIn(sharedReads(async () => {
  try {
    const [contacts, all] = await Promise.all([listContacts(), listCategories()]);

    // Projects.client_id is a formula matching client_name against Contacts.company_name,
    // so the dropdown must offer company_name values verbatim or the lookup breaks.
    const clients = contacts
      .filter(c => c.types.includes('client') && c.companyName)
      .map(({ id, companyName, contactPerson }) => ({ id, companyName, contactPerson }))
      .sort((a, b) => a.companyName.localeCompare(b.companyName));

    const categories = all.filter(c => c.active).map(({ code, name }) => ({ code, name }));

    return Response.json({ clients, categories });

  } catch (err) {
    console.error('Reference read error:', err.message);
    return Response.json({ error: 'Could not load dropdowns' }, { status: 500 });
  }
}));
