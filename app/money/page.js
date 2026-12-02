'use client';

// Money: every expense and every Xero sales invoice across projects, on one screen, with
// one search box over both and a few filters. Admins only, like the project Summary.
// Read-only: a row opens where it is fixed (the receipt, the project's Costs screen, the
// project's Invoices screen), never edits in place.
//
// Data comes from /api/money in one round trip; searching, filtering, invoice ages and
// every total are lib/money.mjs on the client, so the last good copy still works offline
// and ages correctly. It shows at once, labelled with its age, until the fresh one lands.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import AppShell from '@/app/components/AppShell';
import Tag from '@/app/components/Tag';
import FilterChip from '@/app/components/FilterChip';
import StatTile from '@/app/components/dashboard/StatTile';
import Panel from '@/app/components/dashboard/Panel';
import { TileGrid, DashboardStack } from '@/app/components/dashboard/Grid';
import { scrollBox, table, th, td, firstCol, lastCol, rowRule } from '@/app/components/dashboard/table';
import ReceiptSheet from '@/app/components/money/ReceiptSheet';
import { money, INVOICE_STATE } from '@/app/components/project/format';
import { useViewer } from '@/lib/useViewer';
import { PERMISSIONS } from '@/lib/roles.mjs';
import { readCache, writeCache, describeAge } from '@/lib/localCache';
import { formatIsoDate, todaySingapore } from '@/lib/dates';
import { readSettings } from '@/lib/projectFigures.mjs';
import {
  withAges, needsAssigning, filterExpenses, filterInvoices, expenseTotal, invoiceTotals,
  headline, monthsOf, NO_PROJECT,
} from '@/lib/money.mjs';
import { color, font, input, radius, space } from '@/lib/theme';

const CACHE_KEY = 'money:v1';
const ASSIGN_LIMIT = 25;
const ROW_LIMIT = 200;

const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5L6 6.5L11 1.5' stroke='%236B7280' stroke-width='1.75' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;
const select = {
  ...input, appearance: 'none', WebkitAppearance: 'none',
  backgroundImage: CHEVRON, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 14px center',
  paddingRight: 36,
};

