// User needs: what became of them, and how they relate.
import { authorOf, LoomError, refusedForAgents, row, rows, rowsOf, type Actor, type Tx } from './db.ts';
import { Graph, newId, PAGE, unique, type Page } from './graph.ts';
import { notify } from './people.ts';
import { changesOf, openForEditing } from './proposals.ts';
import { who } from './scenarios.ts';

export type NeedState = 'unanswered' | 'proposed' | 'agreed' | 'in_effect' | 'declined';

/** The product owners of the processes a need is about, or of the products they serve. */
export const ownersOfNeed = (graph: Graph, processes: string[]) => unique(processes.flatMap((p) => {
  const own = graph.owners(p);
  return own.length ? own : graph.products(p).flatMap((x) => graph.owners(x));
}));

const processesOf = async (tx: Tx, need: string) => (await rows<{ id: string }>(tx, 'select business_process_id as id from user_need_process where user_need_id = $1 order by event_id, business_process_id', [need])).map((r) => r.id);

export async function recordNeed(
  tx: Tx, event: number, actor: Actor, input: { title: string; words: string; why: string; team?: string; processes: string[] },
) {
  const graph = await Graph.load(tx);
  const team = input.team ? graph.find(input.team, 'team').id : null;
  const processes = unique(input.processes.map((p) => graph.find(p, 'process').id));
  if (!processes.length) throw new LoomError('Say which business process it is about, so that somebody can answer it.');
  const id = await newId(tx, 'need');
  await tx.query('insert into user_need (id, name, text, why, team_id, recorded_by_id) values ($1, $2, $3, $4, $5, $6)', [id, input.title, input.words, input.why, team, await authorOf(tx, actor)]);
  for (const p of processes) await tx.query('insert into user_need_process (user_need_id, business_process_id) values ($1, $2)', [id, p]);
  await notify(tx, event, ownersOfNeed(graph, processes), id, `${team ? graph.item(team).name : 'A customer'} needs something: ${input.title}`);
  const alike = await rows<{ id: string }>(tx, 'select id from user_need where id <> $1 order by similarity(text, $2) desc, id limit 3', [id, input.words]);
  return { need: id, ...(alike.length && { check_whether_these_ask_for_the_same: alike.map((a) => graph.brief(a.id)) }) };
}

/** Says which needs a line of a proposal answers. */
export async function linkNeeds(tx: Tx, graph: Graph, change: number, needs: string[] = []) {
  for (const need of needs) await tx.query('insert into user_need_answer (user_need_id, proposal_change_id) values ($1, $2) on conflict do nothing', [graph.find(need, 'need').id, change]);
}

export async function relateNeed(
  tx: Tx, event: number, actor: Actor, input: { need: string; other: string; kind: 'similar' | 'contradicts' | 'answered_by'; scenario?: string; why: string },
) {
  const graph = await Graph.load(tx);
  const need = graph.find(input.need, 'need');
  if (input.kind === 'answered_by') {
    // The need was recorded after the proposal. What people agreed to stays as it was, so only until then.
    const proposal = await openForEditing(tx, graph, actor, input.other);
    const scenario = input.scenario && graph.find(input.scenario, 'scenario').id;
    const changes = (await changesOf(tx, proposal.id)).filter((c) => !scenario || c.scenario_id === scenario);
    if (!changes.length) throw new LoomError(`${proposal.id} changes nothing ${scenario ? `about ${scenario} ` : ''}yet, so it cannot answer a need.`);
    for (const c of changes) await linkNeeds(tx, graph, c.id, [need.id]);
    return { need: need.id, other: proposal.id, kind: input.kind };
  }
  const other = graph.find(input.other, 'need', 'scenario');
  if (need.id === other.id) throw new LoomError('A need cannot be related to itself.');
  if (input.kind === 'similar' && other.kind === 'scenario') throw new LoomError('If a scenario answers the need already, a product owner closes it with that scenario.');
  await tx.query(`insert into user_need_relation (user_need_id, ${other.kind === 'need' ? 'other_need_id' : 'other_scenario_id'}, kind, why) values ($1, $2, $3, $4) on conflict do nothing`, [need.id, other.id, input.kind, input.why]);
  if (input.kind === 'contradicts') await notify(tx, event, ownersOfNeed(graph, await processesOf(tx, need.id)), need.id, `It contradicts ${other.id} "${other.name}": ${input.why}`);
  return { need: need.id, other: other.id, kind: input.kind };
}

