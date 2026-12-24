// Fills a Loom with a large invented company and measures how long pages and actions take.
// Run: npm run test:big. Set LOOM_KEEP=1 to keep the database and look at it in the UI.
import { readFile } from 'node:fs/promises';
import { apiHandler } from '../src/api.ts';
import { databaseUrl, openPool } from '../src/db.ts';
import { serve } from '../src/main.ts';
import { setup } from '../src/setup.ts';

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
insert into item (id, kind, name, team_type, fictional, event_id)
  select 'PE-B' || n, 'person'::item_kind, 'Person ' || n, null, true, 1 from generate_series(1, 5000) n
  union all select 'TE-B' || n, 'team', 'Team ' || n, 'dev', true, 1 from generate_series(1, 500) n
  union all select 'PD-B' || n, 'product', 'Product ' || n, null, true, 1 from generate_series(1, 100) n
  union all select 'BP-B' || n, 'process', 'Process ' || n, null, false, 1 from generate_series(1, 200) n
  union all select 'SY-B' || n, 'system', 'System ' || n, null, false, 1 from generate_series(1, 150) n
  union all select 'MO-B' || n, 'module', 'Module ' || n, null, false, 1 from generate_series(1, 1500) n
  union all select 'SC-B' || n, 'scenario', 'Scenario ' || n || ' ' || words(n, 6), null, false, 1 from generate_series(1, 5200) n
  union all select 'PP-B' || n, 'proposal', 'Proposal ' || n || ' ' || words(-n, 4), null, false, 1 from generate_series(0, 200) n;
insert into link (kind, from_id, to_id, event_id)
  select 'member_of'::link_kind, 'PE-B' || n, 'TE-B' || (1 + n % 500), 1 from generate_series(1, 5000) n
  union all select 'leads', 'PE-B' || n, 'TE-B' || (1 + n % 500), 1 from generate_series(1, 500) n
  union all select 'approves', 'PE-B' || (1000 + n), 'BP-B' || n, 1 from generate_series(1, 200) n
  union all select 'approves', 'PE-B' || (2000 + n), 'PD-B' || n, 1 from generate_series(1, 100) n
  union all select 'serves', 'BP-B' || n, 'PD-B' || (1 + (n * k) % 100), 1 from generate_series(1, 200) n, generate_series(1, 3) k where k = 1 or (n * k) % 100 <> n % 100 and (k = 2 or (n * 3) % 100 <> (n * 2) % 100)
  union all select 'consists_of', 'SY-B' || (1 + n % 150), 'MO-B' || n, 1 from generate_series(1, 1500) n
  union all select 'delivers', 'TE-B' || (1 + n % 500), 'MO-B' || n, 1 from generate_series(1, 1500) n
  on conflict do nothing;
insert into proposal (id, scenario_kind, why, state, event_id)
  select 'PP-B' || n, case when n = 0 then 'existing' else 'change' end, 'Invented', case when n = 0 then 'agreed' else 'open' end, 1 from generate_series(0, 200) n;
insert into version (scenario_id, proposal_id, title, situation, event_id)
  select 'SC-B' || n, 'PP-B0', 'Scenario ' || n || ' ' || words(n, 6), words(n + 100000, 18), 1 from generate_series(1, 5200) n order by n;
insert into version_state (version_id, state, event_id) select id, 'in_effect', 1 from version;
-- 200 open proposals that change one scenario each
insert into proposal_item (proposal_id, scenario_id, action, event_id) select 'PP-B' || n, 'SC-B' || n * 20, 'change', 1 from generate_series(1, 200) n;
insert into version (scenario_id, proposal_id, based_on, title, situation, event_id)
  select v.scenario_id, i.proposal_id, v.id, v.title || ' changed', v.situation, 1 from proposal_item i join version v on v.scenario_id = i.scenario_id;
insert into version_link (version_id, kind, item_id)
  select id, 'process', 'BP-B' || (1 + substr(scenario_id, 5)::int % 200) from version
  union all select id, 'module', 'MO-B' || (1 + substr(scenario_id, 5)::int * k % 1500) from version, generate_series(1, 2) k
  union all select id, 'refers_to', 'SC-B' || substr(scenario_id, 5)::int - 1 from version where substr(scenario_id, 5)::int % 3 = 1 and scenario_id <> 'SC-B1'
  on conflict do nothing;
insert into statement (condition, result, proof, event_id)
  select case when k = 0 then '' else words(n * 10 + k, 6) end, n || ' ' || k || ' ' || words(n * 10 + k + 500000, 10), 'Run it', 1
  from generate_series(1, 5400) n, generate_series(0, 6) k order by n, k;
insert into version_statement (version_id, statement_id, key, position)
  select v.id, s.id, case when k = 0 then 'outcome' else 'V' || k end, k
  from version v, generate_series(0, 6) k, lateral (select (v.id - 1) * 7 + k + 1 as id) s;
insert into evidence (statement_id, kind, reference, result, seen_on, event_id) select id, 'source', 'code.rb:1', 'matches', '1', 1 from statement;
insert into message (about, kind, body, event_id) select 'PP-B' || 1 + n % 200, 'question', 'Is this right? ' || words(n, 5), 1 from generate_series(1, 300) n;
insert into module_version (module_id, name, event_id) select 'MO-B' || n, 'r2', 1 from generate_series(1, 1500, 5) n;
insert into item (id, kind, name, event_id) select 'UN-B' || n, 'need', 'Need ' || n, 1 from generate_series(1, 1000) n;
insert into need (id, stakeholder, words, why, event_id, about) select 'UN-B' || n, 'PE-B' || n, words(n, 12), 'Invented', 1, 'BP-B' || (1 + n % 200) from generate_series(1, 1000) n;
insert into ticket (id, title, state, team_id, event_id) select 'T-' || n, 'Ticket ' || n, 'open', 'TE-B' || (1 + n % 500), 1 from generate_series(1, 2000) n;
insert into ticket_reference select 'T-' || n, 'SC-B' || n, (select max(id) from version where scenario_id = 'SC-B' || n and proposal_id = 'PP-B0'), 1 from generate_series(1, 1500) n;
drop function words;
`);
await pool.query(await readFile(new URL('../db/search.sql', import.meta.url), 'utf8'));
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
