// One run of the data layer, on whichever source DATA_SOURCE names: every read the app makes,
// then every write, then the reads again. Prints the results as JSON for dataSource.test.mjs,
// which runs it once on the fake Sheet and once on a test database and compares the two.
//
//   node --import ./tests/support/register.mjs tests/support/scenario.mjs

import { listProjects, createProject, updateProjectLockCode } from '@/lib/projects';
import { listContacts, listCategories, getConfig, dashboardSettings } from '@/lib/reference';
import { listCosts, createCost, setInvoiced, updateCost, deleteCost, setInvoicedForProject } from '@/lib/costs';
import { listReceiptedExpenses, findReceiptedExpense } from '@/lib/expenses';
import { readInvoicingMap, setExpenseInvoiced, setExpenseInvoicedForProject } from '@/lib/receiptedInvoicing';
import { readXeroLinks, setXeroLink } from '@/lib/xeroLinks';
import { listPriceHistory } from '@/lib/priceHistory';
import {
  loadQuote, listQuotes, saveQuote, setClientStatus, startIssueVersion, projectQuoteFigures, billedInvoiceIndex,
  readQuoteStages, readClaims, appendClaim, writeClaims,
} from '@/lib/quotes';
import { verifyPin } from '@/lib/pin';
import { flushAfter } from 'next/server';
import { LINK_ID } from './workbook.mjs';
import * as projectsRoute from '@/app/api/projects/route';
import * as referenceRoute from '@/app/api/reference/route';
import * as costsRoute from '@/app/api/costs/route';
import * as overviewRoute from '@/app/api/overview/route';
import * as moneyRoute from '@/app/api/money/route';
import * as dashboardRoute from '@/app/api/dashboard/route';
import * as authRoute from '@/app/api/auth/route';
import { signInCookie } from '@/lib/signIn.mjs';

// No Xero here: every screen must still answer, with its Xero part marked as failed
globalThis.fetch = async () => { throw new Error('no network in tests'); };

