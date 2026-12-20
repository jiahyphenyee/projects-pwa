// Xero for tests: a fetch stand-in holding sales invoices in memory, with the behaviour billing
// relies on: an Idempotency-Key repeated returns the first invoice, a number already used is
// refused with Xero's own message, and a refresh token works once.

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export function fakeXero({ contactId = 'xc-1', refreshToken = 'ref-1' } = {}) {
  const state = { invoices: [], posts: 0, exchanges: 0, refreshToken };
  const byKey = new Map();
  globalThis.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const u = new URL(url);
    if (u.hostname === 'identity.xero.com') {
      const given = new URLSearchParams(body).get('refresh_token');
      if (given !== state.refreshToken) return json({ error: 'invalid_grant' }, 400);
      state.exchanges += 1;
      state.refreshToken = `ref-${state.exchanges + 1}`;
      return json({ access_token: `acc-${state.exchanges + 1}`, refresh_token: state.refreshToken, expires_in: 1800 });
    }
    const path = u.pathname.replace('/api.xro/2.0', '');
    if (path.startsWith('/Contacts/')) {
      return json({ Contacts: decodeURIComponent(path.split('/')[2]) === contactId ? [{ ContactID: contactId, Name: 'Acme Design', ContactStatus: 'ACTIVE' }] : [] });
    }
    if (path === '/CreditNotes') return json({ CreditNotes: [] });
    if (path === '/Invoices' && method === 'GET') {
      const where = u.searchParams.get('where') || '';
      const exact = /InvoiceNumber=="([^"]+)"/.exec(where)?.[1];
      const prefix = /StartsWith\("([^"]+)"\)/.exec(where)?.[1];
      const page = Number(u.searchParams.get('page') || 1);
      const hits = state.invoices.filter(i => (!exact || i.InvoiceNumber === exact) && (!prefix || i.InvoiceNumber.startsWith(prefix)));
      return json({ Invoices: page === 1 ? hits : [] });
    }
    if (path === '/Invoices' && method === 'POST') {
      const key = headers['Idempotency-Key'];
      if (key && byKey.has(key)) return json({ Invoices: [byKey.get(key)] });
      const inv = JSON.parse(body).Invoices[0];
      if (state.invoices.some(i => i.InvoiceNumber === inv.InvoiceNumber)) {
        return json({ Elements: [{ ValidationErrors: [{ Message: 'Invoice # must be unique.' }] }] }, 400);
      }
      state.posts += 1;
      const total = inv.LineItems.reduce((s, l) => s + Math.round(l.Quantity * l.UnitAmount * 100), 0) / 100;
      const made = { ...inv, InvoiceID: `00000000-0000-4000-8000-${String(state.posts).padStart(12, '0')}`, Total: total, AmountDue: total, Contact: { ContactID: contactId, Name: 'Acme Design' } };
      state.invoices.push(made);
      if (key) byKey.set(key, made);
      return json({ Invoices: [made] });
    }
    if (/^\/Invoices\/[^/]+\/Attachments\//.test(path)) return json({});
    if (path.startsWith('/Invoices/')) return json({ Invoices: state.invoices.filter(i => i.InvoiceID === decodeURIComponent(path.split('/')[2])) });
    return json({ Message: `fake Xero has no ${method} ${path}` }, 404);
  };
  return state;
}
