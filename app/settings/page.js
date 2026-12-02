'use client';

// Settings: the five dashboard thresholds in System config (target margin, Watch and Over
// levels, Chase and Overdue days). Admins only, like the Overview; everyone else is sent
// home. A workflow screen: one form, then the PIN, then Save.
//
// Each field shows the Sheet's current value and its description (System config column
// C). The side panel shows what the values mean on a $48,000 quote, live as they are
// typed. The rules are lib/settingsForm.mjs, which the server checks again; the save
// writes only the changed Value cells, and is refused if anyone changed a row since the
// page loaded.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/app/components/AppShell';
import { money } from '@/app/components/project/format';
import { useViewer } from '@/lib/useViewer';
import { PERMISSIONS } from '@/lib/roles.mjs';
import { validateSettings, exampleFigures, parseSettingValue } from '@/lib/settingsForm.mjs';
import { button, card, color, font, input, radius, space } from '@/lib/theme';

const quiet = { margin: 0, fontSize: font.size.sm, color: color.muted };
const note = tone => ({
  margin: 0, padding: `${space.sm}px ${space.md}px`, borderRadius: radius.md, fontSize: font.size.sm,
  background: tone === 'danger' ? color.dangerLight : tone === 'success' ? color.successLight : color.accentLight,
  color: tone === 'danger' ? color.danger : tone === 'success' ? color.success : color.accent,
});