const banner = tone => ({
  margin: 0, padding: `${space.sm}px ${space.md}px`, borderRadius: radius.md, fontSize: font.size.xs,
  background: tone === 'danger' ? color.dangerLight : color.accentLight,
  color: tone === 'danger' ? color.danger : color.accent,
});
const muted = { color: color.subtle };
const meta = { fontSize: font.size.xs, color: color.subtle, whiteSpace: 'normal' };
const linkButton = {
  background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
  fontFamily: font.stack, fontSize: font.size.sm, fontWeight: 600, color: color.primary,
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const monthLabel = ym => {
  const [y, m] = ym.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
};

export default function MoneyPage() {
  const router = useRouter();
  const { can, ready } = useViewer();
  const allowed = ready && can(PERMISSIONS.SUMMARY);

  const [data, setData]     = useState(null);
  const [staleAt, setStale] = useState(null);
  const [error, setError]   = useState('');
  const [tab, setTab]       = useState('expenses');
  const [query, setQuery]   = useState('');
  const [project, setProject]   = useState('');
  const [category, setCategory] = useState('');
  const [paid, setPaid]     = useState('');
  const [month, setMonth]   = useState('');
  const [receipt, setReceipt] = useState(null);

  useEffect(() => {
    if (ready && !allowed) router.replace('/home');
  }, [ready, allowed, router]);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    const cached = readCache(CACHE_KEY);
    if (cached) { setData(cached.data); setStale(describeAge(cached.cachedAt)); }

    fetch('/api/money')
      .then(r => r.json())
      .then(json => {
        if (!live) return;
        if (json.error) { setError(json.error); return; }
        setData(json); setStale(null); setError('');
        writeCache(CACHE_KEY, json);
      })
      .catch(() => { if (live) setError('Could not load expenses and invoices'); });
    return () => { live = false; };
  }, [allowed]);

  const expenses = useMemo(() => data?.expenses || [], [data]);
  const invoices = useMemo(
    () => withAges(data?.invoices || [], todaySingapore(), data?.settings || readSettings()),
    [data],
  );

  const shownExpenses = useMemo(() => filterExpenses(expenses, { query, project, category, month }), [expenses, query, project, category, month]);
  const shownInvoices = useMemo(() => filterInvoices(invoices, { query, project, paid, month }), [invoices, query, project, paid, month]);
  const toAssign = useMemo(() => expenses.filter(needsAssigning), [expenses]);
  const tiles = useMemo(() => headline({ expenses, invoices, expensesInView: shownExpenses }), [expenses, invoices, shownExpenses]);

  const projects = useMemo(
    () => [...(data?.projects || [])].sort((a, b) => (a.address || a.code).localeCompare(b.address || b.code)),
    [data],
  );
  const categories = useMemo(() => [...new Set(expenses.map(r => r.categoryCode).filter(Boolean))].sort(), [expenses]);
  const months = useMemo(() => monthsOf(expenses, invoices), [expenses, invoices]);

  const openExpense = useCallback(row => {
    if (row.receipted) setReceipt(row);
    else if (row.projectCode) router.push(`/projects/${encodeURIComponent(row.projectCode)}/costs`);
  }, [router]);

  const filtered = query.trim() || project || month || (tab === 'expenses' ? category : paid);
  const clear = () => { setQuery(''); setProject(''); setCategory(''); setPaid(''); setMonth(''); };
  const chase = data?.settings?.chaseAfterDays;
  const xeroDown = !!data?.xero?.error;

  return (
    <AppShell title="Money" subtitle="Every expense and invoice" onBack={() => router.push('/home')} layout="dashboard">
      {!allowed && <p style={{ fontSize: font.size.sm, color: color.muted }}>Loading…</p>}

      {allowed && (
        <DashboardStack>
          {error && <p style={banner('danger')}>{error}</p>}
          {staleAt && !error && <p style={banner()}>Showing figures saved {staleAt}. Refreshing…</p>}
          {data?.xero?.error && <p style={banner('danger')}>{data.xero.error} — only expenses are shown.</p>}

          <TileGrid>
            <StatTile label="Expenses in view" value={data ? money(tiles.inView.amount) : '…'}
              note={data ? `${plural(tiles.inView.count, 'expense')}${filtered ? ' · filtered' : ''}` : null} />
            <StatTile label="Needs assigning" value={data ? String(tiles.toAssign.count) : '…'}
              note={data ? `${money(tiles.toAssign.amount)} with no project or category` : null} />
            {/* Xero down: the invoice tiles show a dash, never a misleading $0 */}
            <StatTile label="Unpaid invoices" value={!data ? '…' : xeroDown ? '—' : money(tiles.unpaid.amount)}
              note={data && !xeroDown ? plural(tiles.unpaid.count, 'invoice') : null} muted={xeroDown} />
            <StatTile label="To chase" value={!data ? '…' : xeroDown ? '—' : money(tiles.toChase.amount)}
              note={data && !xeroDown ? `${plural(tiles.toChase.count, 'invoice')} over ${chase ?? 30} days` : null} muted={xeroDown} />
          </TileGrid>

          {data && toAssign.length > 0 && (
            <Panel title={`Needs assigning · ${toAssign.length}`}
              subtitle="No project, or a job's expense with no category (GEN-000 overheads need none). Fix receipted ones in the expense app, the rest on their project's Costs screen.">
              <ExpenseTable rows={toAssign.slice(0, ASSIGN_LIMIT)} onOpen={openExpense} />
              {toAssign.length > ASSIGN_LIMIT && (
                <p style={{ ...meta, margin: `${space.sm}px 0 0` }}>
                  {toAssign.length - ASSIGN_LIMIT} more — pick &ldquo;No project&rdquo; in the Expenses filter to see them.
                </p>
              )}
            </Panel>
          )}

          <Panel
            title={tab === 'expenses' ? 'Expenses' : 'Xero invoices'}
            subtitle={tab === 'expenses'
              ? 'Project costs and receipted expenses, every project. Rejected claims are left out.'
              : 'Sales invoices and credit notes. Drafts are listed, never counted.'}
            controls={(
              <>
                <FilterChip selected={tab === 'expenses'} onClick={() => setTab('expenses')}>Expenses · {expenses.length}</FilterChip>
                <FilterChip selected={tab === 'invoices'} onClick={() => setTab('invoices')}>Invoices · {invoices.length}</FilterChip>
              </>
            )}
          >
            <div style={{
              display: 'grid', gap: space.sm, marginBottom: space.md,
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))',
            }}>
              <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                placeholder="Search amount, payee, invoice no., address…" aria-label="Search expenses and invoices"
                style={{ ...input, gridColumn: '1 / -1' }} />
              <select value={project} onChange={e => setProject(e.target.value)} aria-label="Project" style={select}>
                <option value="">All projects</option>
                <option value={NO_PROJECT}>No project</option>
                {projects.map(p => <option key={p.code} value={p.code}>{p.address || p.code}</option>)}
              </select>
              {tab === 'expenses' ? (
                <select value={category} onChange={e => setCategory(e.target.value)} aria-label="Category" style={select}>
                  <option value="">All categories</option>
                  {categories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              ) : (
                <select value={paid} onChange={e => setPaid(e.target.value)} aria-label="Paid or unpaid" style={select}>
                  <option value="">Paid and unpaid</option>
                  <option value="unpaid">Unpaid</option>
                  <option value="paid">Paid</option>
                </select>
              )}
              <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Month" style={select}>
                <option value="">All months</option>
                {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
              </select>
            </div>

            {data && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: space.md, marginBottom: space.sm, fontSize: font.size.sm }}>
                {tab === 'expenses'
                  ? <span><strong>{plural(shownExpenses.length, 'expense')}</strong> · {money(expenseTotal(shownExpenses))}</span>
                  : <InvoiceCount rows={shownInvoices} />}
                {filtered && <button type="button" onClick={clear} style={{ ...linkButton, fontSize: font.size.xs }}>Clear search and filters</button>}
              </div>
            )}

            {!data && !error && <p style={{ margin: 0, fontSize: font.size.sm, color: color.muted }}>Loading…</p>}
            {data && tab === 'expenses' && <ExpenseTable rows={shownExpenses} onOpen={openExpense} limit={ROW_LIMIT} />}
            {data && tab === 'invoices' && (data.xero?.error
              ? <Empty>Xero invoices could not be loaded.</Empty>
              : <InvoiceTable rows={shownInvoices} limit={ROW_LIMIT} />)}
          </Panel>
        </DashboardStack>
      )}

      {receipt && <ReceiptSheet row={receipt} onClose={() => setReceipt(null)} />}
    </AppShell>
  );
}