export async function answerNeed(
  tx: Tx, event: number, actor: Actor, input: { need: string; answer: 'decline' | 'answered_by' | 'reopen'; scenario?: string; reason?: string },
) {
  refusedForAgents(actor, 'decline or close a user need');
  const graph = await Graph.load(tx);
  const { id } = graph.find(input.need, 'need');
  const need = (await row<{ team_id: string | null; recorded_by_id: string }>(tx, 'select team_id, recorded_by_id from user_need where id = $1', [id]))!;
  const processes = await processesOf(tx, id);
  if (!ownersOfNeed(graph, processes).includes(actor.actsFor)) throw new LoomError(`Only the product owners of ${processes.join(', ')} can do this.`);
  if (input.answer === 'decline') {
    if (!input.reason) throw new LoomError('Say why it is declined.');
    await tx.query(
      'insert into user_need_decline (user_need_id, product_owner_id, reason) values ($1, $2, $3) on conflict (user_need_id, product_owner_id) do update set reason = excluded.reason, event_id = excluded.event_id',
      [id, actor.actsFor, input.reason],
    );
  } else {
    await tx.query('delete from user_need_decline where user_need_id = $1 and product_owner_id = $2', [id, actor.actsFor]);
  }
  if (input.answer === 'answered_by') {
    if (!input.scenario) throw new LoomError('Name the scenario that answers it.');
    const scenario = graph.find(input.scenario, 'scenario').id;
    const change = await row<{ id: number }>(tx, "select change_id as id from scenario_now where scenario_id = $1 and number is not null and state <> 'withdrawn'", [scenario]);
    if (!change) throw new LoomError(`${scenario} is not agreed yet. Say that its proposal answers the need instead.`);
    await linkNeeds(tx, graph, change.id, [id]);
  }
  const [now] = await readNeeds(tx, graph, [id]);
  if (now!.state === 'declined' || input.answer === 'answered_by') {
    await notify(tx, event, need.team_id ? graph.peopleOf(need.team_id) : [need.recorded_by_id], id, now!.state === 'declined' ? `Declined: ${input.reason}` : `${input.scenario} already answers this.`);
  }
  return now;
}

/** What became of each need. It follows from the changes that answer it: the one furthest behind counts. */
export async function readNeeds(tx: Tx, graph: Graph, ids?: string[]) {
  const needs = await rows(
    tx, `select n.*, e.agent, e.acts_for, e.at, array(select p.business_process_id from user_need_process p where p.user_need_id = n.id order by p.event_id, p.business_process_id) as processes
         from user_need n join event_by e on e.id = n.event_id where $1::text[] is null or n.id = any($1) order by n.event_id desc`, [ids ?? null],
  );
  const some = needs.map((n) => n.id);
  const answers = Map.groupBy(await rows<{ need: string; id: string; scenario: string | null; state: string; done: boolean }>(
    tx,
    `select a.user_need_id as need, p.id, coalesce(v.scenario_id, c.scenario_id) as scenario, p.state, d.id is not null as done
     from user_need_answer a join proposal_change c on c.id = a.proposal_change_id join proposal p on p.id = c.proposal_id left join scenario_version v on v.id = c.scenario_version_id left join change_done d on d.id = c.id
     where a.user_need_id = any($1) and (p.state in ('open', 'agreed') or p.state = 'withdrawn' and d.id is not null or p.state = 'draft' and sees(p.author_id)) order by p.event_id, c.id`, [some],
  ), (a) => a.need);
  const declines = Map.groupBy(await rows(tx, 'select * from user_need_decline where user_need_id = any($1) order by event_id', [some]), (d) => d.user_need_id);
  const relations = await rows(tx, 'select user_need_id, coalesce(other_need_id, other_scenario_id) as other_id, kind, why from user_need_relation where user_need_id = any($1) or other_need_id = any($1)', [some]);
  return needs.map((n) => {
    const all = answers.get(n.id) ?? [];
    const list = all.filter((a) => a.state !== 'draft');
    const owners = ownersOfNeed(graph, n.processes);
    const declined = declines.get(n.id) ?? [];
    const state: NeedState = list.length ? (list.some((a) => a.state === 'open') ? 'proposed' : list.every((a) => a.done) ? 'in_effect' : 'agreed')
      // Taking it up needs one owner, declining it needs all of them.
      : declined.length && owners.every((o) => declined.some((d) => d.product_owner_id === o)) ? 'declined' : 'unanswered';
    const proposals = [...Map.groupBy(all, (a) => a.id)];
    return {
      ...graph.brief(n.id), words: n.text, why: n.why, stakeholder: n.team_id ? graph.brief(n.team_id) : undefined, processes: n.processes.map((p: string) => graph.brief(p)),
      by: who(graph, n as any), at: n.at, state, owners: owners.map((o) => graph.brief(o)),
      proposals: proposals.map(([id, changes]) => ({ ...graph.brief(id), state: changes[0]!.state, scenarios: unique(changes.flatMap((c) => (c.scenario ? [c.scenario] : []))).map((s) => graph.brief(s)) })),
      declined_by: declined.map((d) => ({ person: graph.brief(d.product_owner_id), reason: d.reason })),
      related: relations.filter((l) => l.user_need_id === n.id || l.other_id === n.id)
        .map((l) => ({ ...graph.brief(l.user_need_id === n.id ? l.other_id : l.user_need_id), kind: l.kind, why: l.why })),
    };
  });
}

