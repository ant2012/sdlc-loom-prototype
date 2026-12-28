// Moves a Loom that describes the steps of a scenario to one that says where each variation leaves the normal way. It runs once.
import { rows, type Tx } from './db.ts';
import { syncOne } from './findings.ts';
import { syncApprovers } from './proposals.ts';

/** What the steps did not say, and somebody had to read. By outcome: whether it ends there. By "SC-1 SC-2": the variations of the first that lead to the second. */
export type Answers = { ends_here?: Record<string, boolean>; leads_to?: Record<string, string[]>;
  /** Evidence by its number. What only a stand-in showed is dropped, and what did not come from production says why. */
  stand_ins?: number[]; testing_environment?: Record<string, string>;
  /** For outcomes, by number, that do not say yet what proves them. */
  proofs?: Record<string, { what: string; how: string; why_not_production?: string; by_people?: boolean }[]>;
};

export async function movePoints(tx: Tx, answers: Answers) {
  const count = async (sql: string) => (await rows<{ n: number }>(tx, `select count(*)::int as n from ${sql}`))[0]!.n;
  const [outcomes, linked] = [await count('version_outcome'), await count('(select distinct scenario_version_id, scenario_id from version_next) x')];
  await tx.query(`
    drop trigger if exists agreed on version_outcome;
    alter table version_outcome rename column position to number;
    alter table version_outcome add column position int check (position > 0), add column ends_here boolean;
    update version_outcome o set position = b.at_step, ends_here = case b.goes when 'ends' then true when 'on' then false end
      from version_branch b where b.scenario_version_id = o.scenario_version_id and b.outcome_id = o.outcome_id`);
  await tx.query('update version_outcome o set ends_here = a.value::boolean from json_each_text($1) a where o.outcome_id = a.key::bigint and o.ends_here is null and o.number > 0', [JSON.stringify(answers.ends_here ?? {})]);
  // One that goes back, or that has no place, can end there or not. Nobody should guess.
  const open = await rows<{ outcome_id: number; at: string }>(tx, `
    select o.outcome_id, min(v.scenario_id || ' V' || o.number) as at from version_outcome o join scenario_version v on v.id = o.scenario_version_id
    where o.number > 0 and o.ends_here is null group by 1 order by 1`);
  if (open.length) throw new Error(`Nothing was changed. Say in the file of answers whether the scenario ends there, as {"ends_here": {"${open[0]!.outcome_id}": true}}: ${open.map((o) => `${o.outcome_id} (${o.at})`).join(', ')}.`);
  await tx.query(`
    alter table version_outcome add check (number >= 0), add check ((number = 0) = (ends_here is null)), add check (number > 0 or position is null);
    create table outcome_next (
      scenario_version_id bigint not null, outcome_id bigint not null, next_scenario_id text not null references scenario,
      primary key (scenario_version_id, outcome_id, next_scenario_id),
      foreign key (scenario_version_id, outcome_id) references version_outcome on delete cascade
    );
    create index on outcome_next (next_scenario_id)`);
  // The condition of a link is dropped: the situation of the next scenario says when it applies.
  await tx.query(`
    with named as (select split_part(key, ' ', 1) as from_id, split_part(key, ' ', 2) as to_id, substr(jsonb_array_elements_text(value), 2)::int as number from jsonb_each($1::jsonb))
    insert into outcome_next
    select distinct n.scenario_version_id, o.outcome_id, n.scenario_id
    from version_next n join scenario_version v on v.id = n.scenario_version_id join version_outcome o on o.scenario_version_id = v.id
    where case when n.condition <> '' and exists (select from named a join version_outcome x on x.scenario_version_id = v.id and x.number = a.number where a.from_id = v.scenario_id and a.to_id = n.scenario_id)
      then exists (select from named a where a.from_id = v.scenario_id and a.to_id = n.scenario_id and a.number = o.number) else o.number = 0 end`, [JSON.stringify(answers.leads_to ?? {})]);
  const now = { outcomes: await count('version_outcome'), linked: await count('(select distinct scenario_version_id, next_scenario_id from outcome_next) x') };
  if (now.outcomes !== outcomes || now.linked !== linked) throw new Error(`The move would lose something, so nothing was changed: ${outcomes} outcomes and ${linked} links before, ${now.outcomes} and ${now.linked} now.`);
  const steps = await count('version_step');
  await tx.query('drop table version_step, version_branch, version_next');
  return { ...now, at_any_time: await count('version_outcome where number > 0 and position is null'), steps_dropped: steps };
}

/** Drawbacks that people accept with a proposal, and more kinds of cases to look for. What was looked for before stays as it is. */
export async function addDrawbacks(tx: Tx) {
  await tx.query(`
    alter table proposal add column accepted_drawbacks text;
    alter table version_check drop constraint version_check_looked_for_check;
    alter table version_check add constraint version_check_looked_for_check check (looked_for in ('refused', 'failed', 'repeated', 'early', 'late', 'order', 'partly', 'amount', 'replaced', 'who', 'settings', 'afterwards'))`);
}

/**
 * Evidence says now where it came from, and does not run out any more. What only a stand-in showed is no evidence, so it is dropped.
 * Nobody should guess where the rest came from, so somebody has to say it.
 */
