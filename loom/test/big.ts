// Fills a Loom with a large invented company and measures how long pages and actions take.
// Run: npm run test:big. Set LOOM_KEEP=1 to keep the database and look at it in the UI.
import { apiHandler } from '../src/api.ts';
import { databaseUrl, openPool } from '../src/db.ts';
import { serve } from '../src/main.ts';
import { setup, upgrade } from '../src/setup.ts';

const LIMIT = 600; // milliseconds. More is felt as a delay
const name = 'loom_big';
const admin = openPool();
await admin.query(`drop database if exists ${name}`);
await admin.query(`create database ${name}`);
const pool = openPool(databaseUrl.replace(/\/\w+$/, `/${name}`));
pool.on('error', () => {}); // The database is dropped while connections are open.
await setup(pool, 'Sam Starter');

// Text from a few hundred words, so scenarios are about as alike as real ones.
await pool.query(`
create function words(seed int, n int) returns text language sql immutable as $$
  select string_agg((array['customer','staff','order','refund','store','credit','parcel','warehouse','invoice','payment','return','item','price','email',
    'address','voucher','supplier','contract','claim','policy','account','transfer','statement','branch','card','limit','loan','interest','ticket','visit',
    'route','driver','delivery','stock','shelf','label','discount','season','gift','member','points','renewal','reminder','notice','approval','report','audit',
    'tax','rate','currency','exchange','deposit','balance','fee','charge','document','signature','identity','check','alert','schedule','shift','booking','room',
    'guest','table','menu','kitchen','meter','reading','tariff','outage','repair','engineer','part','warranty','recall','batch','sample','test','result'])
    [1 + (hashint8(seed::bigint * 1000 + k) & 2147483647) % 82], ' ') from generate_series(1, n) k $$;
insert into person (id, name, fictional, event_id) select 'PE-B' || n, 'Person ' || n, true, 1 from generate_series(1, 5000) n;
insert into team (id, name, type, fictional, event_id) select 'TE-B' || n, 'Team ' || n, 'dev', true, 1 from generate_series(1, 500) n;
insert into team (id, name, fictional, event_id) select 'TE-O' || n, 'Owners ' || n, true, 1 from generate_series(1, 300) n;
insert into business_domain (id, name, event_id) select 'DO-B' || n, 'Domain ' || n, 1 from generate_series(1, 10) n;
insert into product (id, business_domain_id, name, fictional, event_id) select 'PD-B' || n, 'DO-B' || (1 + n % 10), 'Product ' || n, true, 1 from generate_series(1, 100) n;
insert into audience (id, product_id, users, is_everyone, event_id) select 'AU-B' || n, 'PD-B' || n, 'Everyone', true, 1 from generate_series(1, 100) n;
insert into business_process (id, name, event_id) select 'BP-B' || n, 'Process ' || n, 1 from generate_series(1, 200) n;
insert into system (id, name, event_id) select 'SY-B' || n, 'System ' || n, 1 from generate_series(1, 150) n;
insert into module (id, system_id, name, event_id) select 'MO-B' || n, 'SY-B' || (1 + n % 150), 'Module ' || n, 1 from generate_series(1, 1500) n;
insert into module_version (module_id, name, released_at, event_id) select 'MO-B' || n, 'r1', now(), 1 from generate_series(1, 1500) n;
insert into team_member (team_id, person_id, role_id, event_id)
  select 'TE-B' || (1 + n % 500), 'PE-B' || n, (select id from role where name = case when n <= 500 then 'Team lead' else 'Member' end), 1 from generate_series(1, 5000) n
  union all select 'TE-O' || n, 'PE-B' || case when n <= 200 then 1000 + n else 1800 + n end, r.id, 1 from generate_series(1, 300) n, role r where r.name in ('Product owner', 'Team lead');
insert into team_responsibility (team_id, kind, product_id, business_process_id, module_id, event_id)
  select 'TE-O' || n, 'owns'::responsibility_kind, null, 'BP-B' || n, null, 1 from generate_series(1, 200) n
  union all select 'TE-O' || 200 + n, 'owns', 'PD-B' || n, null, null, 1 from generate_series(1, 100) n
  union all select 'TE-B' || (1 + n % 500), 'delivers', null, null, 'MO-B' || n, 1 from generate_series(1, 1500) n;
insert into process_product (business_process_id, product_id, event_id) select 'BP-B' || n, 'PD-B' || (1 + (n * k) % 100), 1 from generate_series(1, 200) n, generate_series(1, 3) k on conflict do nothing;

-- One agreed proposal with everything in effect, and 200 open ones that change one scenario each.
insert into proposal (id, title, author_id, rationale, state, agreed_at, usual_behavior, event_id)
  select 'PP-B' || n, 'Proposal ' || n || ' ' || words(-n, 4), 'PE-1', 'Invented', (case when n = 0 then 'agreed' else 'open' end)::proposal_state, case when n = 0 then now() end,
    (case when n = 0 then 'existing' else 'changed' end)::behavior_kind, 1 from generate_series(0, 200) n;
insert into scenario (id, name, event_id) select 'SC-B' || n, 'Scenario ' || n || ' ' || words(n, 6), 1 from generate_series(1, 5200) n;
insert into scenario_version (scenario_id, name, situation, event_id)
  select 'SC-B' || n, 'Scenario ' || n || ' ' || words(n, 6), words(n + 100000, 18), 1 from generate_series(1, 5200) n order by n;
insert into scenario_version (scenario_id, previous_version_id, name, situation, event_id)
  select v.scenario_id, v.id, v.name || ' changed', v.situation, 1 from generate_series(1, 200) n join scenario_version v on v.scenario_id = 'SC-B' || n * 20 order by n;
insert into proposal_change (proposal_id, kind, behavior, scenario_version_id, event_id)
  select 'PP-B' || case when previous_version_id is null then 0 else substr(scenario_id, 5)::int / 20 end, (case when previous_version_id is null then 'add' else 'change' end)::change_kind,
    (case when previous_version_id is null then 'existing' else 'changed' end)::behavior_kind, id, 1 from scenario_version order by id;
insert into proposal_change_module (proposal_change_id, module_id)
  select c.id, 'MO-B' || (1 + substr(v.scenario_id, 5)::int * k % 1500) from proposal_change c join scenario_version v on v.id = c.scenario_version_id, generate_series(1, 2) k on conflict do nothing;
insert into scenario_dependency select id, 'SC-B' || substr(scenario_id, 5)::int - 1 from scenario_version where substr(scenario_id, 5)::int % 3 = 1 and scenario_id <> 'SC-B1';
insert into process_scenario (business_process_id, scenario_id, event_id) select 'BP-B' || (1 + n % 200), 'SC-B' || n, 1 from generate_series(1, 5200) n;
insert into process_scenario_product (business_process_id, scenario_id, product_id, event_id) select s.business_process_id, s.scenario_id, p.product_id, 1 from process_scenario s join process_product p using (business_process_id);
insert into in_effect (scenario_version_id, business_process_id, audience_id, event_id)
  select v.id, s.business_process_id, a.id, 1 from scenario_version v join process_scenario_product s on s.scenario_id = v.scenario_id join audience a on a.product_id = s.product_id where v.previous_version_id is null;
insert into in_effect_module select i.id, m.module_id from in_effect i join proposal_change c on c.scenario_version_id = i.scenario_version_id join proposal_change_module m on m.proposal_change_id = c.id;
insert into outcome (situation, expected_outcome, event_id)
  select case when k > 0 then words(n * 10 + k, 6) end, n || ' ' || k || ' ' || words(n * 10 + k + 500000, 10), 1 from generate_series(1, 5400) n, generate_series(0, 6) k order by n, k;
insert into version_outcome select v.id, (v.id - 1) * 7 + k + 1, k, nullif(k, 0), case when k > 0 then k % 2 = 0 end from scenario_version v, generate_series(0, 6) k;
update scenario_version set number = 1 where previous_version_id is null;
insert into outcome_source (outcome_id, where_read, other_version, event_id) select id, 'code.rb:1', '1', 1 from outcome;
insert into proof (outcome_id, what_proves_it, how_obtained, event_id) select id, 'It is seen', 'Run it', 1 from outcome;
insert into evidence (proof_id, business_process_id, audience_id, module_version_id, matches, where_observed, event_id)
  select f.id, i.business_process_id, i.audience_id, m.id, true, 'spec', 1 from in_effect i join version_outcome o on o.scenario_version_id = i.scenario_version_id and o.number < 3
  join proof f on f.outcome_id = o.outcome_id join in_effect_module x on x.in_effect_id = i.id join module_version m on m.module_id = x.module_id where i.scenario_version_id % 5 = 0;
insert into module_version (module_id, name, event_id) select 'MO-B' || n, 'r2', 1 from generate_series(1, 1500, 5) n;
update evidence e set outdated_by_id = n.id from module_version m join module_version n on n.module_id = m.module_id and n.name = 'r2' where m.id = e.module_version_id;
insert into finding (proposal_id, kind, description, event_id) select 'PP-B' || 1 + n % 200, 'question', 'Is this right? ' || words(n, 5), 1 from generate_series(1, 300) n order by n;
insert into message (kind, proposal_id, finding_id, text, person_id, event_id) select 'question', proposal_id, id, description, 'PE-1', 1 from finding;
insert into user_need (id, name, text, why, team_id, recorded_by_id, event_id) select 'UN-B' || n, 'Need ' || n, words(n, 12), 'Invented', 'TE-B' || (1 + n % 500), 'PE-1', 1 from generate_series(1, 1000) n;
insert into user_need_process select 'UN-B' || n, 'BP-B' || (1 + n % 200), 1 from generate_series(1, 1000) n;
insert into ticket (tracker_reference, title, is_closed, team_id, event_id) select 'T-' || n, 'Ticket ' || n, false, 'TE-B' || (1 + n % 500), 1 from generate_series(1, 2000) n order by n;
insert into ticket_reference (ticket_id, scenario_id, event_id) select t.id, 'SC-B' || substr(tracker_reference, 3), 1 from ticket t where substr(tracker_reference, 3)::int <= 1500;
insert into event (person_id, action, about, detail) select 'PE-1', case when n % 50 = 0 then 'describe_process' else 'revise_statements' end, case when n % 50 > 0 then 'PP-B' || 1 + n % 200 end,
  case when n % 50 = 0 then jsonb_build_object('name', 'Process ' || n % 1000) else jsonb_build_object('scenario', 'SC-B' || n % 5000) end from generate_series(1, 100000) n;
drop function words;
`);
await upgrade(pool); // The index of the texts.
await pool.query('analyze');

