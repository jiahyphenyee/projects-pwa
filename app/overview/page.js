'use client';

// The Overview: every project on one screen — headline tiles across the company, then an
// Ongoing table (cost against budget, with the status flag) and a Completed table
// (profit and margin). Each row opens that project's Summary. Admins only, like the
// Summary itself; everyone else is sent home.
//
// Figures come from /api/overview in one round trip and are the same arithmetic as each
// project's own screen (lib/overview.mjs over lib/projectFigures.mjs). The last good copy
// shows at once, labelled with its age, until the fresh one lands.

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/app/components/AppShell';
import Tag from '@/app/components/Tag';
import FilterChip from '@/app/components/FilterChip';
import StatTile from '@/app/components/dashboard/StatTile';
import Panel from '@/app/components/dashboard/Panel';
import { TileGrid, DashboardStack } from '@/app/components/dashboard/Grid';
import { scrollBox, table, th, td, firstCol, lastCol, rowRule } from '@/app/components/dashboard/table';
import { money, percent, FLAG_VARIANT } from '@/app/components/project/format';
import { useViewer } from '@/lib/useViewer';
import { PERMISSIONS } from '@/lib/roles.mjs';
import { FLAG_LABELS } from '@/lib/projectFigures.mjs';
import { dateKey } from '@/lib/overview.mjs';
import { readCache, writeCache, describeAge } from '@/lib/localCache';
import { color, font, radius, space } from '@/lib/theme';

const CACHE_KEY = 'overview:v1';

const banner = tone => ({
  margin: 0, padding: `${space.sm}px ${space.md}px`, borderRadius: radius.md, fontSize: font.size.xs,
  background: tone === 'danger' ? color.dangerLight : color.accentLight,
  color: tone === 'danger' ? color.danger : color.accent,
});

export default function OverviewPage() {
  const router = useRouter();
  const { can, ready } = useViewer();
  const allowed = ready && can(PERMISSIONS.SUMMARY);

  const [data, setData]     = useState(null);
  const [staleAt, setStale] = useState(null);
  const [error, setError]   = useState('');
  const [tab, setTab]       = useState('ongoing');

  useEffect(() => {
    if (ready && !allowed) router.replace('/home');
  }, [ready, allowed, router]);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    const cached = readCache(CACHE_KEY);
    if (cached) { setData(cached.data); setStale(describeAge(cached.cachedAt)); }

    fetch('/api/overview')
      .then(r => r.json())
      .then(json => {
        if (!live) return;
        if (json.error) { setError(json.error); return; }
        setData(json); setStale(null); setError('');
        writeCache(CACHE_KEY, json);
      })
      .catch(() => { if (live) setError('Could not load the overview'); });
    return () => { live = false; };
  }, [allowed]);

  const rows = data?.rows || [];
  const ongoing   = useMemo(() => rows.filter(r => !r.completed).sort(byAttention), [rows]);
  const completed = useMemo(() => rows.filter(r => r.completed).sort(byClosed), [rows]);
  const totals = data?.totals;
  const target = data?.settings?.targetMarginPct;

  const open = code => router.push(`/projects/${encodeURIComponent(code)}`);

  return (
    <AppShell title="Overview" subtitle="All projects" onBack={() => router.push('/home')} layout="dashboard">
      {!allowed && <p style={{ fontSize: font.size.sm, color: color.muted }}>Loading…</p>}

      {allowed && (
        <DashboardStack>
          {error && <p style={banner('danger')}>{error}</p>}
          {staleAt && !error && <p style={banner()}>Showing figures saved {staleAt}. Refreshing…</p>}
          {data?.xero?.error && <p style={banner('danger')}>{data.xero.error} — invoiced and outstanding are blank.</p>}
          {data?.timesheetLabour === 'unavailable' && (
            <p style={banner()}>Timesheet labour unavailable — costs, profit and margin leave it out.</p>
          )}

          <TileGrid>
            <StatTile label="Ongoing projects" value={totals ? String(totals.ongoingCount) : '…'}
              note={totals ? `${money(totals.quotedOngoing)} quoted` : null} />
            <StatTile label="Not yet invoiced" value={totals ? money(totals.notYetInvoiced) : '…'}
              note="Quoted on ongoing jobs, not yet billed" />
            <StatTile label="Outstanding" value={totals ? money(totals.outstanding) : '…'}
              note={totals ? `${totals.invoicesToChase} invoice${totals.invoicesToChase === 1 ? '' : 's'} to chase` : null} />
            <StatTile label="Average margin" value={totals ? percent(totals.averageMargin) : '…'}
              note={target !== undefined ? `Completed jobs · target ${target}%` : null}
              muted={totals?.averageMargin === null} />
            <StatTile label="Needs attention" value={totals ? String(totals.needsAttention) : '…'}
              note={totals ? `${totals.overBudget} over budget` : null} />
          </TileGrid>

          <Panel
            title={tab === 'ongoing' ? 'Ongoing' : 'Completed'}
            subtitle={tab === 'ongoing'
              ? `Budget is the quote less the ${target ?? 35}% target margin`
              : `Healthy is at or above the ${target ?? 35}% target margin`}
            controls={(
              <>
                <FilterChip selected={tab === 'ongoing'} onClick={() => setTab('ongoing')}>Ongoing · {ongoing.length}</FilterChip>
                <FilterChip selected={tab === 'completed'} onClick={() => setTab('completed')}>Completed · {completed.length}</FilterChip>
              </>
            )}
          >
            {!data && !error && <p style={{ margin: 0, fontSize: font.size.sm, color: color.muted }}>Loading…</p>}
            {data && tab === 'ongoing' && <OngoingTable rows={ongoing} onOpen={open} />}
            {data && tab === 'completed' && <CompletedTable rows={completed} onOpen={open} />}
          </Panel>
        </DashboardStack>
      )}
    </AppShell>
  );
}

