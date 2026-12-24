// User needs: what became of them, and how they relate.
import { LoomError, refusedForAgents, row, rows, type Actor, type Tx } from './db.ts';
import { Editor, Graph, PAGE, unique, type Page } from './graph.ts';
import { notify } from './people.ts';
import { openForEditing } from './proposals.ts';
import { who, withTalk } from './scenarios.ts';

export type NeedState = 'unanswered' | 'proposed' | 'agreed' | 'in_effect' | 'answered_by_scenario' | 'declined';

/** The product owners of what a need is about. */
export function ownersOfNeed(graph: Graph, about: string | null): string[] {
  if (!about) return [];
  const { kind } = graph.item(about);
  const own = graph.owners(about);
  return own.length || kind !== 'product' ? own : unique(graph.to(about, 'serves').flatMap((p) => graph.owners(p)));
}

export async function recordNeed(
  tx: Tx, event: number, input: { title: string; stakeholder: string; words: string; why: string; about?: string },
) {
  const edit = await Editor.open(tx, event);
  const stakeholder = edit.graph.find(input.stakeholder, 'person', 'team');
  const about = input.about ? edit.graph.find(input.about, 'process', 'product', 'scenario').id : null;
  const { id } = await edit.add('need', input.title);
  await tx.query('insert into need (id, stakeholder, words, why, event_id, about) values ($1, $2, $3, $4, $5, $6)', [
    id, stakeholder.id, input.words, input.why, event, about,
  ]);
  await notify(tx, event, ownersOfNeed(edit.graph, about), id, `${stakeholder.name} needs something: ${input.title}`);
  const alike = await rows<{ id: string }>(
    tx, 'select id from need where id <> $1 order by similarity(words, $2) desc, id limit 3', [id, input.words],
  );
  return { need: id, ...(alike.length && { check_whether_these_ask_for_the_same: alike.map((a) => edit.graph.brief(a.id)) }) };
}

export async function relateNeed(
  tx: Tx, event: number, actor: Actor, input: { need: string; other: string; kind: 'similar' | 'contradicts' | 'answered_by'; why: string },
) {
  const graph = await Graph.load(tx);
  const need = graph.find(input.need, 'need');
  if (input.kind === 'answered_by') {
    // The need was recorded after the proposal. What people agreed to stays as it was, so only until then.
    const proposal = await openForEditing(tx, graph, actor, input.other);
    await tx.query('insert into proposal_need values ($1, $2, $3) on conflict do nothing', [proposal.id, need.id, event]);
    return { need: need.id, other: proposal.id, kind: input.kind };
  }
  const other = graph.find(input.other, 'need', 'scenario');
  if (need.id === other.id) throw new LoomError('A need cannot be related to itself.');
  if (input.kind === 'similar' && other.kind === 'scenario') throw new LoomError('If a scenario answers the need already, a product owner closes it with that scenario.');
  await tx.query('insert into need_link values ($1, $2, $3, $4, $5) on conflict do nothing', [need.id, other.id, input.kind, input.why, event]);
  const { about } = (await row<{ about: string | null }>(tx, 'select about from need where id = $1', [need.id]))!;
  if (input.kind === 'contradicts') await notify(tx, event, ownersOfNeed(graph, about), need.id, `It contradicts ${other.id} "${other.name}": ${input.why}`);
  return { need: need.id, other: other.id, kind: input.kind };
}

export async function answerNeed(
  tx: Tx, event: number, actor: Actor, input: { need: string; answer: 'decline' | 'answered_by' | 'reopen'; scenario?: string; reason?: string },
) {
  refusedForAgents(actor, 'decline or close a user need');
  const graph = await Graph.load(tx);
  const { id } = graph.find(input.need, 'need');
  const need = (await row(tx, 'select * from need where id = $1', [id]))!;
  const owners = ownersOfNeed(graph, need.about);
  if (need.about && !owners.includes(actor.actsFor)) throw new LoomError(`Only the product owners of ${need.about} can do this.`);
  if (input.answer === 'decline' && !input.reason) throw new LoomError('Say why it is declined.');
  if (input.answer === 'answered_by' && !input.scenario) throw new LoomError('Name the scenario that answers it.');
  const scenario = input.scenario ? graph.find(input.scenario, 'scenario').id : null;
  await tx.query('insert into need_answer (need_id, person_id, answer, scenario_id, reason, event_id) values ($1, $2, $3, $4, $5, $6)', [
    id, actor.actsFor, input.answer, scenario, input.reason ?? '', event,
  ]);
  const [now] = await readNeeds(tx, graph, [id]);
  if (now!.state === 'declined' || now!.state === 'answered_by_scenario') {
    await notify(tx, event, graph.peopleOf(need.stakeholder), id, now!.state === 'declined' ? `Declined: ${input.reason}` : `${scenario} already answers this.`);
  }
  return now;
}

