// Server-side project writes.
//
// The Projects tab cannot be written as one plain row. Column C (client_id) is a
// protected range named "autofilled" that populates itself from client_name in D:
//
//   =IFERROR(INDEX(Contacts!A:A, MATCH(D42, Contacts!B:B, 0)), "")
//
// So the write goes around it — A:B to claim a row, then D:L — and never touches C.
// Row insertion is also impossible here: inserting a row is a structural change to
// every column and is rejected by that same protection.

import { getSheetsClient, getSheetId } from '@/lib/google';
import { getTab, range, readTab, appendRow, updateRange, findRowById, assertHeaders, safe, nextId } from '@/lib/sheets';
import { LOCK_CODE_MAX } from '@/lib/constants';
import { todaySingapore } from '@/lib/dates';
import { listContacts } from '@/lib/reference';
import * as db from '@/lib/database.mjs';

const PROJECT_ID = /^(PRJ-|GEN-)/;

// Projects tab column order (A:L), paired with the header each position must carry.
// `null` marks a column this app does not address — column E is the deprecated
// project_name, whose header deliberately says so, and J/K are not read here.
// Exported so the route reads the tab through the same map, not a second copy of it.
const COLUMNS = [
  ['code',       'project_code'],
  ['address',    'display_address'],
  ['clientId',   'client_id'],
  ['clientName', 'client_name'],
  [null,         null],              // E project_name — deprecated
  ['startDate',  'start_date'],
  ['endDate',    'end_date'],
  ['status',     'status'],
  ['closedDate', 'closed_date'],
  [null,         null],              // J drive_folder_url
  [null,         null],              // K notes
  ['lockCode',   'lock_code'],
  ['propertyType', 'property_type'], // M — appended 2026-10-06 for quotes; HDB / Condo / Commercial
];

export const PROJECT_COL = Object.fromEntries(
  COLUMNS.map(([field], i) => [field, i]).filter(([field]) => field !== null)
);
const HEADERS = COLUMNS.map(([, header]) => header);

/** The Projects tab, with its column layout verified once per process. */
export async function projectsTab() {
  const tab = await getTab('PROJECTS');
  await assertHeaders(tab, HEADERS);
  return tab;
}

const COL = PROJECT_COL;

/**
 * Every project in creation order: { code, address, clientId, clientName, startDate, endDate,
 * status, closedDate, lockCode, propertyType }, plus `rowNumber` on the sheet.
 */
export const listProjects = db.fromDatabase ? db.listProjects : async () => {
  const rows = await readTab(await projectsTab(), 'A:M', PROJECT_ID);
  return rows.map(({ row, rowNumber }) => ({
    code:         row[COL.code]         || '',
    address:      row[COL.address]      || '',
    clientId:     row[COL.clientId]     || '',
    clientName:   row[COL.clientName]   || '',
    startDate:    row[COL.startDate]    || '',
    endDate:      row[COL.endDate]      || '',
    status:       row[COL.status]       || '',
    closedDate:   row[COL.closedDate]   || '',
    lockCode:     row[COL.lockCode]     || '',
    propertyType: String(row[COL.propertyType] || '').trim(),
    rowNumber,
  }));
};

/** Trim a lock code and reject anything too long to be one. Returns { value } or { error }. */
function cleanLockCode(value) {
  const code = String(value ?? '').trim();
  if (code.length > LOCK_CODE_MAX) {
    return { error: `Lock code cannot be longer than ${LOCK_CODE_MAX} characters` };
  }
  return { value: code };
}

/** Compare addresses ignoring case, spacing and punctuation — "#09-90" vs "#09 - 90". */
function normaliseAddress(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Row number out of an append response range like "Projects!A42:B42". */
function rowNumberFromRange(updatedRange) {
  const match = /![A-Z]+(\d+)/.exec(updatedRange || '');
  if (!match) throw new Error(`Could not determine written row from range: ${updatedRange}`);
  return parseInt(match[1], 10);
}

export async function createProject({ displayAddress, clientName, startDate, lockCode, force = false }) {
  const address = String(displayAddress || '').trim();
  if (!address) {
    return { ok: false, status: 400, error: 'Address is required' };
  }

  const lock = cleanLockCode(lockCode);
  if (lock.error) {
    return { ok: false, status: 400, error: lock.error };
  }

  const existing = await listProjects();

  // Duplicate addresses are legitimate (same address, different client), so this warns
  // rather than blocks — but an accidental double-submit shouldn't create a twin.
  if (!force) {
    const target = normaliseAddress(address);
    const clash = existing.find(p => normaliseAddress(p.address) === target);
    if (clash) {
      return {
        ok: false,
        status: 409,
        error: 'A project with this address already exists',
        duplicate: { code: clash.code, address: clash.address, clientName: clash.clientName },
      };
    }
  }

  // The client must be a contact by company_name (the sheet's client_id formula matches on it)
  let client = null;
  if (String(clientName || '').trim()) {
    const wanted = String(clientName).trim().toLowerCase();
    client = (await listContacts()).find(c => c.companyName.trim().toLowerCase() === wanted);
    if (!client) {
      return { ok: false, status: 400, error: `Unknown client: ${clientName}` };
    }
  }

  const date = String(startDate || '').trim() || todaySingapore();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, status: 400, error: 'Start date must be YYYY-MM-DD' };
  }

  if (db.fromDatabase) {
    const { code, clientId, clientName, startDate, status, lockCode } =
      await db.insertProject({ address, clientId: client?.id, startDate: date, lockCode: lock.value });
    return { ok: true, project: { code, address, clientId, clientName, startDate, status, lockCode }, warnings: [] };
  }
  return appendProjectRow({ existing, address, clientName: client?.companyName || '', date, lockCode: lock.value });
}

