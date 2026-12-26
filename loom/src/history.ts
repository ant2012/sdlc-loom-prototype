// Who did what, and which agents there are.
import { rows, type Tx } from './db.ts';
import { Graph, PAGE, type ItemKind, type Page } from './graph.ts';
import { who } from './scenarios.ts';

/** The action that describes each kind of item. It names them, because they may have no ID yet. */
const describes: Partial<Record<ItemKind, string>> = {
  domain: 'describe_products', product: 'describe_products', audience: 'describe_products', process: 'describe_process',
  system: 'describe_systems', module: 'describe_systems', contract: 'describe_contract', team: 'describe_organization', person: 'describe_organization',
};

/** What was done to one item, the latest first. It does not repeat what was written. */
export async function readHistory(tx: Tx, input: { about: string; skip?: number }): Promise<Page<unknown>> {
  const graph = await Graph.load(tx);
  const item = graph.find(input.about);
  const list = await rows(
    tx,
    `select e.id, e.at, e.action, e.about, e.agent, e.acts_for, e.detail->>'answer' as answer, count(*) over () as total from event_by e
     where (e.about = $1 or e.id = $2 or upper(e.detail->>'scenario') = $1
         or e.action = $3 and jsonb_path_exists(e.detail, '$.**.name ? (@ == $name || @ == $id)', $4)
         or e.action = 'record_module_version' and e.detail->>'module' = any($5)
         or e.action = 'link_items' and jsonb_path_exists(e.detail, '$.** ? (@ == $name || @ == $id)', $4))
       -- Someone else's draft stays unseen.
       and (e.about is null or exists (select from item i where i.id = e.about))
     order by e.id desc limit ${PAGE} offset $6`,
    [item.id, item.event_id, describes[item.kind] ?? null, JSON.stringify({ name: item.name, id: item.id }), [item.id, item.name, graph.fullName(item.id)], input.skip ?? 0],
  );
  return {
    total: list[0]?.total ?? 0,
    found: list.map((e) => ({
      at: e.at, by: who(graph, e), action: e.action, ...(e.action === 'answer' && e.answer && { answer: e.answer }), ...(e.about && e.about !== item.id && { in: graph.brief(e.about) }),
    })),
  };
}

/** The agents that ever did something, the busiest first. The first action of an agent adds it. */
export async function listAgents(tx: Tx, input: { skip?: number }): Promise<Page<unknown>> {
  const graph = await Graph.load(tx);
  const list = await rows(
    tx,
    `select a.id, a.name, coalesce(a.person_id, a.team_id) as acts_for, count(*) over () as total, e.actions, e.last_at, e.did
     from agent a cross join lateral (
       select sum(n)::int as actions, max(last) as last_at, (array_agg(jsonb_build_object('action', action, 'n', n) order by n desc, action))[1:5] as did
       from (select action, count(*) as n, max(at) as last from event where agent_id = a.id group by action) x) e
     order by e.actions desc nulls last, a.id limit ${PAGE} offset $1`, [input.skip ?? 0],
  );
  return { total: list[0]?.total ?? 0, found: list.map(({ total, acts_for, ...a }) => ({ ...a, acts_for: graph.brief(acts_for) })) };
}