/** What became of each need. It follows from the proposals that answer it, unless an owner said something. */
export async function readNeeds(tx: Tx, graph: Graph, ids?: string[]) {
  const needs = await rows(
    tx, 'select n.*, e.agent, e.acts_for, e.at from need n join event e on e.id = n.event_id where $1::text[] is null or n.id = any($1) order by n.event_id desc', [ids ?? null],
  );
  const some = needs.map((n) => n.id);
  const proposals = Map.groupBy(await rows(
    tx,
    `select pn.need_id, p.id, p.state,
       not exists (select from version_now v where v.proposal_id = p.id and v.state not in ('in_effect', 'superseded', 'revised', 'withdrawn'))
         and exists (select from version_now v where v.proposal_id = p.id and v.state = 'in_effect') as in_effect,
       exists (select from version_now v where v.proposal_id = p.id and v.state in ('agreed', 'in_effect', 'overtaken', 'switched_off', 'proposed'))
         or p.state <> 'agreed' as counts
     from proposal_need pn join proposal p on p.id = pn.proposal_id where pn.need_id = any($1) order by p.event_id`, [some],
  ), (p) => p.need_id);
  const answers = Map.groupBy(await rows(tx, 'select distinct on (need_id, person_id) * from need_answer where need_id = any($1) order by need_id, person_id, id desc', [some]), (a) => a.need_id);
  const links = await rows(tx, 'select * from need_link where need_id = any($1) or other_id = any($1)', [some]);
  return needs.map((n) => {
    const list = (proposals.get(n.id) ?? []).filter((p) => p.state !== 'withdrawn' && p.counts);
    const said = answers.get(n.id) ?? [];
    const owners = ownersOfNeed(graph, n.about);
    const declined = said.filter((a) => a.answer === 'decline');
    const by = said.find((a) => a.answer === 'answered_by');
    const state: NeedState = list.some((p) => p.in_effect) ? 'in_effect'
      : list.some((p) => p.state === 'agreed') ? 'agreed'
        : by ? 'answered_by_scenario'
          // Taking it up needs one owner, declining it needs all of them.
          : declined.length && owners.every((o) => declined.some((d) => d.person_id === o)) ? 'declined'
            : list.some((p) => p.state === 'open') ? 'proposed' : 'unanswered';
    return {
      ...graph.brief(n.id), words: n.words, why: n.why, stakeholder: graph.brief(n.stakeholder), about: n.about ? graph.brief(n.about) : undefined,
      by: who(graph, n as any), at: n.at, state, owners: owners.map((o) => graph.brief(o)),
      proposals: list.map((p) => ({ ...graph.brief(p.id), state: p.state })),
      scenario: by && graph.brief(by.scenario_id),
      declined_by: declined.map((d) => ({ person: graph.brief(d.person_id), reason: d.reason })),
      related: links.filter((l) => l.need_id === n.id || l.other_id === n.id)
        .map((l) => ({ ...graph.brief(l.need_id === n.id ? l.other_id : l.need_id), kind: l.kind, why: l.why })),
    };
  });
}

export async function listNeeds(tx: Tx, filter: { state?: string; concerns?: string; skip?: number }): Promise<Page<unknown> & { states: Record<string, number> }> {
  const graph = await Graph.load(tx);
  let list = await readNeeds(tx, graph);
  if (filter.concerns) {
    const { id } = graph.find(filter.concerns, 'person', 'team');
    const me = [id, ...graph.teamsOf(id)];
    list = list.filter((n) => n.owners.some((o) => me.includes(o.id)) || me.includes(n.stakeholder.id));
  }
  const states: Record<string, number> = {};
  for (const n of list) states[n.state] = (states[n.state] ?? 0) + 1;
  if (filter.state) list = list.filter((n) => (filter.state === 'unanswered' ? n.state === 'unanswered' : n.state !== 'unanswered'));
  const skip = filter.skip ?? 0;
  return { total: list.length, states, found: await withTalk(tx, list.slice(skip, skip + PAGE)) };
}

/** Tells everyone whose need it answers that a proposal is in effect. */
export async function tellStakeholders(tx: Tx, event: number, graph: Graph, proposal: string, text: string) {
  for (const n of await rows(tx, 'select n.id, n.stakeholder from proposal_need p join need n on n.id = p.need_id where p.proposal_id = $1', [proposal])) {
    await notify(tx, event, graph.peopleOf(n.stakeholder), n.id, text);
  }
}