const api = await serve(apiHandler(pool), 0);
let slow = 0;
const measure = async (what: string, path: string, person?: string, body?: unknown) => {
  const start = performance.now();
  const response = await fetch(`http://127.0.0.1:${api.port}/api${path}`, {
    signal: AbortSignal.timeout(20_000),
    ...(body !== undefined && { method: 'POST', headers: { 'content-type': 'application/json', 'x-loom-person': person! }, body: JSON.stringify(body) }),
  }).catch(() => undefined);
  const size = response ? (await response.text()).length : 0;
  const time = performance.now() - start;
  if (!response?.ok || time > LIMIT) slow += 1;
  console.log(`${what.padEnd(34)} ${response ? `${time.toFixed(0).padStart(6)} ms ${(size / 1000).toFixed(0).padStart(6)} kB` : '   no answer in 20 s'}${response?.ok ? '' : ' FAILED'}`);
};
await measure('Numbers for the charts', '/summary');
await measure('Numbers for one team', '/summary?about=TE-B20');
await measure('Open questions', '/questions');
await measure('Known gaps', '/not-covered');
await measure('One scenario', '/scenarios/SC-B2000');
await measure('Scenarios', '/scenarios');
await measure('Scenarios, by words', '/scenarios?words=customer%20gets%20store%20credit');
await measure('Scenarios of a process', '/scenarios?process=BP-B5');
await measure('One proposal', '/proposals/PP-B100');
await measure('Proposals', '/proposals');
await measure('Attention of a product owner', '/attention/PE-B2010');
await measure('Attention of a team lead', '/attention/PE-B20');
await measure('Attention of a developer', '/attention/PE-B4000');
await measure('People', '/items?kind=person');
await measure('Systems', '/items?kind=system');
await measure('Processes, as a tree', '/tree?view=business');
for (const [kind, id] of [['domain', 'DO-B2'], ['system', 'SY-B2']]) {
  await measure(`Scenarios of a ${kind}, by words`, `/scenarios?${kind}=${id}&words=customer%20gets`);
  await measure(`Search in a ${kind}`, `/items?inside=${id}&words=1`);
}
await measure('History of a scenario', '/history?about=SC-B2000');
await measure('History of a process', '/history?about=BP-B5');
await measure('Agents', '/agents');
await measure('One team', '/items/TE-B20');
await measure('Without anyone responsible', '/gaps');
await measure('Pointed out', '/points');
await measure('Pointed out to one person', '/points?concerns=PE-B1010');
await measure('Needs', '/needs');
await measure('Decisions', '/decisions');
await measure('Tickets', '/tickets');
await measure('Action: give an opinion', '/proposals/PP-B100/opinions', 'PE-B1', { opinion: 'Fine' });
// Scenario 2000 belongs to process 1, which person 1001 approves.
await measure('Action: approve', '/proposals/PP-B100/answer', 'PE-B1001', { revision: 1, answer: 'approve' });

if (!process.env.LOOM_KEEP) await admin.query(`drop database ${name} with (force)`);
if (slow) console.log(`${slow} took longer than ${LIMIT} ms, or failed.`);
// Leaves at once, also when an abandoned request is still being worked on.
process.exit(slow ? 1 : 0);
