'use client';

// Insights: where the margin is, across completed jobs — by service (quoted against cost)
// and by property type (invoiced against cost). Admins only, like the Overview; everyone
// else is sent home. Read-only: a dashboard, with no action on it.
//
// Figures come from /api/insights in one round trip, on the same per-project arithmetic as
// the Summary and the Overview. The last good copy shows at once, labelled with its age,
// until the fresh one lands.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/app/components/AppShell';
import Tag from '@/app/components/Tag';
import Panel from '@/app/components/dashboard/Panel';
import { DashboardStack } from '@/app/components/dashboard/Grid';
import { scrollBox, table, th, td, firstCol, lastCol, rowRule } from '@/app/components/dashboard/table';
import { money, percent } from '@/app/components/project/format';
import { useViewer } from '@/lib/useViewer';
import { PERMISSIONS } from '@/lib/roles.mjs';
import { readCache, writeCache, describeAge } from '@/lib/localCache';
import { color, font, radius, space } from '@/lib/theme';

const CACHE_KEY = 'insights:v1';

const banner = tone => ({
  margin: 0, padding: `${space.sm}px ${space.md}px`, borderRadius: radius.md, fontSize: font.size.xs,
  background: tone === 'danger' ? color.dangerLight : color.accentLight,
  color: tone === 'danger' ? color.danger : color.accent,
});

const quiet = { margin: 0, fontSize: font.size.sm, color: color.muted };

export default function InsightsPage() {
  const router = useRouter();
  const { can, ready } = useViewer();
  const allowed = ready && can(PERMISSIONS.SUMMARY);

  const [data, setData]     = useState(null);
  const [staleAt, setStale] = useState(null);
  const [error, setError]   = useState('');

  useEffect(() => {
    if (ready && !allowed) router.replace('/home');
  }, [ready, allowed, router]);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    const cached = readCache(CACHE_KEY);
    if (cached) { setData(cached.data); setStale(describeAge(cached.cachedAt)); }

    fetch('/api/insights')
      .then(r => r.json())
      .then(json => {
        if (!live) return;
        if (json.error) { setError(json.error); return; }
        setData(json); setStale(null); setError('');
        writeCache(CACHE_KEY, json);
      })
      .catch(() => { if (live) setError('Could not load the insights'); });
    return () => { live = false; };
  }, [allowed]);

  const target = data?.settings?.targetMarginPct ?? 35;

  return (
    <AppShell title="Insights" subtitle="Across all jobs" onBack={() => router.push('/home')} layout="dashboard">
      {!allowed && <p style={quiet}>Loading…</p>}

      {allowed && (
        <DashboardStack>
          {error && <p style={banner('danger')}>{error}</p>}
          {staleAt && !error && <p style={banner()}>Showing figures saved {staleAt}. Refreshing…</p>}
          {data?.xero?.error && <p style={banner('danger')}>{data.xero.error} — figures that need Xero are blank.</p>}
          {!data && !error && <p style={quiet}>Loading…</p>}

          {data && (
            <Panel title="Margin by service"
              subtitle={`Completed jobs · quoted against cost for each service · target ${target}%`}>
              <ServiceBars services={data.services} target={target} />
            </Panel>
          )}

          {data && (
            <Panel title="Margin by property type"
              subtitle={`Completed jobs · profit over what was invoiced · target ${target}%`}>
              <PropertyTypeTable rows={data.propertyTypes} />
            </Panel>
          )}
        </DashboardStack>
      )}
    </AppShell>
  );
}

function MarginTag({ margin, belowTarget }) {
  if (margin !== null && margin < 0) return <Tag variant="danger">Loss</Tag>;
  if (belowTarget) return <Tag variant="notInvoiced">Below target</Tag>;
  return null;
}

// One row per service: a bar for its margin with a mark at the target, the figures under it
function ServiceBars({ services, target }) {
  if (!services?.rows?.length) return <p style={quiet}>No completed jobs with a quote yet.</p>;
  return (
    <div style={{ display: 'grid', gap: space.md }}>
      {services.rows.map(r => {
        const fill = r.margin === null ? 0 : Math.max(0, Math.min(1, r.margin));
        const tone = r.margin !== null && r.margin < 0 ? color.danger : r.belowTarget ? color.accent : color.primary;
        return (
          <div key={r.code || 'none'} style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
              <span style={{ fontSize: font.size.sm, fontWeight: 600, color: color.text }}>{r.code || 'No service'}</span>
              <MarginTag margin={r.margin} belowTarget={r.belowTarget} />
              <span style={{ marginLeft: 'auto', fontSize: font.size.sm, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                {r.margin === null ? 'No quoted revenue' : percent(r.margin)}
              </span>
            </div>
            <div style={{ position: 'relative', height: 8, marginTop: 4, background: color.border, borderRadius: 4 }}>
              <div style={{ width: `${Math.round(fill * 100)}%`, height: '100%', background: tone, borderRadius: 4 }} />
              <div title={`Target ${target}%`} style={{
                position: 'absolute', top: -3, bottom: -3, left: `${Math.min(100, target)}%`, width: 2, background: color.text,
              }} />
            </div>
            <div style={{ fontSize: font.size.xs, color: color.subtle, marginTop: 4 }}>
              Quoted {money(r.quoted)} · cost {money(r.cost)} · {r.jobs} job{r.jobs === 1 ? '' : 's'}
            </div>
          </div>
        );
      })}
      {services.jobsWithoutQuote > 0 && (
        <p style={{ ...quiet, fontSize: font.size.xs }}>
          {services.jobsWithoutQuote} completed job{services.jobsWithoutQuote === 1 ? ' has' : 's have'} no quote, so no revenue by service, and {services.jobsWithoutQuote === 1 ? 'is' : 'are'} left out.
        </p>
      )}
    </div>
  );
}

function PropertyTypeTable({ rows }) {
  if (!rows?.length) return <p style={quiet}>No completed jobs yet.</p>;
  return (
    <div style={scrollBox}>
      <table style={table}>
        <thead>
          <tr>
            <th style={{ ...th, ...firstCol }}>Property type</th>
            <th style={th}>Jobs</th>
            <th style={th}>Invoiced</th>
            <th style={th}>Profit</th>
            <th style={th}>Margin</th>
            <th style={{ ...th, ...lastCol, textAlign: 'left' }} aria-label="Status" />
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.label} style={rowRule}>
              <td style={{ ...td, ...firstCol, fontWeight: 600 }}>{r.label}</td>
              <td style={td}>{r.jobs}</td>
              <td style={td}>{money(r.invoiced)}</td>
              <td style={td}>{money(r.profit)}</td>
              <td style={{ ...td, fontWeight: 600 }}>{percent(r.margin)}</td>
              <td style={{ ...td, ...lastCol, textAlign: 'left' }}><MarginTag margin={r.margin} belowTarget={r.belowTarget} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
