// Everything Loom points out, in one list. It blocks nothing and picks no side: people decide what to do.
import { rows, type Tx } from './db.ts';
import { rolloutPoints, unprovenAnswers, type Point } from './delivery.ts';
import { Graph, PAGE, unique, type Page } from './graph.ts';
import { readNeeds } from './needs.ts';
import { day } from './proposals.ts';
import { activeConflicts, contents, counting, currentContents, findScenarios, inEffect, judge, peopleBehind, type Content } from './scenarios.ts';
import { ticketPoints } from './work.ts';

export type Shown = { kind: string; about?: { id: string; name: string }; text: string; people: { id: string; name: string }[]; ticket?: string };

async function evidencePoints(tx: Tx, graph: Graph): Promise<Point[]> {
  // Only versions where the evidence can be a problem: something was seen, or was promised for after the start.
  const list = await contents(
    tx,
    `select * from version_now n where state = any($1) and n.id = any(array(
       select distinct o.scenario_version_id from proof f join version_outcome o on o.outcome_id = f.outcome_id
       where f.due_after_start is not null or exists (select from evidence e where e.proof_id = f.id))) order by id`, [inEffect],
  );
  const judged = await judge(tx, list);
  return list.flatMap((c: Content) => {
    const j = judged.get(c.id)!;
    const people = peopleBehind(graph, c);
    const add = (kind: string, text: string): Point => ({ kind, about: c.scenario_id, text, people });
    return [
      ...(j.drift ? [add('drift', 'What the software or the work does no longer matches it.')] : []),
      ...(j.level === 'outdated' ? [add('renew_evidence', 'Its evidence has to be renewed: the software changed, or it is due to be checked again.')] : []),
      ...(j.overdue.length ? [add('evidence_overdue', `Evidence was promised and has not arrived: ${j.overdue.map((s) => `${s.key} by ${day(s.by)}`).join(', ')}.`)] : []),
    ];
  });
}

/** Statements that no real system has shown yet, although it looks as if somebody had seen them. */
async function standInPoints(tx: Tx, graph: Graph): Promise<Point[]> {
  const list = await contents(
    tx, `select * from version_now n where state = any($1) and exists (
           select from version_outcome o join proof f on f.outcome_id = o.outcome_id join evidence e on e.proof_id = f.id where o.scenario_version_id = n.id and e.with_stand_in) order by id`, [counting],
  );
  const judged = await judge(tx, list);
  return list.flatMap((c: Content) => {
    const { stand_in } = judged.get(c.id)!;
    return stand_in.length ? [{ kind: 'only_stand_in', about: c.scenario_id, text: `Seen only with a stand-in, and not on the real systems: ${stand_in.map((s) => s.key).join(', ')}.`, people: peopleBehind(graph, c) }] : [];
  });
}

/** Work by people that no team carries out. */
async function manualGaps(tx: Tx, graph: Graph): Promise<Point[]> {
  const list = await contents(
    tx, `with manual as materialized (
           select distinct v.id, v.scenario_id from proof f join version_outcome o on o.outcome_id = f.outcome_id join scenario_version v on v.id = o.scenario_version_id where f.recheck_every is not null)
         select n.* from manual cross join lateral (select * from scenario_now x where x.scenario_id = manual.scenario_id) n
         where n.id = manual.id and n.state = any($1) and not exists (select from version_team t where t.version_id = n.id) order by n.id`, [[...inEffect, 'agreed']],
  );
  return list.map((c) => ({ kind: 'nobody_responsible', about: c.scenario_id, text: 'People carry out a part of it, but no team is responsible for that.', people: peopleBehind(graph, c) }));
}

async function otherPoints(tx: Tx, graph: Graph): Promise<Point[]> {
  // Nobody gets it any more, but no released version of the module is known to be without its code.
  const leftovers = await rows<{ scenario_id: string; module_id: string }>(
    tx,
    `select n.scenario_id, m.module_id from proposal_change c join proposal p on p.id = c.proposal_id and p.state = 'agreed' cross join lateral (select * from scenario_now x where x.scenario_id = c.scenario_id) n
       join proposal_change_module m on m.proposal_change_id = c.id
     where c.kind = 'retire' and n.state = 'retired' and not exists (select from module_version b where b.module_id = m.module_id and b.id >= m.implemented_in_id and b.released_at is not null) order by n.scenario_id, m.module_id`,
  );
  const unproven = await unprovenAnswers(tx);
  const known = new Map((await currentContents(tx, [...leftovers.map((l) => l.scenario_id), ...unproven.map((u) => u.scenario_id)])).map((c) => [c.scenario_id, peopleBehind(graph, c)]));
  const old = await rows(
    tx,
    `select v.contract_id, v.number from contract_version_now v where v.counts and not v.gone and exists (select from contract_version_now n where n.contract_id = v.contract_id and n.number > v.number and n.counts and not n.gone)
       and exists (select from contract_use u where u.contract_version_id = v.id) and not exists (
         select from contract_use u join module_version m on m.id = u.module_version_id where u.contract_version_id = v.id and m.id = (select max(x.id) from module_version x where x.module_id = m.module_id)) order by v.id`,
  );
  const needs = (await readNeeds(tx, graph)).filter((n) => n.state === 'unanswered');
  return [
    ...(await activeConflicts(tx, graph)).map((c) => ({ kind: 'conflict', about: c.between[0]!.id, text: `It is in conflict with ${c.between[1]!.id} "${c.between[1]!.name}": ${c.why}`, people: c.people })),
    ...[...Map.groupBy(leftovers, (l) => l.scenario_id)].map(([id, list]) => ({
      kind: 'leftover_code', about: id, text: `It is retired, but its code is still in ${list.map((l) => graph.fullName(l.module_id)).join(', ')}. It could be switched on again.`, people: known.get(id) ?? [],
    })),
    // One for each change, however many scenarios it could have affected. The page of each scenario has the reason.
    ...[...Map.groupBy(unproven, (u) => u.proposal_id)].map(([id, list]) => ({
      kind: 'not_proven', about: id, people: unique(list.flatMap((u) => known.get(u.scenario_id) ?? [])),
      text: `${list.length === 1 ? 'A scenario was' : `${list.length} scenarios were`} said not to be affected by it, and no evidence shows that yet: ${list.map((u) => `${u.scenario_id} "${graph.item(u.scenario_id).name}"`).join(', ')}.`,
    })),
    ...old.map((v) => ({ kind: 'old_contract', about: v.contract_id, text: `Nobody uses version ${v.number} any more, so it can be removed.`, people: unique(graph.to(v.contract_id, 'exposes').flatMap((m) => graph.leadsFor(m)).map((a) => a.approves)) })),
    ...needs.map((n) => ({ kind: 'need_unanswered', about: n.id, text: `${n.stakeholder?.name ?? 'A customer'} is waiting for an answer.`, people: n.owners.map((o) => o.id) })),
    ...needs.flatMap((n) => n.related.filter((r) => r.kind === 'contradicts').map((r) => ({ kind: 'need_contradicts', about: n.id, text: `It contradicts ${r.id} "${r.name}": ${r.why}`, people: n.owners.map((o) => o.id) }))),
  ];
}