// Most urgent first: over budget, then watch, then by budget used; jobs with no quote last
const FLAG_ORDER = { overBudget: 0, watch: 1, onTrack: 2 };
function byAttention(a, b) {
  const fa = a.flag ? FLAG_ORDER[a.flag] : 3;
  const fb = b.flag ? FLAG_ORDER[b.flag] : 3;
  return fa - fb || (b.budgetUsed ?? -1) - (a.budgetUsed ?? -1) || a.address.localeCompare(b.address);
}
// Latest closed first
function byClosed(a, b) {
  return dateKey(b.closedDate) - dateKey(a.closedDate) || a.address.localeCompare(b.address);
}

function ProjectCell({ row, onOpen }) {
  return (
    <td style={{ ...td, ...firstCol, whiteSpace: 'normal', minWidth: 200 }}>
      <button type="button" onClick={() => onOpen(row.code)} style={{
        background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
        fontFamily: font.stack, fontSize: font.size.sm, fontWeight: 600, color: color.primary,
      }}>{row.address || row.code}</button>
      <div style={{ fontSize: font.size.xs, color: color.subtle }}>
        {[row.propertyType, row.clientName, row.status === 'on-hold' ? 'On hold' : ''].filter(Boolean).join(' · ') || row.code}
      </div>
    </td>
  );
}

function Flag({ flag, fallback }) {
  if (!flag) return <span style={{ fontSize: font.size.xs, color: color.subtle }}>{fallback}</span>;
  return <Tag variant={FLAG_VARIANT[flag]}>{FLAG_LABELS[flag]}</Tag>;
}

function BudgetBar({ used, tone }) {
  if (used === null || used === undefined) return <span style={{ color: color.subtle }}>—</span>;
  const fill = tone === 'overBudget' ? color.danger : tone === 'watch' ? color.accent : color.primary;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: space.sm }}>
      <div style={{ width: 90, height: 8, background: color.border, borderRadius: 4, overflow: 'hidden' }}>
        <div style={{ width: `${Math.min(100, Math.round(used * 100))}%`, height: '100%', background: fill }} />
      </div>
      <span style={{ fontWeight: 500 }}>{percent(used)}</span>
    </div>
  );
}

function Empty({ children }) {
  return <p style={{ margin: 0, padding: space.md, fontSize: font.size.sm, color: color.muted }}>{children}</p>;
}

function OngoingTable({ rows, onOpen }) {
  if (!rows.length) return <Empty>No ongoing projects.</Empty>;
  return (
    <div style={scrollBox}>
      <table style={table}>
        <thead>
          <tr>
            <th style={{ ...th, ...firstCol }}>Project</th>
            <th style={th}>Quoted</th>
            <th style={th}>Cost to date</th>
            <th style={{ ...th, textAlign: 'left' }}>Budget used</th>
            <th style={th}>Invoiced</th>
            <th style={th}>Outstanding</th>
            <th style={{ ...th, ...lastCol, textAlign: 'left' }}>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.code} style={rowRule}>
              <ProjectCell row={r} onOpen={onOpen} />
              <td style={td}>{r.hasQuote ? money(r.quoted) : <span style={{ color: color.subtle }}>No quote</span>}</td>
              <td style={td}>{money(r.cost)}</td>
              <td style={{ ...td, textAlign: 'left' }}><BudgetBar used={r.budgetUsed} tone={r.flag} /></td>
              <td style={td}>{money(r.invoiced)}</td>
              <td style={td}>{money(r.outstanding)}</td>
              <td style={{ ...td, ...lastCol, textAlign: 'left' }}><Flag flag={r.flag} fallback="No quote" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CompletedTable({ rows, onOpen }) {
  if (!rows.length) return <Empty>No completed projects yet.</Empty>;
  const bucket = (r, key) => r.split?.buckets?.find(b => b.key === key)?.amount ?? 0;
  return (
    <div style={scrollBox}>
      <table style={table}>
        <thead>
          <tr>
            <th style={{ ...th, ...firstCol }}>Project</th>
            <th style={th}>Invoiced</th>
            <th style={th}>Materials</th>
            <th style={th}>Subcon</th>
            <th style={th}>Own labour</th>
            <th style={th}>Total cost</th>
            <th style={th}>Profit</th>
            <th style={th}>Margin</th>
            <th style={{ ...th, ...lastCol, textAlign: 'left' }}>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.code} style={rowRule}>
              <ProjectCell row={r} onOpen={onOpen} />
              <td style={td}>{money(r.invoiced)}</td>
              <td style={td}>{money(bucket(r, 'materials'))}</td>
              <td style={td}>{money(bucket(r, 'subcon'))}</td>
              <td style={td}>{money(bucket(r, 'ownLabour'))}</td>
              <td style={td}>{money(r.cost)}</td>
              <td style={{ ...td, fontWeight: 600 }}>{money(r.profit)}</td>
              <td style={td}>{percent(r.margin)}</td>
              <td style={{ ...td, ...lastCol, textAlign: 'left' }}><Flag flag={r.flag} fallback="No invoices" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
