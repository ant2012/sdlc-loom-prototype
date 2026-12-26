// Creates the tables and the first person, or brings an earlier database up to date.
import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { openPool, type Tx } from './db.ts';
import { checkMove, moveApprovals, moveData } from './migrate.ts';

const sql = (name: string) => readFile(new URL(`../db/${name}.sql`, import.meta.url), 'utf8');

/** What is not a table can be replaced at any time. */
export const applyRules = async (tx: Tx) => { await tx.query(await sql('rules')); };

/** Before anything is written: afterwards, the database refuses it until the end. */
const createTables = async (tx: Tx) => { await tx.query(await sql('schema')); await tx.query(await sql('indexes')); };

const roles = `insert into role (name, approves_for) values ('Product owner', 'owns'), ('Team lead', 'delivers'), ('Member', null)`;

async function once<T>(pool: pg.Pool, run: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  try {
    await tx.query('begin');
    const result = await run(tx);
    await tx.query('commit');
    return result;
  } catch (error) {
    await tx.query('rollback');
    throw error;
  } finally {
    tx.release();
  }
}

export const setup = (pool: pg.Pool, firstPerson: string) => once(pool, async (tx) => {
  await createTables(tx);
  await tx.query("insert into event (action) values ('setup')");
  await tx.query("select set_config('loom.event', '1', true)");
  await tx.query(roles);
  await tx.query("insert into person (id, name, description) values ('PE-' || nextval('item_number'), $1, 'Started this Loom')", [firstPerson]);
  await applyRules(tx);
});

/** Moves a database from before the model of the concept into the new tables. The old ones stay, in a schema of their own. */
export const upgrade = (pool: pg.Pool) => once(pool, async (tx) => {
  const { rows: [old] } = await tx.query("select 1 from information_schema.tables where table_schema = 'public' and table_name = 'item' and table_type = 'BASE TABLE'");
  if (!old) {
    await tx.query(await sql('indexes'));
    return applyRules(tx);
  }
  await tx.query('alter schema public rename to before_concept_model');
  await tx.query('create schema public');
  await tx.query('alter extension pg_trgm set schema public');
  await createTables(tx);
  await moveData(tx, () => tx.query(roles));
  await applyRules(tx);
  await moveApprovals(tx);
  return checkMove(tx);
});

if (import.meta.main) {
  const pool = openPool();
  const name = process.argv[2] ?? 'Loom starter';
  const exists = (await pool.query("select coalesce(to_regclass('public.item'), to_regclass('public.event')) as t")).rows[0].t;
  if (exists) {
    const moved = await upgrade(pool);
    if (moved) console.log('The data is in the tables of the new model. The old tables are in the schema before_concept_model.', moved);
    console.log('Loom is already set up. It is up to date.');
  } else {
    await setup(pool, name);
    console.log(`Loom is ready. The first person is PE-1, "${name}".`);
  }
  await pool.end();
}
