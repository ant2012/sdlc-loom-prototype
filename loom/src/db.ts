import pg from 'pg';

pg.types.setTypeParser(pg.types.builtins.INT8, Number);

export type Tx = pg.ClientBase;

/** Who does something. Without `agent`, the person does it directly. */
export type Actor = { agent?: string; actsFor: string };

/** A refusal by the rules. The message is written for the person or agent who gets it. */
export class LoomError extends Error {}

export const databaseUrl = process.env.LOOM_DATABASE_URL ?? 'postgres://loom:loom@127.0.0.1:5433/loom';

export function openPool(url = databaseUrl) {
  return new pg.Pool({ connectionString: url });
}

export async function rows<T = any>(tx: Tx, sql: string, values: unknown[] = []): Promise<T[]> {
  return (await tx.query(sql, values)).rows;
}

export async function row<T = any>(tx: Tx, sql: string, values: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(tx, sql, values))[0];
}

/** Like Promise.all, but one after another: a transaction runs one query at a time. */
export async function each<T, R>(list: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (const item of list) results.push(await fn(item));
  return results;
}

/** Reads from one consistent state of the database. */
export async function read<T>(pool: pg.Pool, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return transaction(pool, 'begin isolation level repeatable read read only', fn);
}

/**
 * Runs one action. Everything it writes is saved together with the event that says who did it and for whom,
 * or not at all. Actions run one after another, so the rules never see a half-made change.
 */
export async function act<T>(
  pool: pg.Pool,
  actor: Actor,
  action: string,
  input: unknown,
  fn: (tx: Tx, event: number) => Promise<T>,
): Promise<T> {
  refuseProductionData(input);
  return transaction(pool, 'begin', async (tx) => {
    await tx.query('select pg_advisory_xact_lock(1)');
    await requireActor(tx, actor);
    const event = await row<{ id: number }>(
      tx,
      'insert into event (agent, acts_for, action, about, detail) values ($1, $2, $3, $4, $5) returning id',
      [actor.agent ?? null, actor.actsFor, action, await aboutOf(tx, input), JSON.stringify(input)],
    );
    return fn(tx, event!.id);
  });
}

async function transaction<T>(pool: pg.Pool, begin: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  try {
    await tx.query(begin);
    const result = await fn(tx);
    await tx.query('commit');
    return result;
  } catch (error) {
    await tx.query('rollback');
    throw error;
  } finally {
    tx.release();
  }
}

export async function requireActor(tx: Tx, actor: Actor) {
  const found = await row(tx, 'select kind from item where id = $1', [actor.actsFor]);
  if (found?.kind !== 'person' && !(actor.agent && found?.kind === 'team')) {
    throw new LoomError(
      actor.agent
        ? `An agent acts for a person or a team, and "${actor.actsFor}" is neither.`
        : `"${actor.actsFor}" is not a person in Loom.`,
    );
  }
}

/** The item an input is mainly about, so the history of that item can be shown. */
async function aboutOf(tx: Tx, input: unknown): Promise<string | null> {
  const { proposal, scenario, item, about } = (input ?? {}) as Record<string, unknown>;
  const id = proposal ?? scenario ?? item ?? about;
  if (typeof id !== 'string') return null;
  return (await row(tx, 'select id from item where id = $1', [id.toUpperCase()]))?.id ?? null;
}

export function refusedForAgents(actor: Actor, what: string) {
  if (actor.agent) throw new LoomError(`Only a person can ${what}. An agent can recommend it to them.`);
}

/** Nothing in Loom may expose production data. This catches the two kinds that are easy to recognize. */
export function refuseProductionData(input: unknown) {
  const text = JSON.stringify(input) ?? '';
  const email = text.match(/[\w.+-]+@([\w-]+\.)+[a-z]{2,}/gi)?.find((e) => !/[@.]example\.(com|org|net)$/i.test(e));
  if (email) throw new LoomError('This contains an email address. Loom must not hold production data: describe the behavior instead.');
  const card = text.match(/(?<![\w-])\d(?:[ -]?\d){12,18}(?![\w-])/g)?.find((n) => passesLuhn(n.replace(/\D/g, '')));
  if (card) throw new LoomError('This contains what looks like a payment card number. Loom must not hold production data.');
}

function passesLuhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}
