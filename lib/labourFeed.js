// Timesheet labour per job, read from the private feed sheet the WhatsApp bot writes
// (`Job labour` tab). READ-ONLY: this app never writes that sheet, and holds no pay rates.
//
// The sheet id is LABOUR_FEED_SHEET_ID, defaulting to the live feed; set it to an empty
// string to switch the feed off. Every failure (no access, tab missing, columns changed)
// comes back as `{ error }`, never a throw: the screens then say "Timesheet labour
// unavailable" and leave it out of every figure, rather than failing the page.
//
// One read per page load, for every project at once, through sharedReads().

import { readOtherSheet } from '@/lib/sheets';
import { parseJobLabour, labourByProject, summariseJobLabour } from '@/lib/jobLabour.mjs';

const DEFAULT_FEED_ID = '1erux9lke8IlOhP5Gms-mfQZDiGRdWpaYvRMg5VVoIMc';
const FEED_TAB = 'Job labour';
export const LABOUR_UNAVAILABLE = 'Timesheet labour unavailable';

export function labourFeedId() {
  const env = process.env.LABOUR_FEED_SHEET_ID;
  return (env === undefined ? DEFAULT_FEED_ID : env).trim();
}

/** Every feed row, or { error }. */
export async function readJobLabour() {
  const id = labourFeedId();
  if (!id) return { error: LABOUR_UNAVAILABLE, reason: 'off' };
  try {
    const values = await readOtherSheet(id, FEED_TAB, 'A:Z', { raw: true });
    return { rows: parseJobLabour(values) };
  } catch (err) {
    // The id and the reason only: never a row, so no cost reaches the logs
    console.warn('[labourFeed] feed unreadable:', err.message);
    return { error: LABOUR_UNAVAILABLE };
  }
}

/** One project's timesheet labour, summarised (lib/jobLabour.mjs), or { error }. */
export async function projectJobLabour(projectCode) {
  const feed = await readJobLabour();
  if (feed.error) return { error: feed.error };
  return summariseJobLabour(feed.rows.filter(r => r.projectCode === projectCode));
}

/** Map project code → timesheet labour cost for every project, or null when unreadable. */
export async function jobLabourCosts() {
  const feed = await readJobLabour();
  if (feed.error) return null;
  const map = new Map();
  for (const [code, rows] of labourByProject(feed.rows)) map.set(code, summariseJobLabour(rows).cost);
  return map;
}
