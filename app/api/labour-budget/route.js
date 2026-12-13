// Labour budgets: planned man-days per trade on a job (lib/labourBudget.js).
//
//   GET  /api/labour-budget?project=PRJ-090
//     → { byTrade: { trade: days }, actual: [{ trade, days }], trades, missingTab?, labourError? }
//   POST /api/labour-budget { projectCode, entries: [{ trade, plannedDays }], by, note }
//     → { ok, written, byTrade }: one new row per changed trade in `Job labour budget`
//
// Days only: no money is read or written here. Only that one tab is written.

import { sharedReads } from '@/lib/sheets';
import { readProjectBudget, saveProjectBudget } from '@/lib/labourBudget';
import { projectJobLabour } from '@/lib/labourFeed';
import { DEFAULT_TRADES } from '@/lib/labourBudget.mjs';

// Page-load read: identical Sheets reads are shared with other page loads (lib/readCache.mjs)
export const GET = sharedReads(async (req) => {
  const projectCode = new URL(req.url).searchParams.get('project') || '';
  if (!projectCode) return Response.json({ error: 'project is required' }, { status: 400 });
  try {
    const [budget, labour] = await Promise.all([readProjectBudget(projectCode), projectJobLabour(projectCode)]);
    const actual = labour.error ? [] : labour.byTrade.map(t => ({ trade: t.trade, days: t.days }));
    const trades = [];
    for (const t of [...actual.map(a => a.trade), ...Object.keys(budget.byTrade), ...DEFAULT_TRADES]) {
      if (!trades.some(x => x.toLowerCase() === t.toLowerCase())) trades.push(t);
    }
    return Response.json({
      byTrade: budget.byTrade, actual, trades,
      ...(budget.missingTab ? { missingTab: true } : {}),
      ...(labour.error ? { labourError: labour.error } : {}),
    });
  } catch (err) {
    console.error('Labour budget read error:', err.message);
    return Response.json({ error: 'Could not load the labour budget' }, { status: 502 });
  }
});

export async function POST(req) {
  try {
    const body = await req.json();
    const result = await saveProjectBudget({
      projectCode: String(body.projectCode || ''),
      entries: Array.isArray(body.entries) ? body.entries : [],
      by: String(body.by || ''),
      note: String(body.note || ''),
    });
    if (!result.ok) {
      const { status, ...rest } = result;
      return Response.json(rest, { status: status || 400 });
    }
    return Response.json(result);
  } catch (err) {
    console.error('Labour budget save error:', err.message);
    return Response.json({ error: 'Could not save the labour budget' }, { status: 500 });
  }
}
