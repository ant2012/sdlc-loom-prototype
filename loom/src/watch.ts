// Everything Loom points out, in one list. It blocks nothing and picks no side: people decide what to do.
import { LoomError, refusedForAgents, rows, type Actor, type Tx } from './db.ts';
import { rolloutPoints, unprovenAnswers, type Point } from './delivery.ts';
import { Graph, PAGE, unique, type Page } from './graph.ts';
import { readNeeds } from './needs.ts';
import { day } from './proposals.ts';
import { activeConflicts, contents, judge, peopleBehind, withTalk, type Content } from './scenarios.ts';
import { ticketPoints } from './work.ts';

export type Shown = { kind: string; about?: { id: string; name: string }; text: string; people: { id: string; name: string }[]; ticket?: string; conflict?: number };

async function evidencePoints(tx: Tx, graph: Graph): Promise<Point[]> {
  // Only versions where the evidence can be a problem: it differs, the software changed, or something was promised.
  const list = await contents(
    tx,
    `select * from version_now n where state = 'in_effect' and (
       exists (select from version_statement vs join statement s on s.id = vs.statement_id where vs.version_id = n.id and (s.expected_by < current_date
         or (s.recheck <> '' and exists (select from evidence e where e.statement_id = s.id)) or exists (select from evidence e where e.statement_id = s.id and e.result = 'differs')))
       or exists (select from version_link l join module_version m on m.module_id = l.item_id where l.version_id = n.id and l.kind = 'module')) order by id`, [],
  );
  const judged = await judge(tx, list);
  return list.flatMap((c: Content) => {
    const j = judged.get(c.id)!;
    const people = peopleBehind(graph, c);
    const add = (kind: string, text: string): Point => ({ kind, about: c.scenario_id, text, people });
    return [
      ...(j.level === 'contradicted' ? [add('drift', 'What the software or the work does no longer matches it.')] : []),
      ...(j.level === 'outdated' ? [add('renew_evidence', 'Its evidence has to be renewed: the software changed, or the traces are due to be checked again.')] : []),
      ...(j.overdue.length ? [add('evidence_overdue', `Evidence was promised and has not arrived: ${j.overdue.map((s) => `${s.key} by ${day(s.expected_by)}`).join(', ')}.`)] : []),
    ];
  });
}

/** Statements about manual work that nobody carries out. */
async function manualGaps(tx: Tx, graph: Graph): Promise<Point[]> {
  const list = await contents(
    tx, `select n.* from scenario_now n where state in ('agreed', 'in_effect')
           and exists (select from version_statement vs join statement s on s.id = vs.statement_id where vs.version_id = n.id and s.manual)
           and not exists (select from version_link l where l.version_id = n.id and l.kind = 'team') order by n.id`, [],
  );
  return list.map((c) => ({ kind: 'nobody_responsible', about: c.scenario_id, text: 'It has a manual step that nobody carries out.', people: peopleBehind(graph, c) }));
}

async function decisionPoints(tx: Tx, graph: Graph): Promise<Point[]> {
  const due = await rows(
    tx,
    `select d.id, d.proposal_id, coalesce(r.revisit_on, case when r.id is null then p.revisit_on end) as due
     from decision d join proposal p on p.id = d.proposal_id left join lateral (select * from decision_review r where r.decision_id = d.id order by id desc limit 1) r on true
     where p.state = 'agreed' and d.id = (select max(x.id) from decision x where x.proposal_id = p.id)
       and coalesce(r.revisit_on, case when r.id is null then p.revisit_on end) <= current_date order by due`,
  );
  const points: Point[] = [];
  for (const d of due) points.push({ kind: 'revisit_decision', about: d.id, text: `It was to be looked at again on ${day(d.due)}. Confirm it, or propose a change.`, people: await deciders(tx, graph, d.proposal_id) });
  return points;
}

/** The product owners of the scenarios a decision shaped, or the team leads if it changed none. */
export async function deciders(tx: Tx, graph: Graph, proposal: string) {
  const shaped = await contents(
    tx, `select v.* from version_now v where v.proposal_id = $1 and v.number is not null
         union all select n.* from scenario_now n join proposal_item i on i.scenario_id = n.scenario_id where i.proposal_id = $1 and i.action = 'retire' and i.dropped_event is null`, [proposal],
  );
  const owners = unique(shaped.flatMap((c) => [c.scenario_id, ...c.processes.flatMap((p) => [p, ...graph.from(p, 'serves')])]).flatMap((i) => graph.owners(i)));
  if (owners.length) return owners;
  const contracts = await rows(tx, 'select contract_id from contract_change where proposal_id = $1', [proposal]);
  return unique(contracts.flatMap((c) => graph.to(c.contract_id, 'exposes')).flatMap((m) => graph.teamsBehind(m)).flatMap((t) => graph.leadsOf(t).map((l) => l.approves)));
}