function InvoiceCount({ rows }) {
  const t = invoiceTotals(rows);
  return <span><strong>{plural(rows.length, 'document')}</strong> · {money(t.total)} invoiced · {money(t.due)} unpaid</span>;
}

function Empty({ children }) {
  return <p style={{ margin: 0, padding: `${space.md}px 0`, fontSize: font.size.sm, color: color.muted }}>{children}</p>;
}

function More({ shown, total }) {
  if (total <= shown) return null;
  return <p style={{ ...meta, margin: `${space.sm}px 0 0` }}>Showing the newest {shown} of {total}. Search or filter to narrow them down.</p>;
}

function ProjectText({ row }) {
  if (!row.projectCode) return <Tag variant="notInvoiced">No project</Tag>;
  return (
    <>
      <Link href={`/projects/${encodeURIComponent(row.projectCode)}`} style={{ color: color.text, textDecoration: 'none' }}>{row.address || row.projectCode}</Link>
      <div style={meta}>{row.projectCode}</div>
    </>
  );
}

function ExpenseTable({ rows, onOpen, limit = rows.length }) {
  if (!rows.length) return <Empty>No expenses match.</Empty>;
  const shown = rows.slice(0, limit);
  return (
    <>
      <div style={scrollBox}>
        <table style={table}>
          <thead>
            <tr>
              <th style={{ ...th, ...firstCol }}>Date</th>
              <th style={{ ...th, textAlign: 'left' }}>Expense</th>
              <th style={{ ...th, textAlign: 'left' }}>Project</th>
              <th style={{ ...th, textAlign: 'left' }}>Category</th>
              <th style={{ ...th, ...lastCol }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.id} style={rowRule}>
                <td style={{ ...td, ...firstCol }}>{formatIsoDate(r.date) || '—'}</td>
                <td style={{ ...td, textAlign: 'left', whiteSpace: 'normal', minWidth: 200 }}>
                  {r.receipted || r.projectCode
                    ? <button type="button" onClick={() => onOpen(r)} style={linkButton}>{r.description || r.id}</button>
                    : <span style={{ fontWeight: 600 }}>{r.description || r.id}</span>}
                  <div style={meta}>
                    {[r.receipted ? 'Receipted' : '', r.payee, r.submittedBy && `by ${r.submittedBy}`, r.status === 'pending' ? 'pending review' : ''].filter(Boolean).join(' · ')}
                  </div>
                </td>
                <td style={{ ...td, textAlign: 'left', whiteSpace: 'normal', minWidth: 160 }}><ProjectText row={r} /></td>
                <td style={{ ...td, textAlign: 'left' }}>
                  {r.categoryCode ? <Tag>{r.categoryCode}</Tag> : <span style={muted}>—</span>}
                </td>
                <td style={{ ...td, ...lastCol, fontWeight: 600 }}>{money(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <More shown={shown.length} total={rows.length} />
    </>
  );
}

function InvoiceTable({ rows, limit }) {
  if (!rows.length) return <Empty>No invoices match.</Empty>;
  const shown = rows.slice(0, limit);
  return (
    <>
      <div style={scrollBox}>
        <table style={table}>
          <thead>
            <tr>
              <th style={{ ...th, ...firstCol }}>Date</th>
              <th style={{ ...th, textAlign: 'left' }}>Invoice</th>
              <th style={{ ...th, textAlign: 'left' }}>Project</th>
              <th style={th}>Total</th>
              <th style={th}>Due</th>
              <th style={{ ...th, ...lastCol, textAlign: 'left' }}>State</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(r => {
              const state = INVOICE_STATE[r.state] || INVOICE_STATE.unpaid;
              return (
                <tr key={r.id} style={{ ...rowRule, ...(r.draft ? { color: color.subtle } : {}) }}>
                  <td style={{ ...td, ...firstCol }}>{formatIsoDate(r.date) || '—'}</td>
                  <td style={{ ...td, textAlign: 'left', whiteSpace: 'normal', minWidth: 150 }}>
                    {r.kind === 'invoice'
                      ? <a href={`/api/invoices/pdf?id=${encodeURIComponent(r.id)}`} style={{ ...linkButton, textDecoration: 'none' }} aria-label={`Download ${r.number} as PDF`}>{r.number || '—'}</a>
                      : <span style={{ fontWeight: 600 }}>{r.number || '—'}</span>}
                    <div style={meta}>{[r.contact, r.reference && r.reference !== r.address ? `Ref: ${r.reference}` : ''].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td style={{ ...td, textAlign: 'left', whiteSpace: 'normal', minWidth: 170 }}>
                    {r.projectCode ? <ProjectText row={r} /> : <Unassigned row={r} />}
                  </td>
                  <td style={td}>{r.kind === 'credit' ? money(-r.total) : money(r.total)}</td>
                  <td style={td}>{r.kind === 'invoice' && !r.draft ? money(r.due) : <span style={muted}>—</span>}</td>
                  <td style={{ ...td, ...lastCol, textAlign: 'left' }}>
                    <Tag variant={state.variant}>{state.label}</Tag>
                    {r.ageDays !== null && r.ageDays !== undefined && <span style={{ ...meta, marginLeft: space.xs }}>{r.ageDays} d</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <More shown={shown.length} total={rows.length} />
    </>
  );
}

// An invoice no single project claims. Linking is done on a project's Invoices screen;
// when its Reference fits several projects, each of those is offered.
function Unassigned({ row }) {
  return (
    <>
      <Tag variant="notInvoiced">Unassigned</Tag>
      <div style={meta}>
        {row.candidates?.length
          ? <>Link on {row.candidates.map((c, i) => (
              <span key={c}>{i ? ' or ' : ''}<Link href={`/projects/${encodeURIComponent(c)}/invoices`} style={{ color: color.primary }}>{c}</Link></span>
            ))}</>
          : 'Link it from its project’s Invoices screen'}
      </div>
    </>
  );
}
