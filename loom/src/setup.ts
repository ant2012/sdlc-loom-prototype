// Creates the tables and the first person. Run once on an empty database.
import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { openPool } from './db.ts';

export async function setup(pool: pg.Pool, firstPerson: string) {
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const tx = await pool.connect();
  try {
    await tx.query('begin');
    await tx.query(schema);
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
    console.log('Loom is already set up.');
  } else {
    await setup(pool, name);
    console.log(`Loom is ready. The first person is PE-1, "${name}".`);
  }
  await pool.end();
}