async function otherPoints(tx: Tx, graph: Graph): Promise<(Point & { conflict?: number })[]> {
  const people = async (ids: string[]) => new Map((await contents(tx, 'select * from scenario_now where scenario_id = any($1)', [unique(ids)])).map((c) => [c.scenario_id, peopleBehind(graph, c)]));
  const leftovers = await rows(tx, 'select scenario_id from leftover where removed_event is null order by scenario_id');
  const unproven = await unprovenAnswers(tx);
  const known = await people([...leftovers.map((l) => l.scenario_id), ...unproven.map((u) => u.scenario_id)]);
  const old = await rows(
    tx, `select v.contract_id, v.name from contract_version v where removed_event is null and exists (select from contract_version n where n.contract_id = v.contract_id and n.id > v.id and n.removed_event is null)
           and exists (select from contract_use u where u.contract_version_id = v.id) and not exists (select from contract_use u where u.contract_version_id = v.id and u.ended_event is null) order by v.id`,
  );
  const needs = (await readNeeds(tx, graph)).filter((n) => n.state === 'unanswered');
  return [
    ...(await activeConflicts(tx, graph)).map((c) => ({ kind: 'conflict', about: c.between[0]!.id, conflict: c.id, text: `It is in conflict with ${c.between[1]!.id} "${c.between[1]!.name}": ${c.why}`, people: c.people })),
    ...leftovers.map((l) => ({ kind: 'leftover_code', about: l.scenario_id, text: 'It is retired, but its code is only switched off. It could be switched on again.', people: known.get(l.scenario_id) ?? [] })),
    ...unproven.map((u) => ({ kind: 'not_proven', about: u.scenario_id, text: `It was said not to be affected by ${u.proposal_id}. No evidence shows that yet: ${u.reason}`, people: known.get(u.scenario_id) ?? [] })),
    ...old.map((v) => ({ kind: 'old_contract', about: v.contract_id, text: `Nobody uses version ${v.name} any more, so it can be removed.`, people: unique(graph.to(v.contract_id, 'exposes').flatMap((m) => graph.teamsBehind(m)).flatMap((t) => graph.leadsOf(t).map((l) => l.approves))) })),
    ...needs.map((n) => ({ kind: 'need_unanswered', about: n.id, text: `${n.stakeholder.name} is waiting for an answer.`, people: n.owners.map((o) => o.id) })),
    ...needs.flatMap((n) => n.related.filter((r) => r.kind === 'contradicts').map((r) => ({ kind: 'need_contradicts', about: n.id, text: `It contradicts ${r.id} "${r.name}": ${r.why}`, people: n.owners.map((o) => o.id) }))),
  ];
}

/** Everything, or only what these people have to do something about. */
export async function allPoints(tx: Tx, graph: Graph): Promise<(Point & { ticket?: string; conflict?: number })[]> {
  return [
    ...await evidencePoints(tx, graph), ...await rolloutPoints(tx, graph), ...await otherPoints(tx, graph), ...await decisionPoints(tx, graph), ...await ticketPoints(tx, graph),
    ...await manualGaps(tx, graph),
    ...graph.gaps().map((g) => ({ kind: 'nobody_responsible', about: g.item.id, text: `${g.missing}.`, people: graph.teamsBehind(g.item.id).flatMap((t) => graph.peopleOf(t)) })),
  ];
}

export const showPoints = (graph: Graph, points: Awaited<ReturnType<typeof allPoints>>): Shown[] => points.map(({ about, people, ...p }) => ({
  ...p, ...(about && { about: graph.brief(about) }), people: unique(people).map((x) => graph.brief(x)),
}));

