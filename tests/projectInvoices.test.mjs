// lib/projectInvoices.js as its callers get it: the Xero list is answered by a stub (no
// network), so these tests run the real mapping. They pin every field the existing
// callers read, so adding `paidDate` can be shown to have changed nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Xero's answer, per endpoint. `pages()` yields one page, as the real client does for a short list.
const xero = { Invoices: [], CreditNotes: [] };
globalThis.__xeroStub = {
  getXero: () => ({ async *pages(path, key) { yield xero[key]; } }),
};

// Resolve '@/lib/xero' to the stub and every other '@/…' to the repo; .js files are ES modules.
const root = new URL('../', import.meta.url);
const STUB = 'data:text/javascript,export const getXero = (...a) => globalThis.__xeroStub.getXero(...a);';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/xero') return { url: STUB, shortCircuit: true };
    if (specifier.startsWith('@/')) return next(new URL(`${specifier.slice(2)}.js`, root).href, context);
    return next(specifier, context);
  },
  load(url, context, next) {
    const mine = url.startsWith(root.href) && url.endsWith('.js');
    return next(url, mine ? { ...context, format: 'module' } : context);
  },
});
const { listSalesDocuments } = await import('../lib/projectInvoices.js');

const PAID_INVOICE = {
  InvoiceID: 'inv-1', InvoiceNumber: 'INV-261101-01', Reference: 'Blk 123 Tampines St 1 #05-67',
  Contact: { Name: 'Tan' }, Status: 'PAID',
  Date: '/Date(1761955200000+0000)/',            // 2025-11-01
  DueDate: '/Date(1763164800000+0000)/',         // 2025-11-15
  FullyPaidOnDate: '/Date(1763856000000+0000)/', // 2025-11-23
  Total: 1200.5, AmountDue: 0,
};
const OPEN_INVOICE = {
  InvoiceID: 'inv-2', InvoiceNumber: 'INV-261201-01', Reference: '', Contact: { Name: 'Lim' }, Status: 'AUTHORISED',
  DateString: '2026-12-01T00:00:00', DueDateString: '2026-12-15T00:00:00', Date: '/Date(1764547200000+0000)/',
  Total: 500, AmountDue: 500,
};
const CREDIT = {
  CreditNoteID: 'cn-1', CreditNoteNumber: 'CN-0001', Reference: 'Blk 123', Contact: { Name: 'Tan' }, Status: 'PAID',
  Date: '/Date(1762041600000+0000)/', Total: 100, RemainingCredit: 0, FullyPaidOnDate: '/Date(1762041600000+0000)/',
};

xero.Invoices = [PAID_INVOICE, OPEN_INVOICE];
xero.CreditNotes = [CREDIT];
const { docs, creditNotesRead } = await listSalesDocuments({ fresh: true });

test('every field the existing callers read is exactly as before', () => {
  // The invoice and credit note records as they were before paidDate (Overview, Money,
  // Summary, Invoices screen, live billed amounts, Insights, PDF download).
  const before = ({ paidDate, ...rest }) => rest;
  assert.equal(creditNotesRead, true);
  assert.deepEqual(before(docs[0]), {
    kind: 'invoice', id: 'inv-1', number: 'INV-261101-01', reference: 'Blk 123 Tampines St 1 #05-67',
    contact: 'Tan', status: 'PAID', date: '2025-11-01', dueDate: '2025-11-15', total: 1200.5, due: 0,
  });
  assert.deepEqual(before(docs[1]), {
    kind: 'invoice', id: 'inv-2', number: 'INV-261201-01', reference: '',
    contact: 'Lim', status: 'AUTHORISED', date: '2026-12-01', dueDate: '2026-12-15', total: 500, due: 500,
  });
  assert.deepEqual(docs[2], {
    kind: 'credit', id: 'cn-1', number: 'CN-0001', reference: 'Blk 123',
    contact: 'Tan', status: 'PAID', date: '2025-11-02', dueDate: '', total: 100, due: 0,
  });
});

test('invoices gain one field, paidDate; credit notes gain none', () => {
  assert.deepEqual(Object.keys(docs[0]),
    ['kind', 'id', 'number', 'reference', 'contact', 'status', 'date', 'dueDate', 'total', 'due', 'paidDate']);
  assert.deepEqual(Object.keys(docs[1]), Object.keys(docs[0]));
  assert.equal('paidDate' in docs[2], false);
});

test('paidDate is read from the /Date(…)/ form like the other dates, blank until fully paid', () => {
  assert.equal(docs[0].paidDate, '2025-11-23');
  assert.equal(docs[1].paidDate, '');
});