process.env.GOOGLE_PRIVATE_KEY ??= 'a test key';
const headers = { cookie: signInCookie({ name: 'Ann', role: 'admin' }) };
const get = async (route, url = 'http://test/') => (await route.GET(new Request(url, { headers }))).json();
const post = async (route, body) => {
  const res = await route.POST(new Request('http://test/', { method: 'POST', headers, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

const reads = async () => ({
  projects: await listProjects(),
  contacts: await listContacts(),
  categories: await listCategories(),
  costs: await listCosts(),
  receipted: await listReceiptedExpenses(),
  receiptedForProject: await listReceiptedExpenses('PRJ-001'),
  expense: await findReceiptedExpense('EXP-201'),
  invoicing: Object.fromEntries(await readInvoicingMap()),
  links: await readXeroLinks(),
  // Without ids: the database's sequence skips a number on each row a save updates in place
  history: (await listPriceHistory()).map(({ id, ...row }) => row),
  quotes: await listQuotes('PRJ-001'),
  quote: await loadQuote('Q-0001'),
  vo: await loadQuote('Q-0002'),
  figures: await projectQuoteFigures('PRJ-001'),
  billed: await billedInvoiceIndex(),
  stages: await readQuoteStages('Q-0001'),
  claims: await readClaims(),
  setting: await getConfig('TARGET_MARGIN_PCT'),
  settings: await dashboardSettings(),
  routes: {
    projects: await get(projectsRoute),
    reference: await get(referenceRoute),
    costs: await get(costsRoute, 'http://test/?project=PRJ-001'),
    overview: await get(overviewRoute),
    money: await get(moneyRoute),
    dashboard: await get(dashboardRoute, 'http://test/?project=PRJ-001'),
    signIn: await post(authRoute, { name: 'bob', pin: '5678' }),
    signInWrong: await post(authRoute, { name: 'Bob', pin: '9999' }),
    signInOthersPin: await post(authRoute, { name: 'Bob', pin: '1234' }),
    signInNoName: await post(authRoute, { pin: '5678' }),
  },
});

const out = { before: await reads(), writes: {} };
const w = out.writes;
w.pinRight = await verifyPin('Ann', '1234');
w.pinWrong = await verifyPin('Ann', '0000');
w.pinUnknownName = await verifyPin('Nobody', '1234');

w.projectDuplicate = await createProject({ displayAddress: '1 test road #01-01', clientName: '' });
w.projectUnknownClient = await createProject({ displayAddress: '3 Test Road', clientName: 'Nobody' });
w.project = await createProject({ displayAddress: '3 Test Road', clientName: 'acme design', startDate: '2026-11-01', lockCode: 'gate 1' });
w.lock = await updateProjectLockCode({ code: 'PRJ-001', lockCode: 'Lock: 2' });
w.lockMissing = await updateProjectLockCode({ code: 'PRJ-099', lockCode: 'x' });

w.costBad = await createCost({ projectCode: 'PRJ-001', costType: 'material', categoryCode: 'OLD', amount: 5 });
w.cost = await createCost({ projectCode: 'PRJ-001', displayAddress: '1 Test Road #01-01', date: '2026-11-02', costType: 'material', categoryCode: 'ELEC', description: 'wire', amount: '1,234.56', createdBy: 'Ann' });
w.tick = await setInvoiced('PC-0001', true, 'INV-261102-01');
w.untick = await setInvoiced('PC-0002', false);
w.edit = await updateCost('PC-0003', { date: '2026-10-07', costType: 'labour (external)', categoryCode: 'ELEC', description: 'helper, 2 days', amount: 333.33, quoteId: '' });
w.editMissing = await updateCost('PC-0099', { date: '2026-10-07', costType: 'material', categoryCode: 'ELEC', amount: 1 });
w.allTicked = await setInvoicedForProject('PRJ-002', true);
w.delete = await deleteCost('PC-0004');
w.deleteMissing = await deleteCost('PC-0004');

w.expenseTick = await setExpenseInvoiced('EXP-204', true, 'INV-261102-02');
w.expenseMissing = await setExpenseInvoiced('EXP-999', true);
w.expensesUntick = await setExpenseInvoicedForProject(['EXP-201', 'EXP-202'], false);

w.link = await setXeroLink({ xeroId: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee', xeroNumber: 'INV-2', projectCode: 'PRJ-002', by: 'Bob' });
w.unlink = await setXeroLink({ xeroId: LINK_ID, projectCode: '', by: 'Bob' });

w.save = await saveQuote({
  id: 'Q-0001', projectCode: 'PRJ-001', propertyType: 'HDB', user: 'Ann', title: 'Main works', trade: 'PLMB', showUnit: true,
  lines: [
    { id: 'Q-0001-L1', kind: 'item', description: 'wall', service: 'PLMB', qty: 1, unit: 'lot', unitPrice: 600 },
    { kind: 'item', description: 'floor', service: 'PLMB', qty: 91.5, unit: 'sqft', unitPrice: 6.55 },
    { kind: 'item', description: 'skirting', service: 'PLMB', qty: 2.123456, unit: 'ft run', unitPrice: 3 },
  ],
  stages: [
    { id: 'ST-0001', name: 'Deposit', sharePct: 50 },
    { name: 'Halfway', sharePct: 20.123456 },
    { id: 'ST-0002', name: 'Final payment (balance)', isFinal: true },
  ],
});
w.newVo = await saveQuote({
  projectCode: 'PRJ-001', kind: 'vo', parentQuoteId: 'Q-0001', propertyType: 'HDB', user: 'Bob', voReason: 'omitted',
  lines: [{ kind: 'item', description: 'no skirting', service: 'PLMB', qty: 1, unitPrice: -40 }],
});
w.newQuote = await saveQuote({
  projectCode: 'PRJ-002', user: 'Bob', title: 'Aircon', trade: 'ELEC',
  lines: [{ kind: 'title', description: 'Living' }, { kind: 'item', description: 'unit', service: 'ELEC', qty: 2, unitPrice: 1000 }],
});
w.saveLocked = await saveQuote({ id: 'Q-0001', projectCode: 'PRJ-002', lines: [{ kind: 'item', description: 'x', unitPrice: 1 }] });
await flushAfter();

w.client = await setClientStatus({ quoteId: 'Q-0002', status: 'accepted', date: '2026-11-03' });
w.version = await startIssueVersion('Q-0001', 1);
w.versionStale = await startIssueVersion('Q-0001', 1);
w.claim = await appendClaim({ quoteId: 'Q-0001', pctDone: 40, contractSum: 1199.33, grossToDate: 479.73, billedBefore: 300, mainAmount: 179.73, voIds: [], voAmount: 0, total: 179.73, xeroSyncStatus: 'sending:abc', xeroInvoiceNumber: 'INV-261103-01', createdBy: 'Ann' });
await writeClaims([{ ...w.claim, xeroSyncStatus: 'cancelled', xeroInvoiceNumber: '' }]);

out.after = await reads();
process.stdout.write(JSON.stringify(out));
const { closeDatabase } = await import('@/lib/database.mjs');
await closeDatabase();
