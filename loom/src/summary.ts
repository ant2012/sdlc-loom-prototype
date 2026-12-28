// Numbers for the charts. They say what is described and how it is known, never how complete it is: nobody can know that.
import { rows, row, type Tx } from './db.ts';
import { Graph, PAGE, unique, type Item } from './graph.ts';
import { talkedAbout } from './scenarios.ts';

/** What the latest look at each statement showed, and where. Production goes before a testing environment. */
const statements = `
  with links as materialized (select version_id, item_id from version_link where item_id = any($1) and kind in ('process', 'module', 'team')),
  live as materialized (
    select n.id, n.scenario_id from scenario_now n where n.state not in ('withdrawn', 'retired') and $2::text is null
      and ($1::text[] is null or n.scenario_id = any($1)
        or n.id in (select version_id from links))
    union all select v.id, v.scenario_id from version_now v where v.proposal_id = $2),
  used as materialized (select distinct o.outcome_id from version_outcome o join live on live.id = o.scenario_version_id),
  seen as (select f.outcome_id, (array_agg(e.matches order by e.source, e.observed_at desc, e.id desc))[1] as matches, min(e.source) as source from evidence e join proof f on f.id = e.proof_id where f.outcome_id in (select outcome_id from used) group by 1),
  read as (select distinct outcome_id from outcome_source where outcome_id in (select outcome_id from used)),
  wrong as (select distinct version_id, outcome_id from version_wrong),
  told as (
    select live.id, live.scenario_id, w.outcome_id is not null as wrong,
      case when not s.matches then 'differs' when s.matches then s.source::text when r.outcome_id is not null then 'read' else 'nothing' end as known
    from live join version_outcome o on o.scenario_version_id = live.id
    left join seen s on s.outcome_id = o.outcome_id
    left join read r on r.outcome_id = o.outcome_id
    left join wrong w on w.version_id = live.id and w.outcome_id = o.outcome_id)`;

/** What a company consists of, in the order it is shown. */
const described = ['domain', 'product', 'audience', 'process', 'system', 'module', 'contract', 'team', 'person'];

/** The processes, modules, and teams whose scenarios count for an item. */
function partsOf(graph: Graph, { id, kind }: Item): string[] {
  switch (kind) {
    case 'domain': return [...graph.from(id, 'parent_of').flatMap((i) => partsOf(graph, graph.item(i)))];
    case 'system': return graph.from(id, 'consists_of');
    case 'product': return unique(graph.to(id, 'serves').flatMap((p) => graph.withParts(p)));
    case 'process': return graph.withParts(id);
    case 'person': case 'team': return graph.concerns(id);
    default: return [id];
  }
}

export async function summary(tx: Tx, about?: string) {
  const graph = await Graph.load(tx);
  const item = about ? graph.find(about) : undefined;
  const scope = item?.kind === 'proposal' ? [null, item.id] : [item ? partsOf(graph, item) : null, null];
  const all = (await row<Record<'scenarios' | 'statements' | 'looks_wrong' | 'production' | 'testing_environment' | 'read' | 'differs' | 'nothing', number>>(
    tx, `${statements} select count(distinct scenario_id) as scenarios, count(*) as statements, count(*) filter (where wrong) as looks_wrong,
      ${['production', 'testing_environment', 'read', 'differs', 'nothing'].map((k) => `count(*) filter (where known = '${k}') as ${k}`).join(', ')} from told`, scope,
  ))!;
  const { production, testing_environment, read, differs, nothing, ...counts } = all;
  const result = { ...counts, known: { production, testing_environment, read, differs, nothing } };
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
  const byState = async (from: string) => Object.fromEntries((await rows<{ state: string; n: number }>(tx, `select state, count(*) as n from ${from} group by 1 order by 1`)).map((r) => [r.state, r.n]));
  const talks = await talkedAbout(tx);
  const sum = (key: 'all' | 'open') => talks.reduce((n, t) => n + t[key], 0);
  const { decisions } = (await row<{ decisions: number }>(tx, "select count(*) as decisions from proposal where state = 'agreed'"))!;
  const { agents } = (await row<{ agents: number }>(tx, 'select count(*) as agents from agent'))!;
  const kinds = await rows<{ kind: string; n: number }>(tx, `select kind, count(*) as n from item where kind = any($1) group by 1`, [described]);
  return {
    ...result, waiting_for_approval: waiting, open_questions: sum('open'), not_covered: gaps, decisions,
    proposals: await byState("proposal where state <> 'draft' or sees(author_id)"), tickets: await byState("(select case when is_closed then 'closed' else 'open' end as state from ticket) t"), conversations: { all: sum('all'), open: sum('open') },
    company: Object.fromEntries(described.map((kind) => [kind, kinds.find((k) => k.kind === kind)?.n ?? 0])), agents, processes: list,
  };
}
