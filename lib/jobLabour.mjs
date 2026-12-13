// Own workers' labour on a job, from the timesheets: the `Job labour` tab of the private
// feed sheet the WhatsApp bot writes (LABOUR_FEED_SHEET_ID). One row per project × worker,
// costed by the bot from the approved Labour log. Pure, so `node --test` runs it and the
// Summary, the Overview and the route all read the feed the same way.
//
// Columns are found by header name, not position: the bot owns the tab and may add a
// column. A tab missing one of the columns read here is refused rather than misread.
// Money is summed in integer cents, as in lib/projectFigures.mjs.

const toCents = n => {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((Math.abs(v) + Number.EPSILON) * 100) * (v < 0 ? -1 : 1);
};
const fromCents = c => c / 100;
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
// The tab is read unformatted, so a date the bot wrote as a real date arrives as a serial
const isoDate = v => (typeof v === 'number' && Number.isFinite(v)
  ? new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10)
  : String(v ?? '').trim());

/** The feed's headers this app reads, by field. The bot writes these exact names. */
export const JOB_LABOUR_FIELDS = {
  projectCode: 'project_code',
  trade:       'trade',
  worker:      'worker_name',
  days:        'worker_days',
  otHours:     'ot_hours',
  total:       'total_cost',
  firstDate:   'first_date',
  lastDate:    'last_date',
  status:      'status',
  updatedAt:   'updated_at',
};

/**
 * The tab's values (header row first) as rows; none for a blank tab. Throws when a column is missing, so a
 * reshaped feed shows as "unavailable" instead of putting the wrong figure in a profit.
 */
export function parseJobLabour(values = []) {
  if (!values.length) return [];   // a tab the bot has created but not yet filled
  const header = (values[0] || []).map(h => String(h ?? '').trim().toLowerCase());
  const col = {};
  const missing = [];
  for (const [field, name] of Object.entries(JOB_LABOUR_FIELDS)) {
    col[field] = header.indexOf(name);
    if (col[field] === -1) missing.push(name);
  }
  if (missing.length) throw new Error(`Job labour feed is missing columns: ${missing.join(', ')}`);

  return values.slice(1)
    .map(row => ({
      projectCode: String(row[col.projectCode] ?? '').trim(),
      trade:       String(row[col.trade] ?? '').trim() || 'General',
      worker:      String(row[col.worker] ?? '').trim(),
      days:        num(row[col.days]),
      otHours:     num(row[col.otHours]),
      total:       fromCents(toCents(row[col.total])),
      firstDate:   isoDate(row[col.firstDate]),
      lastDate:    isoDate(row[col.lastDate]),
      status:      String(row[col.status] ?? '').trim(),
      updatedAt:   String(row[col.updatedAt] ?? '').trim(),
    }))
    .filter(r => r.projectCode && r.projectCode.toLowerCase() !== 'project_code');
}

/** Anything but "ok" is an estimate: no rate yet, estimated, Sunday rate not set… */
export const isEstimate = row => String(row.status || '').trim().toLowerCase() !== 'ok';

/** Map project code → that project's feed rows. "Overhead" rows simply match no project. */
export function labourByProject(rows = []) {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.projectCode)) map.set(r.projectCode, []);
    map.get(r.projectCode).push(r);
  }
  return map;
}

const latest = (list, key) => list.map(r => r[key]).filter(Boolean).sort().at(-1) || '';
const earliest = (list, key) => list.map(r => r[key]).filter(Boolean).sort()[0] || '';

/**
 * One project's timesheet labour: totals, by trade and by worker, biggest cost first.
 * `estimate` is true when any row behind a figure is not "ok".
 */
export function summariseJobLabour(rows = []) {
  const sum = list => ({
    days:     round2(list.reduce((a, r) => a + r.days, 0)),
    otHours:  round2(list.reduce((a, r) => a + r.otHours, 0)),
    cost:     fromCents(list.reduce((a, r) => a + toCents(r.total), 0)),
    estimate: list.some(isEstimate),
  });
  const group = keyOf => {
    const map = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
    return map;
  };
  const byCost = (a, b) => b.cost - a.cost || b.days - a.days;

  const byTrade = [...group(r => r.trade)].map(([trade, list]) => ({ trade, ...sum(list) })).sort(byCost);
  const byWorker = [...group(r => `${r.worker}\u0000${r.trade}`)]
    .map(([, list]) => ({
      worker: list[0].worker || 'Unnamed', trade: list[0].trade, ...sum(list),
      firstDate: earliest(list, 'firstDate'), lastDate: latest(list, 'lastDate'),
      status: list.find(isEstimate)?.status || 'ok',
    }))
    .sort(byCost);

  return {
    ...sum(rows),
    firstDate: earliest(rows, 'firstDate'),
    lastDate:  latest(rows, 'lastDate'),
    updatedAt: latest(rows, 'updatedAt'),
    byTrade,
    byWorker,
  };
}