export async function listPoints(tx: Tx, filter: { concerns?: string; kind?: string; skip?: number }): Promise<Page<Shown> & { kinds: Record<string, number> }> {
  const graph = await Graph.load(tx);
  let list = await allPoints(tx, graph);
  if (filter.concerns) {
    const me = graph.find(filter.concerns, 'person', 'team');
    const who = [me.id, ...graph.peopleOf(me.id)];
    list = list.filter((p) => p.people.some((x) => who.includes(x)));
  }
  const kinds: Record<string, number> = {};
  for (const p of list) kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
  if (filter.kind) list = list.filter((p) => p.kind === filter.kind);
  const skip = filter.skip ?? 0;
  return { total: list.length, kinds, found: showPoints(graph, list.slice(skip, skip + PAGE)) };
}

// ---- Decisions ----

/** The latest first. */
export async function listDecisions(tx: Tx, filter: { skip?: number }): Promise<Page<unknown>> {
  const graph = await Graph.load(tx);
  const list = await rows(
    tx,
    `select d.id, d.proposal_id, p.state, e.at, coalesce(r.revisit_on, case when r.id is null then p.revisit_on end) as due, count(*) over () as total,
       (select count(*) from decision_version v where v.decision_id = d.id) as scenarios
     from decision d join proposal p on p.id = d.proposal_id join event e on e.id = d.event_id
     left join lateral (select * from decision_review r where r.decision_id = d.id order by id desc limit 1) r on true
     order by d.event_id desc, d.id limit ${PAGE} offset $1`, [filter.skip ?? 0],
  );
  return { total: list[0]?.total ?? 0, found: await withTalk(tx, list.map((d) => ({
    ...graph.brief(d.id), proposal: graph.brief(d.proposal_id), decided_at: d.at, still_stands: d.state === 'agreed', scenarios: d.scenarios, ...(d.due && { look_again_on: day(d.due) }),
  }))) };
}

export async function readDecision(tx: Tx, graph: Graph, id: string) {
  const [d] = await rows(tx, 'select d.*, p.state, p.state_reason, p.revisit_on, e.at from decision d join proposal p on p.id = d.proposal_id join event e on e.id = d.event_id where d.id = $1', [id]);
  const approvals = await rows(tx, "select distinct on (person_id) person_id, reason from approval where proposal_id = $1 and revision = $2 and answer = 'approve' order by person_id, id desc", [d.proposal_id, d.revision]);
  const shaped = await rows(tx, 'select v.scenario_id, dv.number, v.state from decision_version dv join version_now v on v.id = dv.version_id where dv.decision_id = $1 order by v.id', [id]);
  const reviews = await rows(tx, 'select r.*, e.at from decision_review r join event e on e.id = r.event_id where decision_id = $1 order by r.id', [id]);
  const withdrawn = await rows(tx, 'select person_id, reason from withdrawal where proposal_id = $1 order by event_id', [d.proposal_id]);
  return {
    proposal: graph.brief(d.proposal_id), choice: d.choice, why: d.why, rejected_alternatives: d.alternatives || undefined, revisit: reviews.at(-1) ? [day(reviews.at(-1).revisit_on), reviews.at(-1).revisit].filter(Boolean).join(', ') || undefined : d.revisit || undefined,
    decided_at: d.at, still_stands: d.state === 'agreed',
    approved_by: approvals.map((a) => ({ person: graph.brief(a.person_id), note: a.reason || undefined })),
    scenarios: shaped.map((s) => ({ ...graph.brief(s.scenario_id), version: s.number, state: s.state })),
    confirmed: reviews.map((r) => ({ by: graph.brief(r.person_id), note: r.note, at: r.at })),
    given_up: withdrawn.map((w) => ({ by: graph.brief(w.person_id), reason: w.reason })),
  };
}

export async function confirmDecision(tx: Tx, event: number, actor: Actor, input: { decision: string; note: string; revisit?: string; revisit_on?: string }) {
  refusedForAgents(actor, 'confirm a decision');
  const graph = await Graph.load(tx);
  const { id } = graph.find(input.decision, 'decision');
  const [d] = await rows(tx, 'select proposal_id from decision where id = $1', [id]);
  const people = await deciders(tx, graph, d.proposal_id);
  if (!people.includes(actor.actsFor)) throw new LoomError(`This is up to ${people.map((p) => graph.item(p).name).join(', ')}.`);
  await tx.query('insert into decision_review (decision_id, person_id, note, revisit, revisit_on, event_id) values ($1, $2, $3, $4, $5, $6)', [
    id, actor.actsFor, input.note, input.revisit ?? '', input.revisit_on ?? null, event,
  ]);
  return { decision: id, confirmed: true };
}