export default function SettingsPage() {
  const router = useRouter();
  const { can, ready } = useViewer();
  const allowed = ready && can(PERMISSIONS.SUMMARY);

  const [loaded, setLoaded]   = useState(null);   // { settings, problems }
  const [draft, setDraft]     = useState({});     // key → text
  const [pin, setPin]         = useState('');
  const [saving, setSaving]   = useState(false);
  const [error, setError]     = useState('');
  const [conflict, setConflict] = useState(false);
  const [serverErrors, setServerErrors] = useState({});
  const [saved, setSaved]     = useState('');

  useEffect(() => {
    if (ready && !allowed) router.replace('/home');
  }, [ready, allowed, router]);

  const load = useCallback(() => {
    setError(''); setConflict(false); setServerErrors({});
    return fetch('/api/settings', { cache: 'no-store' })
      .then(r => r.json())
      .then(json => {
        if (json.error) { setError(json.error); return; }
        setLoaded(json);
        setDraft(Object.fromEntries(json.settings.map(s => [s.key, s.value])));
      })
      .catch(() => setError('Could not load the settings'));
  }, []);

  useEffect(() => { if (allowed) load(); }, [allowed, load]);

  const settings = loaded?.settings || [];
  const editable = settings.length > 0 && settings.every(s => s.editable);
  const check = useMemo(() => validateSettings(draft), [draft]);
  const changed = settings.some(s => {
    const n = parseSettingValue(draft[s.key], { whole: s.whole });
    return String(draft[s.key] ?? '').trim() !== s.value && !(n !== null && s.value !== '' && Number(s.value) === n);
  });
  const canSave = editable && changed && check.ok && pin.length === 4 && !saving && !conflict;

  // The side panel: the values as typed when they are valid, else the Sheet's
  const shown = useMemo(() => {
    if (check.ok) return check.values;
    const current = validateSettings(Object.fromEntries(settings.map(s => [s.key, s.value])));
    return current.ok ? current.values : Object.fromEntries(settings.map(s => [s.key, s.fallback]));
  }, [check, settings]);

  async function save() {
    if (!canSave) return;
    setSaving(true); setError(''); setSaved(''); setServerErrors({});
    try {
      const changes = Object.fromEntries(settings.map(s => [s.key, { value: draft[s.key], expected: s.value, rowNumber: s.rowNumber }]));
      const res = await fetch('/api/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, changes }),
      });
      const json = await res.json().catch(() => ({}));
      setPin('');
      if (res.status === 409) { setConflict(true); setError(json.error || 'Someone else changed this; reload.'); return; }
      if (!res.ok) { setError(json.error || 'Could not save the settings.'); setServerErrors(json.errors || {}); return; }
      setSaved(json.saved?.length
        ? 'Saved. Every screen uses the new values within 5 minutes.'
        : 'Nothing had changed, so nothing was written.');
      await load();
    } catch {
      setError('Could not save the settings. Reload to see what the Sheet holds.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell title="Settings" subtitle="Dashboard thresholds" onBack={() => router.push('/home')}>
      {!allowed && <p style={quiet}>Loading…</p>}

      {allowed && (
        <div style={{ display: 'grid', gap: space.lg }}>
          {error && (
            <div role="alert" style={{ ...note('danger'), display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
              <span style={{ flex: '1 1 200px' }}>{error}</span>
              {conflict && <button type="button" onClick={load} style={{ ...button.secondary, padding: '8px 14px' }}>Reload</button>}
            </div>
          )}
          {saved && <p role="status" style={note('success')}>{saved}</p>}
          {loaded?.problems?.map(p => <p key={p} style={note()}>{p}</p>)}
          {!loaded && !error && <p style={quiet}>Loading…</p>}

          {loaded && (
            <div style={{ display: 'grid', gap: space.lg, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', alignItems: 'start' }}>
              <section style={{ ...card, padding: space.lg, display: 'grid', gap: space.lg, minWidth: 0 }}>
                {settings.map(s => (
                  <Field key={s.key} setting={s} value={draft[s.key] ?? ''} disabled={!s.editable || saving}
                    error={check.errors[s.key] || serverErrors[s.key]}
                    onChange={v => { setDraft(prev => ({ ...prev, [s.key]: v })); setSaved(''); }} />
                ))}

                <label style={{ display: 'grid', gap: space.xs, fontSize: font.size.sm, color: color.text }}>
                  Your PIN, to save
                  <input type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin}
                    disabled={!editable || saving}
                    onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    onKeyDown={e => { if (e.key === 'Enter') save(); }}
                    style={{ ...input, width: 140, letterSpacing: '0.3em' }} />
                </label>

                <button type="button" onClick={save} disabled={!canSave}
                  style={{ ...button.primary, opacity: canSave ? 1 : 0.6 }}>
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </section>

              <Examples figures={exampleFigures(shown)} preview={check.ok && changed} />
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}

function Field({ setting, value, disabled, error, onChange }) {
  const id = `setting-${setting.key}`;
  return (
    <div style={{ display: 'grid', gap: space.xs, minWidth: 0 }}>
      <label htmlFor={id} style={{ fontSize: font.size.md, fontWeight: 600, color: color.text }}>{setting.label}</label>
      {setting.description && <div style={{ fontSize: font.size.xs, color: color.muted, lineHeight: 1.45 }}>{setting.description}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: space.sm, minWidth: 0 }}>
        <input id={id} inputMode={setting.whole ? 'numeric' : 'decimal'} value={value} disabled={disabled}
          onChange={e => onChange(e.target.value)}
          aria-invalid={!!error}
          style={{ ...input, width: 120, borderColor: error ? color.danger : color.border }} />
        <span style={{ fontSize: font.size.sm, color: color.muted }}>{setting.unit}</span>
      </div>
      <div style={{ fontSize: font.size.xs, color: error ? color.danger : color.subtle }}>
        {error || `In the Sheet: ${setting.value === '' ? `blank (the app uses ${setting.fallback})` : setting.value} · ${setting.key}`}
      </div>
    </div>
  );
}

// What the thresholds mean on a $48,000 quote, with the same arithmetic as the Summary
function Examples({ figures: f, preview }) {
  const line = (label, value) => (
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm, fontSize: font.size.sm }}>
      <span style={{ color: color.muted }}>{label}</span>
      <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    </div>
  );
  return (
    <aside style={{ ...card, padding: space.lg, display: 'grid', gap: space.md, minWidth: 0, background: color.bg }}>
      <div>
        <h2 style={{ margin: 0, fontSize: font.size.md, fontWeight: 600 }}>What this means</h2>
        <div style={{ fontSize: font.size.xs, color: color.muted, marginTop: 2 }}>
          {preview ? 'With the values you have typed (not saved yet)' : 'With the values in the Sheet'}
        </div>
      </div>
      <p style={{ margin: 0, fontSize: font.size.sm, lineHeight: 1.5 }}>
        On a {money(f.quote)} quote your cost budget is <strong>{money(f.budget)}</strong>, leaving {money(f.minProfit)} profit.
      </p>
      <div style={{ display: 'grid', gap: space.xs }}>
        {line('Ongoing job turns Watch at', `${money(f.watchFrom)} of cost`)}
        {line('Over budget above', `${money(f.overAbove)} of cost`)}
        {line(`Completed job invoiced at ${money(f.quote)} is below target under`, `${money(f.minProfit)} profit`)}
      </div>
      <div style={{ display: 'grid', gap: space.xs }}>
        {line('An unpaid invoice is Chase from', `day ${f.chaseFromDay}`)}
        {line('and Overdue from', `day ${f.overdueFromDay}`)}
      </div>
    </aside>
  );
}
