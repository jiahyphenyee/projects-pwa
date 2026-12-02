// The dashboard thresholds in System config, for the Settings screen.
//
//   GET  /api/settings
//     → { settings: [{ key, label, unit, value, description, rowNumber, editable }], problems }
//   POST /api/settings { pin, changes: { KEY: { value, expected, rowNumber } } }
//     → { ok, saved: [KEY] } | { error, errors?, conflict? }
//
// Only the five keys of DASHBOARD_SETTINGS are ever read out or written (lib/settingsForm.mjs).
// The GET is deliberately not in sharedReads(): its values are what the save is checked
// against, so it must be the sheet as it is now. The POST is the only write: the Value cell
// of each changed row, after a server-side PIN check (lib/pin.js), as billing does.

import { loadSettings, saveSettings } from '@/lib/settings';

export async function GET() {
  try {
    return Response.json(await loadSettings());
  } catch (err) {
    console.error('Settings read error:', err.message);
    return Response.json({ error: 'Could not load the settings' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const result = await saveSettings({ pin: String(body.pin || ''), changes: body.changes });
    if (!result.ok) {
      const { status, error, errors, conflict } = result;
      return Response.json({ error, errors, conflict }, { status });
    }
    return Response.json({ ok: true, saved: result.saved });
  } catch (err) {
    console.error('Settings save error:', err.message);
    return Response.json({ error: 'Could not save the settings. Reload to see what the Sheet holds.' }, { status: 500 });
  }
}
