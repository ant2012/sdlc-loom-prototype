// Creates the tables and the first person, or brings an earlier database up to date.
import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { openPool, type Tx } from './db.ts';
import { addComesFrom, addDrawbacks, addProofs, moveApprovers, movePoints, type Answers } from './migrate.ts';

const sql = (name: string) => readFile(new URL(`../db/${name}.sql`, import.meta.url), 'utf8');

/** What is not a table can be replaced at any time. */
export const applyRules = async (tx: Tx) => { await tx.query(await sql('rules')); };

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

/** Brings a database up to date. One that still has steps is moved, see src/migrate.ts. */
export const upgrade = (pool: pg.Pool, answers: Answers = {}) => once(pool, async (tx) => {
  const has = async (table: string) => (await tx.query('select to_regclass($1) as t', [`public.${table}`])).rows[0].t !== null;
  const { rows: [older] } = await tx.query("select 1 from information_schema.tables where table_schema = 'public' and table_name = 'item' and table_type = 'BASE TABLE'");
  if (older) throw new Error('This Loom is from before the model of the concept. Run the setup of commit b27ee31 first, then this one.');
  const moved = await has('version_step') ? await movePoints(tx, answers) : undefined;
  const { rows: [drawbacks] } = await tx.query("select 1 from information_schema.columns where table_schema = 'public' and table_name = 'proposal' and column_name = 'accepted_drawbacks'");
  if (!drawbacks) await addDrawbacks(tx);
  const { rows: [comesFrom] } = await tx.query("select 1 from information_schema.columns where table_schema = 'public' and table_name = 'evidence' and column_name = 'source'");
  const sources = comesFrom ? undefined : await addComesFrom(tx, answers);
  // How far teams are with a rollout is their own business.
  await tx.query('drop table if exists adoption');
  if (!(await has('impact_search'))) {
    await tx.query((await sql('schema')).match(/^create table impact_search \([^;]*;\ncreate index on impact_search[^;]*;/m)![0]);
  }
  await tx.query(await sql('indexes'));
  await applyRules(tx);
  if (moved) await moveApprovers(tx);
  if (sources) await addProofs(tx, answers.proofs);
  return { moved, sources };
});

if (import.meta.main) {
  const pool = openPool();
  const name = process.argv[2] ?? 'Loom starter';
  const exists = (await pool.query("select coalesce(to_regclass('public.item'), to_regclass('public.event')) as t")).rows[0].t;
  if (exists) {
    const file = process.env.LOOM_ANSWERS;
    const { moved, sources } = await upgrade(pool, file ? JSON.parse(await readFile(file, 'utf8')) : {});
    if (moved) console.log('Each variation now says where it leaves the normal way. The steps are gone.', moved);
    if (sources) console.log('Evidence now says where it came from.', sources);
    console.log('Loom is already set up. It is up to date.');
  } else {
    await setup(pool, name);
    console.log(`Loom is ready. The first person is PE-1, "${name}".`);
  }
  await pool.end();
}
