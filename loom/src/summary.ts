// Numbers for the charts. They say what is described and how it is known, never how complete it is: nobody can know that.
import { rows, row, type Tx } from './db.ts';
import { Graph, PAGE, type Item } from './graph.ts';
import { talkedAbout } from './scenarios.ts';

/** What the latest look at each statement showed. "Seen" means at least once: later versions of the software may need another look. */
const statements = `
  with live as (
    select n.id, n.scenario_id from scenario_now n where n.state not in ('withdrawn', 'retired') and $2::text is null
      and ($1::text[] is null or n.scenario_id = any($1)
        or exists (select from version_link l where l.version_id = n.id and l.item_id = any($1) and l.kind in ('process', 'module', 'team')))
    union all select v.id, v.scenario_id from version_now v where v.proposal_id = $2 and v.state not in ('withdrawn', 'revised')),
  proof as (
    select e.statement_id, (array_agg(e.result order by e.id desc) filter (where e.kind <> 'source' and e.result <> 'cannot_tell'))[1] as seen,
      (array_agg(e.result order by e.id desc) filter (where e.kind = 'source' and e.result <> 'cannot_tell'))[1] as read
    from evidence e where e.statement_id in (select vs.statement_id from version_statement vs join live on live.id = vs.version_id) group by 1),
  wrong as (select distinct version_id, statement_id from version_wrong),
  told as (
    select live.id, live.scenario_id, w.statement_id is not null as wrong,
      case when p.seen = 'differs' then 'differs' when p.seen = 'matches' then 'seen' when p.read = 'differs' then 'differs' when p.read = 'matches' then 'read' else 'nothing' end as known
    from live join version_statement vs on vs.version_id = live.id
    left join proof p on p.statement_id = vs.statement_id
    left join wrong w on w.version_id = live.id and w.statement_id = vs.statement_id)`;

/** What a company consists of, in the order it is shown. */
const described = ['product', 'domain', 'process', 'system', 'module', 'contract', 'team', 'person'];

/** The processes, modules, and teams whose scenarios count for an item. */
function partsOf(graph: Graph, { id, kind }: Item): string[] {
  switch (kind) {
    case 'domain': return [id, ...graph.from(id, 'parent_of').flatMap((i) => partsOf(graph, graph.item(i)))];
    case 'system': return graph.from(id, 'consists_of');
    case 'product': return graph.to(id, 'serves');
    case 'person': case 'team': return graph.concerns(id);
    default: return [id];
  }
}

export async function summary(tx: Tx, about?: string) {
  const graph = await Graph.load(tx);
  const item = about ? graph.find(about) : undefined;
  const scope = item?.kind === 'proposal' ? [null, item.id] : [item ? partsOf(graph, item) : null, null];
  const all = (await row<Record<'scenarios' | 'statements' | 'looks_wrong' | 'seen' | 'read' | 'differs' | 'nothing', number>>(
    tx, `${statements} select count(distinct scenario_id) as scenarios, count(*) as statements, count(*) filter (where wrong) as looks_wrong,
      ${['seen', 'read', 'differs', 'nothing'].map((k) => `count(*) filter (where known = '${k}') as ${k}`).join(', ')} from told`, scope,
  ))!;
  const { seen, read, differs, nothing, ...counts } = all;
  const result = { ...counts, known: { seen, read, differs, nothing } };
  if (item && !['domain', 'system', 'product', 'person', 'team'].includes(item.kind)) return result;

  const processes = await rows<{ id: string; scenarios: number; statements: number; looks_wrong: number; total: number }>(
    tx, `${statements} select l.item_id as id, count(distinct t.scenario_id) as scenarios, count(*) as statements, count(*) filter (where t.wrong) as looks_wrong,
      count(*) over () as total from told t join version_link l on l.version_id = t.id and l.kind = 'process' and ($3::text[] is null or l.item_id = any($3))
      group by 1 order by looks_wrong desc, statements desc, id limit ${PAGE}`,
    // A scenario can belong to a process of another domain as well.
    [...scope, item && ['domain', 'product'].includes(item.kind) ? scope[0] : null],
  );
  const list = { total: processes[0]?.total ?? 0, found: processes.map(({ total, id, ...p }) => ({ ...graph.brief(id), ...p })) };
  if (item) return { ...result, processes: list };
  const { waiting } = (await row<{ waiting: number }>(tx, "select count(*) as waiting from scenario_now where state = 'proposed'"))!;
  const { gaps } = (await row<{ gaps: number }>(tx, 'select count(*) as gaps from uncovered_part'))!;
  const byState = async (table: 'proposal' | 'ticket') => Object.fromEntries(
    (await rows<{ state: string; n: number }>(tx, `select state, count(*) as n from ${table} group by 1 order by 1`)).map((r) => [r.state, r.n]),
  );
  const talks = await talkedAbout(tx);
  const sum = (key: 'all' | 'open') => talks.reduce((n, t) => n + t[key], 0);
  const { decisions } = (await row<{ decisions: number }>(tx, 'select count(*) as decisions from decision'))!;
  const kinds = await rows<{ kind: string; n: number }>(tx, `select kind, count(*) as n from item where kind = any($1) group by 1`, [described]);
  return {
    ...result, waiting_for_approval: waiting, open_questions: sum('open'), not_covered: gaps, decisions,
    proposals: await byState('proposal'), tickets: await byState('ticket'), conversations: { all: sum('all'), open: sum('open') },
    company: Object.fromEntries(described.map((kind) => [kind, kinds.find((k) => k.kind === kind)?.n ?? 0])), processes: list,
  };
}