async function appendProjectRow({ existing, address, clientName: resolvedClientName, date, lockCode }) {
  const tab = await projectsTab();
  const code = nextId(existing.map(p => p.code), 'PRJ-', 3);
  const warnings = [];

  // Column C is a protected range in this workbook ("autofilled"), so the write is
  // split to never touch it: append A:B to claim a row, then fill D:L. Letting the
  // API pick the row server-side also removes any chance of two writers colliding.
  const updatedRange = await appendRow(tab, 'A:A', [
    code,           // A project_code
    safe(address),  // B display_address
  ]);
  const rowNumber = rowNumberFromRange(updatedRange);

  await updateRange(tab, `D${rowNumber}:L${rowNumber}`, [
    safe(resolvedClientName), // D client_name
    '',                       // E project_name — deprecated; display_address in B is the
                              // one field the whole workbook joins on. See APP_CONTEXT.
    date,                     // F start_date — ISO parses unambiguously in any locale
    '',                       // G end_date
    'active',                 // H status
    '',                       // I closed_date
    '',                       // J drive_folder_url
    '',                       // K notes
    safe(lockCode),           // L lock_code — optional
  ]);

  // Column C (client_id) is deliberately NOT written. The sheet auto-fills it with
  // =IFERROR(INDEX(Contacts!A:A, MATCH(D<row>, Contacts!B:B, 0)), "") as soon as the
  // row has data, which is why it is a protected range named "autofilled". Writing it
  // is both unnecessary and blocked. The readback below confirms it resolved.

  // Read back what actually landed, so a silently-broken formula surfaces immediately
  const sheets = await getSheetsClient();
  const check = await sheets.spreadsheets.values.get({
    spreadsheetId: getSheetId(),
    range: range(tab, `A${rowNumber}:L${rowNumber}`),
  });
  const written = (check.data.values || [])[0] || [];

  if (written[COL.code] !== code) {
    warnings.push(`Row ${rowNumber} holds ${written[COL.code] || 'nothing'}, expected ${code}`);
  }
  if (resolvedClientName && !written[COL.clientId]) {
    warnings.push(
      `client_id did not populate in C${rowNumber}. The column normally auto-fills from ` +
      `client_name — check that the "autofilled" formula still covers this row.`
    );
  }

  // Two people creating at the same moment could both land on the same code
  const after = await readTab(tab, 'A:A', PROJECT_ID);
  if (after.filter(({ row }) => row[COL.code] === code).length > 1) {
    warnings.push(`Duplicate project code ${code} — another project was created at the same time`);
  }

  return {
    ok: true,
    project: {
      code,
      address,
      clientId:    written[COL.clientId] || '',
      clientName:  resolvedClientName,
      startDate:   written[COL.startDate] || date,
      status:      'active',
      lockCode,
      rowNumber,
    },
    warnings,
  };
}

// Where the two fields the app edits sit on the sheet row: L and M.
const FIELD_COLUMN = { lockCode: 'L', propertyType: 'M' };

/**
 * Write one field of a project and nothing else on its row, so an edit can never disturb the
 * fields other tabs join against (and column C's formula is never in range). `rowNumber` skips
 * finding the row when the caller has just read it. False when there is no such project.
 */
async function writeProjectField({ code, rowNumber }, field, value) {
  if (db.fromDatabase) return db.setProjectField(code, field, value);
  const tab = await projectsTab();
  const row = rowNumber || await findRowById(tab, code);
  if (!row) return false;
  const col = FIELD_COLUMN[field];
  await updateRange(tab, `${col}${row}:${col}${row}`, [safe(value)]);
  return true;
}

/** Set a project's property type, which every quote and VO on the project inherits. Checked by the caller. */
export function setProjectPropertyType(project, propertyType) {
  return writeProjectField(project, 'propertyType', propertyType);
}

/** Set (or clear) a project's lock code. */
export async function updateProjectLockCode({ code, lockCode }) {
  const projectCode = String(code || '').trim();
  if (!PROJECT_ID.test(projectCode)) {
    return { ok: false, status: 400, error: 'Invalid project code' };
  }

  const lock = cleanLockCode(lockCode);
  if (lock.error) {
    return { ok: false, status: 400, error: lock.error };
  }

  if (!(await writeProjectField({ code: projectCode }, 'lockCode', lock.value))) {
    return { ok: false, status: 404, error: `No project with code ${projectCode}` };
  }
  return { ok: true, code: projectCode, lockCode: lock.value };
}
