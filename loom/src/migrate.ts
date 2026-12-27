// Moves a Loom that describes the steps of a scenario to one that says where each variation leaves the normal way. It runs once.
import { rows, type Tx } from './db.ts';
import { syncApprovers } from './proposals.ts';

/** What the steps did not say, and somebody had to read. By outcome: whether it ends there. By "SC-1 SC-2": the variations of the first that lead to the second. */
export type Answers = { ends_here?: Record<string, boolean>; leads_to?: Record<string, string[]>; stand_ins?: number[] };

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

/** Evidence did not say whether a stand-in was used. Nobody should guess, so somebody has to say it for what is there. */
export async function addStandIns(tx: Tx, { stand_ins }: Answers) {
  const [there] = await rows<{ n: number }>(tx, 'select count(*)::int as n from evidence');
  if (there!.n && !stand_ins) throw new Error(`Nothing was changed. Say in the file of answers which of the ${there!.n} entries in the table "evidence" were seen with a stand-in for a system or module, as {"stand_ins": [12, 13]}. Use [] for none.`);
  const wrong = await rows<{ id: string }>(tx, "select x.id from unnest($1::bigint[]) x(id) left join evidence e on e.id = x.id where e.id is null or e.observed = ''", [stand_ins ?? []]);
  if (wrong.length) throw new Error(`Nothing was changed. These entries of "stand_ins" are not there, or do not say what was observed: ${wrong.map((w) => w.id).join(', ')}.`);
  // What was seen is kept as it is. The rules, which run next, put this back.
  await tx.query('drop trigger if exists history on evidence');
  await tx.query('alter table evidence add column with_stand_in boolean not null default false');
  await tx.query('update evidence set with_stand_in = true where id = any($1::bigint[])', [stand_ins ?? []]);
  await tx.query("alter table evidence add check (not with_stand_in or observed <> '')");
}

/** A new variation no longer changes the order of the others, so an open proposal can need other people. It needs the rules, so it runs after them. */
export async function moveApprovers(tx: Tx) {
  await tx.query(`insert into event (action, detail) values ('upgrade', '{"to": "where variations leave the normal way"}')`);
  await tx.query("select set_config('loom.event', (select max(id) from event)::text, true)");
  for (const { id } of await rows<{ id: string }>(tx, "select id from proposal where state = 'open' order by event_id, id")) await syncApprovers(tx, id);
}
