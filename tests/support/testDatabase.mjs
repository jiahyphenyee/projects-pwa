// A throwaway Postgres database for one test run: created on TEST_DATABASE_URL's server, given
// hfc-db's migrations, filled from a made-up workbook by hfc-db's own copy (so the rows are
// exactly what the switch will copy), and dropped afterwards. hfc-db is found at HFC_DB_DIR,
// else beside this repo. Never point TEST_DATABASE_URL at the live database.

import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import postgres from 'postgres';

export const admin = process.env.TEST_DATABASE_URL;
const hfcDb = pathToFileURL(`${resolve(process.env.HFC_DB_DIR || new URL('../../../hfc-db', import.meta.url).pathname)}/`);

/** Make database `name` from workbook `src` ({ ops, bot }). Returns { url, sql, drop() }. */
export async function createTestDatabase(name, src) {
  const root = postgres(admin, { max: 1, onnotice: () => {} });
  await root.unsafe(`drop database if exists ${name}`);
  await root.unsafe(`create database ${name}`);
  await root.end();
  const url = admin.replace(/\/[^/?]*(\?|$)/, `/${name}$1`);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  const migrations = new URL('supabase/migrations/', hfcDb);
  for (const f of readdirSync(migrations).sort()) await sql.unsafe(readFileSync(new URL(f, migrations), 'utf8'));

  const { build } = await import(new URL('copy/build.mjs', hfcDb));
  const { load } = await import(new URL('copy/copy.mjs', hfcDb));
  const built = build(src);
  if (built.issues.length) throw new Error(`the test workbook does not copy: ${built.issues.join('; ')}`);
  await load(sql, built.tables);

  return {
    url, sql,
    async drop() {
      await sql.end();
      const r = postgres(admin, { max: 1, onnotice: () => {} });
      await r.unsafe(`drop database if exists ${name} with (force)`);
      await r.end();
    },
  };
}
