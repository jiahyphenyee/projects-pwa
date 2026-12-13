'use client';

// A project's labour budget (workflow, admins): planned man-days per trade for the whole
// job. Reached from the "Labour budget" action on the Summary's Own labour panel, so the
// Summary stays read-only. Saving appends one row per changed trade to the
// `Job labour budget` tab (lib/labourBudget.js); 0 or blank removes a trade's budget.
// Days only: no money on this screen.

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/app/components/AppShell';
import { useProjects } from '@/lib/useProjects';
import { useViewer } from '@/lib/useViewer';
import { PERMISSIONS } from '@/lib/roles.mjs';
import { checkBudgetEntry } from '@/lib/labourBudget.mjs';
import { button, card, color, font, input, space } from '@/lib/theme';

const section = { ...card, padding: space.lg, minWidth: 0 };
const help = { margin: `${space.xs}px 0 ${space.md}px`, fontSize: font.size.xs, color: color.muted, lineHeight: 1.5 };
const fmt = n => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export default function LabourBudgetPage({ params }) {
  const { code: rawCode } = use(params);
  const code = decodeURIComponent(rawCode);
  const router = useRouter();
  const base = `/projects/${encodeURIComponent(code)}`;

  const { projects } = useProjects();
  const project = projects.find(p => p.code === code) || null;
  const { userName, can, ready } = useViewer();
  const allowed = ready && can(PERMISSIONS.SUMMARY);

  useEffect(() => { if (ready && !allowed) router.replace(`${base}/costs`); }, [ready, allowed, base, router]);

  const [data, setData]       = useState(null);   // GET /api/labour-budget
  const [values, setValues]   = useState({});     // trade → typed text
  const [note, setNote]       = useState('');
  const [error, setError]     = useState('');
  const [saving, setSaving]   = useState(false);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    fetch(`/api/labour-budget?project=${encodeURIComponent(code)}`, { cache: 'no-store' })
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load the budget'); return d; })
      .then(d => {
        if (!live) return;
        setData(d);
        setValues(Object.fromEntries(d.trades.map(t => [t, d.byTrade[t] ? String(d.byTrade[t]) : ''])));
      })
      .catch(err => { if (live) setError(err.message === 'Failed to fetch' ? 'Offline — the budget could not be loaded' : err.message); });
    return () => { live = false; };
  }, [allowed, code]);

  const entries = data ? data.trades.map(trade => ({ trade, plannedDays: values[trade] ?? '' })) : [];
  const invalid = entries.map(checkBudgetEntry).find(e => e.error)?.error || '';
  const changed = entries.filter(e => (Number(e.plannedDays) || 0) !== (data?.byTrade[e.trade] || 0));

  async function save() {
    if (saving || invalid || !changed.length) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/labour-budget', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectCode: code, entries: changed, by: userName, note }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not save the budget');
      router.push(base);
    } catch (err) {
      setError(err.message === 'Failed to fetch' ? 'Offline — the budget was not saved' : err.message);
      setSaving(false);
    }
  }

  return (
    <AppShell
      title={project?.address || code}
      subtitle={project ? `${project.code} · Labour budget` : 'Labour budget'}
      onBack={() => router.push(base)}
    >
      {!data && !error && <p style={{ fontSize: font.size.sm, color: color.muted }}>Loading…</p>}
      {error && <p style={{ fontSize: font.size.sm, color: color.danger }}>{error}</p>}

      {data && (
        <section style={section}>
          <h2 style={{ margin: 0, fontSize: font.size.md, fontWeight: 600 }}>Planned man-days per trade</h2>
          <p style={help}>
            For the whole job. Days so far come from the approved timesheets; the Summary flags a trade
            Watch or Over at the job&apos;s own Watch and Over levels. Leave blank or 0 for no budget.
          </p>
          {data.missingTab && (
            <p style={{ ...help, color: color.danger }}>
              The &quot;Job labour budget&quot; tab is not in the workbook yet, so saving will fail until it is set up.
            </p>
          )}
          {data.labourError && <p style={help}>Days so far are unavailable right now.</p>}

          <div style={{ display: 'grid', gap: space.md }}>
            {data.trades.map(trade => {
              const actual = data.actual.find(a => a.trade === trade)?.days || 0;
              return (
                <label key={trade} style={{ display: 'flex', alignItems: 'center', gap: space.md, minWidth: 0 }}>
                  <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: font.size.md, fontWeight: 600 }}>{trade}</span>
                    <span style={{ display: 'block', fontSize: font.size.xs, color: color.muted }}>
                      {data.labourError ? 'Days so far unavailable' : `${fmt(actual)} days so far`}
                    </span>
                  </span>
                  <input
                    type="text" inputMode="decimal" aria-label={`${trade} planned days`} placeholder="0"
                    value={values[trade] ?? ''}
                    onChange={e => setValues(v => ({ ...v, [trade]: e.target.value }))}
                    style={{ ...input, width: 96, flex: '0 0 96px', textAlign: 'right' }}
                  />
                </label>
              );
            })}
            <label style={{ display: 'block', minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: font.size.sm, fontWeight: 600, marginBottom: space.xs }}>Note</span>
              <input
                type="text" maxLength={200} placeholder="Optional, e.g. from quote Q-012"
                value={note} onChange={e => setNote(e.target.value)} style={input}
              />
            </label>
          </div>

          {invalid && <p style={{ ...help, color: color.danger, marginTop: space.md }}>{invalid}</p>}
          <div style={{ display: 'flex', gap: space.md, marginTop: space.lg }}>
            <button type="button" onClick={() => router.push(base)} disabled={saving}
              style={{ ...button.secondary, flex: 1 }}>Cancel</button>
            <button type="button" onClick={save} disabled={saving || !!invalid || !changed.length}
              style={{ ...button.primary, flex: 1, opacity: saving || invalid || !changed.length ? 0.5 : 1 }}>
              {saving ? 'Saving…' : changed.length ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}` : 'Save'}
            </button>
          </div>
        </section>
      )}
    </AppShell>
  );
}