/** The needs a proposal answers, each with the scenarios that do. */
export async function answersOf(tx: Tx, graph: Graph, proposal: string) {
  const list = await rowsOf<{ id: string; words: string; team: string | null; scenario: string | null }>(
    tx, 'proposal_id', [proposal],
    `select c.proposal_id, n.id, n.text as words, n.team_id as team, coalesce(v.scenario_id, c.scenario_id) as scenario from user_need_answer a join user_need n on n.id = a.user_need_id
       join proposal_change c on c.id = a.proposal_change_id left join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = any($1) order by n.event_id, c.id`,
  );
  return [...Map.groupBy(list, (a) => a.id)].map(([id, all]) => ({
    ...graph.brief(id), words: all[0]!.words, stakeholder: all[0]!.team ? graph.brief(all[0]!.team) : undefined, scenarios: unique(all.flatMap((a) => (a.scenario ? [a.scenario] : []))).map((s) => graph.brief(s)),
  }));
}

export async function listNeeds(tx: Tx, filter: { state?: string; concerns?: string; skip?: number }): Promise<Page<unknown> & { states: Record<string, number> }> {
  const graph = await Graph.load(tx);
  let list = await readNeeds(tx, graph);
  if (filter.concerns) {
    const { id } = graph.find(filter.concerns, 'person', 'team');
    const me = [id, ...graph.peopleOf(id), ...graph.teamsOf(id)];
    list = list.filter((n) => n.owners.some((o) => me.includes(o.id)) || (n.stakeholder && me.includes(n.stakeholder.id)));
  }
  const states: Record<string, number> = {};
  for (const n of list) states[n.state] = (states[n.state] ?? 0) + 1;
  if (filter.state) list = list.filter((n) => (filter.state === 'unanswered' ? n.state === 'unanswered' : n.state !== 'unanswered'));
  const skip = filter.skip ?? 0;
  return { total: list.length, states, found: list.slice(skip, skip + PAGE) };
}

/** Tells everyone whose need a proposal answers what became of it. For a customer, that is who recorded it. */
export async function tellStakeholders(tx: Tx, event: number, graph: Graph, proposal: string, text: string) {
  for (const n of await rows(
    tx, `select n.id, n.team_id, n.recorded_by_id from user_need n where exists (
           select from user_need_answer a join proposal_change c on c.id = a.proposal_change_id where a.user_need_id = n.id and c.proposal_id = $1) order by n.event_id`, [proposal],
  )) await notify(tx, event, n.team_id ? graph.peopleOf(n.team_id) : [n.recorded_by_id], n.id, text);
}