export async function addComesFrom(tx: Tx, { stand_ins, testing_environment, proofs = {} }: Answers) {
  const column = async (name: string) => (await rows(tx, "select 1 from information_schema.columns where table_schema = 'public' and table_name = 'evidence' and column_name = $1", [name])).length > 0;
  const sorted = await column('with_stand_in');
  const dropped = sorted ? (await rows<{ id: number }>(tx, 'select id from evidence where with_stand_in')).map((e) => e.id) : stand_ins ?? [];
  const [there] = await rows<{ n: number }>(tx, 'select count(*)::int as n from evidence');
  if (there!.n && !sorted && !stand_ins) throw new Error(`Nothing was changed. Say in the file of answers which of the ${there!.n} entries in the table "evidence" were seen only with a stand-in for a system or module, as {"stand_ins": [12, 13]}. They are no evidence and will be deleted. Use [] for none.`);
  if (there!.n && !testing_environment) throw new Error(`Nothing was changed. Say in the file of answers which entries in the table "evidence" did not come from production, and why they could not, as {"testing_environment": {"14": "Nobody can wait for this failure"}}. Use {} for none.`);
  const testing = Object.entries(testing_environment ?? {});
  const unknown = await rows<{ id: string }>(tx, 'select x.id from unnest($1::bigint[]) x(id) left join evidence e on e.id = x.id where e.id is null', [[...dropped, ...testing.map(([id]) => id)]]);
  if (unknown.length || testing.some(([, why]) => !why)) throw new Error(`Nothing was changed. These entries of the answers are not in the table "evidence", or have no reason: ${[...unknown.map((w) => w.id), ...testing.filter(([, why]) => !why).map(([id]) => id)].join(', ')}.`);
  const had = await rows<{ id: string; proven: boolean }>(tx, 'select x.id, o.id is null or exists (select from proof f where f.outcome_id = o.id) as proven from unnest($1::bigint[]) x(id) left join outcome o on o.id = x.id', [Object.keys(proofs)]);
  if (had.some((o) => o.proven)) throw new Error(`Nothing was changed. These outcomes in "proofs" do not exist, or say already what proves them: ${had.filter((o) => o.proven).map((o) => o.id).join(', ')}.`);

  // The rules, which run next, put the triggers and views back.
  await tx.query(`
    drop trigger if exists history on evidence;
    drop trigger if exists history on proof;
    create type evidence_source as enum ('production', 'testing_environment');
    alter table evidence add column source evidence_source not null default 'production', add column why_not_production text check (why_not_production <> '');
    alter table proof add column source evidence_source not null default 'production', add column why_not_production text check (why_not_production <> ''), add column by_people boolean not null default false`);
  await tx.query('delete from evidence where id = any($1::bigint[])', [dropped]);
  await tx.query("update evidence e set source = 'testing_environment', why_not_production = a.value from json_each_text($1) a where e.id = a.key::bigint", [JSON.stringify(Object.fromEntries(testing))]);
  // A proof that was only ever seen in a testing environment is one that comes from there.
  await tx.query(`
    update proof f set source = 'testing_environment', why_not_production = e.why from (select proof_id, min(why_not_production) as why from evidence group by 1 having bool_and(source = 'testing_environment')) e where e.proof_id = f.id;
    update proof set by_people = recheck_every is not null;
    alter table evidence alter column source drop default, drop column outdated_by_id cascade, drop column if exists with_stand_in cascade, add check (source = 'production' or why_not_production is not null);
    alter table proof alter column source drop default, drop column recheck_every cascade, drop column due_after_start cascade, add check (source = 'production' or why_not_production is not null)`);
  return { dropped: dropped.length, from_testing: testing.length, proofs_added: had.length };
}

/** Says what proves outcomes that did not say so. It needs the rules, so it runs after them. */
export async function addProofs(tx: Tx, proofs: Answers['proofs'] = {}) {
  await tx.query(`insert into event (action, detail) values ('upgrade', '{"to": "evidence says where it came from"}')`);
  await tx.query("select set_config('loom.event', (select max(id) from event)::text, true)");
  for (const [outcome, list] of Object.entries(proofs)) {
    for (const p of list) {
      await tx.query('insert into proof (outcome_id, what_proves_it, how_obtained, source, why_not_production, by_people) values ($1, $2, $3, $4, $5, $6)',
        [outcome, p.what, p.how, p.why_not_production ? 'testing_environment' : 'production', p.why_not_production ?? null, !!p.by_people]);
    }
  }
  // What is not decided yet has to build on what was seen, like everything new.
  const event = (await rows<{ id: number }>(tx, 'select max(id) as id from event'))[0]!.id;
  for (const { id } of await rows<{ id: string }>(tx, "select id from proposal where state in ('draft', 'open') order by event_id, id")) await syncOne(tx, event, id);
}

/** A new variation no longer changes the order of the others, so an open proposal can need other people. It needs the rules, so it runs after them. */
export async function moveApprovers(tx: Tx) {
  await tx.query(`insert into event (action, detail) values ('upgrade', '{"to": "where variations leave the normal way"}')`);
  await tx.query("select set_config('loom.event', (select max(id) from event)::text, true)");
  for (const { id } of await rows<{ id: string }>(tx, "select id from proposal where state = 'open' order by event_id, id")) await syncApprovers(tx, id);
}