export async function allPoints(tx: Tx, graph: Graph): Promise<(Point & { ticket?: string })[]> {
  return [
    ...await evidencePoints(tx, graph), ...await standInPoints(tx, graph), ...await rolloutPoints(tx, graph), ...await otherPoints(tx, graph), ...await ticketPoints(tx, graph), ...await manualGaps(tx, graph),
    ...graph.gaps().map((g) => ({ kind: 'nobody_responsible', about: g.item.id, text: `${g.missing}.`, people: graph.whoCanName(g.item.id) })),
  ];
}

export const showPoints = (graph: Graph, points: Awaited<ReturnType<typeof allPoints>>): Shown[] => points.map(({ about, people, ...p }) => ({
  ...p, ...(about && { about: graph.brief(about) }), people: unique(people).map((x) => graph.brief(x)),
}));

/** Everything, or only what these people have to do something about. */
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

/** An amount, or a word for one. Reading the code gets these wrong most easily: PP-508 corrected two of them. */
const quantity = /\d|\b(quantit(y|ies)|amounts?|numbers? of|how many|how much|totals?|sums?|prices?|costs?|tax(es)?|fees?|stock|pieces?|balances?|averages?|percent(age)?|rounded|twice|half|minus|plus|left over)\b/i;

/** Statements in effect that nobody saw on the real systems, those to try first at the top. */
export async function listUntried(tx: Tx, filter: { process?: string; product?: string; module?: string; team?: string; skip?: number }) {
  const { skip = 0, ...where } = filter;
  const ids = (await findScenarios(tx, { ...where, limit: 1_000_000 })).found.map((s) => s.id);
  const list = (await currentContents(tx, ids)).filter((c) => inEffect.includes(c.state));
  const seen = new Set((await rows<{ id: number }>(
    tx, `select distinct f.outcome_id as id from evidence e join proof f on f.id = e.proof_id where not e.with_stand_in and f.outcome_id = any($1)`, [list.flatMap((c) => c.statements.map((s) => s.id))],
  )).map((r) => r.id));
  const first = { quantity: 0, looks_wrong: 1, other: 2 };
  const all = list.flatMap((c) => c.statements.filter((s) => !seen.has(s.id)).map((s) => ({
    statement: `${c.scenario_id} ${s.key}`, scenario: c.title, ...(s.condition && { when: s.condition }), then: s.result,
    why: (quantity.test(s.result) ? 'quantity' : s.wrong.length ? 'looks_wrong' : 'other') as keyof typeof first,
  }))).sort((a, b) => first[a.why] - first[b.why]);
  const kinds = Object.fromEntries(Object.keys(first).map((k) => [k, all.filter((s) => s.why === k).length]));
  return { total: all.length, kinds, found: all.slice(skip, skip + PAGE) };
}

/** What was decided, the latest first. An agreed proposal is the decision, also after it was given up. */
export async function listDecisions(tx: Tx, filter: { skip?: number }): Promise<Page<unknown>> {
  const list = await rows(
    tx,
    `select p.id, p.title, p.state, p.agreed_at, p.rationale, count(*) over () as total, (
       select count(distinct coalesce(v.scenario_id, c.scenario_id)) from proposal_change c left join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = p.id) as scenarios
     from proposal p where p.agreed_at is not null and p.state in ('agreed', 'withdrawn') order by p.agreed_at desc, p.event_id desc limit ${PAGE} offset $1`, [filter.skip ?? 0],
  );
  return { total: list[0]?.total ?? 0, found: list.map((p) => ({ id: p.id, name: p.title, why: p.rationale, decided_at: p.agreed_at, still_stands: p.state === 'agreed', scenarios: p.scenarios })) };
}
