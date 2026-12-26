import pg from 'pg';

pg.types.setTypeParser(pg.types.builtins.INT8, Number);

export type Tx = pg.ClientBase;

/** Who does something. Without `agent`, the person does it directly. */
export type Actor = { agent?: string; actsFor: string };

/** A refusal by the rules. The message is written for the person or agent who gets it. */
export class LoomError extends Error {}

export const databaseUrl = process.env.LOOM_DATABASE_URL ?? 'postgres://loom:loom@127.0.0.1:5433/loom';

export function openPool(url = databaseUrl) {
  // Compiling a query takes longer than running it, because the views look costlier than they are.
  const pool = new pg.Pool({ connectionString: url, options: '-c jit=off' });
  // Without a listener, a lost connection would end Loom. The pool opens a new one for the next request.
  pool.on('error', (error) => console.error(`A connection to the database was lost: ${error.message}`));
  // While a connection is in use, the pool does not listen. Whoever uses it gets the error from the query.
  pool.on('connect', (client) => client.on('error', () => {}));
  return pool;
}

export async function rows<T = any>(tx: Tx, sql: string, values: unknown[] = []): Promise<T[]> {
  const memory = memories.get(tx);
  if (!memory) return (await tx.query(sql, values)).rows;
  // One query at a time, also when several are asked for together.
  const result = memory.last.then(() => tx.query(sql, values));
  memory.last = result.catch(() => {});
  return (await result).rows;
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

type Batch = { keys: Set<unknown>; loaded: Promise<Map<any, any>> };
type Memory = { known: Map<string, Map<unknown, Batch['loaded']>>; waiting: Map<string, Batch>; last: Promise<unknown> };
const memories = new WeakMap<Tx, Memory>();

/** Reads from one consistent state of the database. Only `viewer` sees their drafts. */
export async function read<T>(pool: pg.Pool, viewer: string | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return transaction(pool, 'begin isolation level repeatable read read only', async (tx) => {
    await lookAs(tx, viewer);
    memories.set(tx, { known: new Map(), waiting: new Map(), last: Promise.resolve() });
    try {
      return await fn(tx);
    } finally {
      memories.delete(tx);
    }
  });
}

/**
 * Loads by key. While `read` runs, nothing can change, so each key is loaded only once, and keys that are asked for
 * at the same moment are loaded together. During an action it always loads.
 */
export async function once<K, V>(tx: Tx, what: string, keys: K[], load: (keys: K[]) => Promise<Map<K, V>>): Promise<Map<K, V>> {
  const memory = memories.get(tx);
  if (!memory) return load(keys);
  const known = memory.known.get(what) ?? new Map<unknown, Batch['loaded']>();
  memory.known.set(what, known);
  for (const key of keys) {
    if (known.has(key)) continue;
    let batch = memory.waiting.get(what);
    if (!batch) {
      const wanted = new Set<unknown>();
      batch = { keys: wanted, loaded: new Promise((done, failed) => setImmediate(() => {
        memory.waiting.delete(what);
        load([...wanted] as K[]).then(done, failed);
      })) };
      memory.waiting.set(what, batch);
    }
    batch.keys.add(key);
    known.set(key, batch.loaded);
  }
  const found = new Map<K, V>();
  for (const key of keys) {
    const value = (await known.get(key)!).get(key);
    if (value !== undefined) found.set(key, value);
  }
  return found;
}

/** Rows whose `field` is one of the keys, `$1` in the query. They come key by key, and for one key in the order of the query. */
export async function rowsOf<T = any>(tx: Tx, field: string, keys: unknown[], sql: string): Promise<T[]> {
  const found = await once(tx, sql, [...new Set(keys)], async (some) => Map.groupBy(await rows<T>(tx, sql, [some]), (r: any) => r[field]));
  return [...found.values()].flat();
}

/** Like Promise.all, for reading: what they all need is loaded together. It ends only when all have ended. */
export async function together<T, R>(tx: Tx, list: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  if (!memories.has(tx)) return each(list, fn);
  const ended = await Promise.allSettled(list.map(fn));
  return ended.map((e) => {
    if (e.status === 'rejected') throw e.reason;
    return e.value;
  });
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
    await lookAs(tx, actor.actsFor);
    const agent = actor.agent ? await agentId(tx, actor) : null;
    const event = (await row<{ id: number }>(
      tx,
      `insert into event (person_id, agent_id, action, about, detail) values ($1, $2, $3, $4, $5)
       returning id, set_config('loom.event', id::text, true)`,
      [agent ? null : actor.actsFor, agent, action, await aboutOf(tx, input), JSON.stringify(input)],
    ))!.id;
    if (agent) {
      await tx.query(
        `insert into agent (id, name, person_id, team_id) select $1, $2, (select id from person where id = $3), (select id from team where id = $3)
         on conflict do nothing`, [agent, actor.agent, actor.actsFor],
      );
    }
    return fn(tx, event);
  });
}

/** Whose drafts can be seen from now on. For a team, those of its lead, for whom its agents write. */
async function lookAs(tx: Tx, viewer = '') {
  await tx.query(
    `select set_config('loom.viewer', concat_ws(' ', $1::text, (
       select string_agg(m.person_id, ' ') from team_member m join role r on r.id = m.role_id where m.team_id = $1 and r.approves_for = 'delivers')), true)`, [viewer],
  );
}

/** An agent is known by its name and whom it acts for. The first action adds it. */
const agentId = async (tx: Tx, actor: Actor) => (await row<{ id: string }>(
  tx, `select coalesce((select id from agent where name = $1 and coalesce(person_id, team_id) = $2), 'AG-' || nextval('item_number')) as id`, [actor.agent, actor.actsFor],
))!.id;

/** The person who is the author of what is done now. A team is represented by its lead. */
export async function authorOf(tx: Tx, actor: Actor): Promise<string> {
  const lead = await row<{ id: string }>(
    tx, `select id from person where id = $1
         union all select m.person_id from team_member m join role r on r.id = m.role_id where m.team_id = $1 and r.approves_for = 'delivers' limit 1`, [actor.actsFor],
  );
  if (!lead) throw new LoomError(`${actor.actsFor} has no lead yet, and a proposal needs a person as its author.`);
  return lead.id;
}

/** Deletes what only its author has worked on. Everything else is history. */
export async function deleteDraft(tx: Tx, sql: string, values: unknown[]) {
  await tx.query("select set_config('loom.deleting_draft', 'on', true)");
  const { rowCount } = await tx.query(sql, values);
  await tx.query("select set_config('loom.deleting_draft', '', true)");
  return rowCount ?? 0;
}

async function transaction<T>(pool: pg.Pool, begin: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  try {
    await tx.query(begin);
    const result = await fn(tx);
    await tx.query('commit');
    return result;
  } catch (error) {
    // It fails if the connection is lost, and then nothing was saved either. The first error says why.
    await tx.query('rollback').catch(() => {});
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
