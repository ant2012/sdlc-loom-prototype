// Creates the tables and the first person, or brings an earlier database up to date.
import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { openPool } from './db.ts';

const sql = (name: string) => readFile(new URL(`../db/${name}.sql`, import.meta.url), 'utf8');

/** Each can be run again, and adds only what is missing. */
const parts = ['search', 'marks', 'people', 'delivery', 'contracts', 'work', 'history', 'checks', 'steps', 'talk'];

/** Adds what a database made by an earlier version lacks. */
export const upgrade = async (pool: pg.Pool) => {
  for (const part of parts) await pool.query(await sql(part));
};

export async function setup(pool: pg.Pool, firstPerson: string) {
  const tx = await pool.connect();
  try {
    await tx.query('begin');
    await tx.query(await sql('schema'));
    for (const part of parts) await tx.query(await sql(part));
    await tx.query("insert into event (action) values ('setup')");
    await tx.query(
      `insert into item (id, kind, name, description, event_id)
       values ('PE-' || nextval('item_number'), 'person', $1, 'Started this Loom', 1)`,
      [firstPerson],
    );
    await tx.query('commit');
  } catch (error) {
    await tx.query('rollback');
    throw error;
  } finally {
    tx.release();
  }
}

if (import.meta.main) {
  const pool = openPool();
  const name = process.argv[2] ?? 'Loom starter';
  const exists = (await pool.query("select to_regclass('item') as t")).rows[0].t;
  if (exists) {
    await upgrade(pool);
    console.log('Loom is already set up. It is up to date.');
  } else {
    await setup(pool, name);
    console.log(`Loom is ready. The first person is PE-1, "${name}".`);
  }
  await pool.end();
}
