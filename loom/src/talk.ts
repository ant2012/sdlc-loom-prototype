import { LoomError, refusedForAgents, row, rows, together, type Actor, type Tx } from './db.ts';
import { Graph, PAGE, unique, type Item } from './graph.ts';
import { readNeeds } from './needs.ts';
import { notify, readNotifications } from './people.ts';
import { agreeWhereReady, examine, loadProposal, openProposalsNear } from './proposals.ts';
import { coverageOf, currentContents, evidenceLevels, openQuestions, scenariosLinkedTo, who, withTalk, type EvidenceLevel } from './scenarios.ts';
import { listPoints } from './watch.ts';

const instead = 'If it looks like a mistake, mark the statement. If someone needs it to be different, record the need. To change it, start a proposal, and talk there.';

/** Conversations are about changes that are not decided yet: an open proposal, or its version of a scenario. Returns the proposal if a version is meant. */
async function versionAsked(tx: Tx, graph: Graph, about: Item, ref?: string): Promise<string | null> {
  if (about.kind !== 'scenario' && about.kind !== 'proposal') throw new LoomError(`Conversations are about proposals and the scenarios in them, not about a ${about.kind}. ${instead}`);
  if (about.kind === 'proposal' && ref) throw new LoomError('Name a proposal only together with one of its scenarios.');
  const id = about.kind === 'proposal' ? about.id : ref ? graph.find(ref, 'proposal').id
    : (await row<{ proposal_id: string }>(tx, "select proposal_id from scenario_now where scenario_id = $1 and state = 'proposed'", [about.id]))?.proposal_id;
  if (!id) {
    const open = await rows<{ id: string }>(
      tx, `select p.id from proposal p join proposal_item i on i.proposal_id = p.id
           where i.scenario_id = $1 and i.dropped_event is null and p.state in ('draft', 'open') order by p.event_id`, [about.id],
    );
    throw new LoomError(`What counts now of ${about.id} is decided. ${open.length ? `Name the proposal that you mean: ${open.map((p) => p.id).join(', ')}. ` : ''}${instead}`);
  }
  if (about.kind === 'scenario' && !await row(tx, "select id from version_now where scenario_id = $1 and proposal_id = $2 and state not in ('withdrawn', 'revised') limit 1", [about.id, id])) {
    throw new LoomError(`${id} has no version of ${about.id}.`);
  }
  const { state } = (await row<{ state: string }>(tx, 'select state from proposal where id = $1', [id]))!;
  if (!['draft', 'open'].includes(state)) throw new LoomError(`${id} is ${state}, so its conversations are closed.`);
  return about.kind === 'scenario' ? id : null;
}

export async function askQuestion(tx: Tx, event: number, input: { about: string; question: string; to?: string; proposal?: string }) {
  const graph = await Graph.load(tx);
  const about = graph.find(input.about);
  const version = await versionAsked(tx, graph, about, input.proposal);
  const to = input.to ? graph.find(input.to, 'person', 'team').id : null;
  const added = await row(
    tx, "insert into message (about, proposal_id, kind, body, asked_to, event_id) values ($1, $2, 'question', $3, $4, $5) returning id",
    [about.id, version, input.question, to, event],
  );
  if (to) await notify(tx, event, graph.peopleOf(to), about.id, `You were asked: ${input.question}`);
  return { question: added!.id, about: about.id, ...(version && { proposal: version }) };
}

async function questionById(tx: Tx, id: number) {
  const question = (await openQuestions(tx)).find((q) => q.id === id);
  if (!question) throw new LoomError(`There is no open question ${id}.`);
  return question;
}

export async function answerQuestion(tx: Tx, event: number, input: { question: number; answer: string }) {
  const question = await questionById(tx, input.question);
  await tx.query("insert into message (about, proposal_id, kind, body, reply_to, event_id) values ($1, $2, 'answer', $3, $4, $5)", [
    question.about, question.proposal_id, input.answer, question.id, event,
  ]);
  return { question: question.id, still_open: true };
}

export async function closeQuestion(
  tx: Tx, event: number, actor: Actor, input: { question: number; how: 'answered' | 'does_not_matter' | 'moved'; note?: string },
) {
  refusedForAgents(actor, 'close a question');
  const question = await questionById(tx, input.question);
  await tx.query('insert into question_closing values ($1, $2, $3, $4)', [question.id, input.how, input.note ?? '', event]);
  await agreeWhereReady(tx, event);
  return { question: question.id, closed: input.how };
}

export async function giveOpinion(tx: Tx, event: number, input: { proposal: string; opinion: string; scenario?: string }) {
  const graph = await Graph.load(tx);
  const proposal = graph.find(input.proposal, 'proposal');
  const { id } = proposal;
  const scenario = input.scenario && graph.find(input.scenario, 'scenario');
  await versionAsked(tx, graph, scenario || proposal, scenario ? id : undefined);
  await tx.query("insert into message (about, proposal_id, kind, body, event_id) values ($1, $2, 'opinion', $3, $4)", [scenario ? scenario.id : id, scenario ? id : null, input.opinion, event]);
  return { proposal: id, ...(scenario && { scenario: scenario.id }) };
}

export async function overview(tx: Tx, actor?: Actor) {
  const graph = await Graph.load(tx);
  const count: Record<string, number> = {};
  for (const { kind } of graph.items.values()) count[kind] = (count[kind] ?? 0) + 1;
  const known = [...graph.items.values()].filter((i) => i.kind === 'scenario').map((i) => i.id);
  const scenarios = (await currentContents(tx, known)).filter((c) => !['withdrawn', 'retired'].includes(c.state));
  const levels = await evidenceLevels(tx, scenarios);
  const by = <K extends string>(values: K[]) => values.reduce((n, v) => ({ ...n, [v]: (n[v] ?? 0) + 1 }), {} as Record<K, number>);
  const gaps = graph.gaps();
  const parts = ['product', 'process', 'system', 'module'].flatMap((kind) => [...graph.items.values()].filter((i) => i.kind === kind));
  const shown = parts.slice(0, PAGE);
  const covered = await coverageOf(tx, graph, shown);
  const needs = (await readNeeds(tx, graph)).filter((n) => n.state === 'unanswered');
  const { kinds } = await listPoints(tx, {});
  return {
    ...(actor && { you_act_for: graph.brief(actor.actsFor), as: actor.agent }),
    items: count,
    scenarios: by(scenarios.map((c) => c.state)),
    evidence: by(scenarios.map((c) => levels.get(c.id)!)) as Partial<Record<EvidenceLevel, number>>,
    open_questions: (await openQuestions(tx)).length,
    unanswered_needs: needs.slice(0, PAGE).map((n) => ({ id: n.id, name: n.name, stakeholder: n.stakeholder })),
    ...(needs.length > PAGE && { more_unanswered_needs: needs.length - PAGE }),
    pointed_out: kinds,
    nobody_is_responsible: gaps.slice(0, PAGE),
    ...(gaps.length > PAGE && { more_that_nobody_is_responsible_for: gaps.length - PAGE }),
    coverage: shown.map((i) => ({ ...graph.brief(i.id), kind: i.kind, ...covered.get(i.id)! })),
    ...(parts.length > PAGE && { more_coverage: `${parts.length - PAGE} more parts. find_items shows the coverage of each.` }),
  };
}

export async function gaps(tx: Tx, filter: { skip?: number }) {
  const all = (await Graph.load(tx)).gaps();
  return { total: all.length, found: all.slice(filter.skip ?? 0, (filter.skip ?? 0) + PAGE) };
}

/** Every question that nobody has closed, the oldest first. */
export async function listQuestions(tx: Tx, filter: { skip?: number }) {
  const graph = await Graph.load(tx);
  const all = await openQuestions(tx);
  return {
    total: all.length,
    found: all.slice(filter.skip ?? 0, (filter.skip ?? 0) + PAGE).map((q) => (
      { id: q.id, about: graph.brief(q.about), ...(q.proposal_id && { proposal: graph.brief(q.proposal_id) }), question: q.body, by: who(graph, q), ...(q.asked_to && { asked_to: graph.brief(q.asked_to) }) })),
  };
}

/** Parts that someone noted as known but not described. */
export async function listNotCovered(tx: Tx, filter: { skip?: number }) {
  const graph = await Graph.load(tx);
  const list = await rows<{ item_id: string; description: string; total: number }>(
    tx, `select item_id, description, count(*) over () as total from uncovered_part order by id limit ${PAGE} offset $1`, [filter.skip ?? 0],
  );
  return { total: list[0]?.total ?? 0, found: list.map((r) => ({ item: { ...graph.brief(r.item_id), kind: graph.item(r.item_id).kind }, description: r.description })) };
}

/** What waits for a person, or for the leads of a team. */
export async function attention(tx: Tx, ref: string) {
  const graph = await Graph.load(tx);
  const me = graph.find(ref, 'person', 'team');
  const people = me.kind === 'team' ? unique([me.id, ...graph.peopleOf(me.id)]) : [me.id];
  const near = graph.concerns(me.id);
  const mine = (id: string) => graph.owners(id).some((p) => people.includes(p));
  const contents = (await currentContents(tx, [
    ...near.filter((i) => graph.item(i).kind === 'scenario'), ...await scenariosLinkedTo(tx, near, ['process', 'module', 'team']),
  ])).filter((c) => ['proposed', 'agreed', 'in_effect'].includes(c.state));
  const responsible = (c: (typeof contents)[number]) =>
    mine(c.scenario_id) || c.processes.some((p) => mine(p) || graph.from(p, 'serves').some(mine))
    || [...c.modules.flatMap((m) => graph.teamsBehind(m)), ...c.teams].some((t) => graph.leadsOf(t).some((l) => people.includes(l.approves)));

  const asked = new Set((await rows(tx, "select proposal_id from request where person_id = any($1) and what = 'opinion' and ended_event is null", [people])).map((r) => r.proposal_id));
  const to_approve = [], to_confirm = [], opinions = [], objections = [], for_information = [];
  const examined = await together(tx, await openProposalsNear(tx, graph, me.id), async (id) => {
    const proposal = await loadProposal(tx, graph, id);
    return { id, proposal, seen: await examine(tx, graph, proposal) };
  });
  for (const { id, proposal, seen } of examined) {
    const line = { ...graph.brief(id), by: who(graph, proposal), in_the_way: seen.problems.filter((p) => p.holds_up_the_proposal).length };
    if (seen.approvals.some((a) => people.includes(a.person.id) && a.answer === 'missing')) to_approve.push(line);
    else if (asked.has(id)) opinions.push(line);
    else if (seen.notified.some((n) => people.includes(n.person.id))) for_information.push(line);
    for (const c of seen.changes) {
      for (const u of c.users) {
        const leads = graph.teamsBehind(u.module).flatMap((t) => graph.leadsOf(t, u.module).map((l) => l.approves));
        if (u.answer === 'not_affected' && !u.confirmed_by && leads.some((l) => people.includes(l))) to_confirm.push({ proposal: line, contract: graph.brief(c.contract_id), module: graph.brief(u.module), reason: u.reason });
      }
    }
    for (const i of seen.impact) {
      if (i.waiting_for?.some((p) => people.includes(p.id))) to_confirm.push({ proposal: line, scenario: i.scenario, reason: i.reason, by: i.by });
    }
    for (const a of seen.approvals) {
      if (a.answer === 'objected' && people.includes(proposal.acts_for)) objections.push({ proposal: line, by: a.person, reason: a.reason });
    }
  }

  const teams = me.kind === 'team' ? [me.id] : graph.teamsOf(me.id);
  const byScenario = new Map(contents.map((c) => [c.scenario_id, c]));
  const open = await openQuestions(tx);
  const asking = new Map((await rows<{ id: string; acts_for: string; scenarios: string[] }>(
    tx, `select p.id, e.acts_for, array(select i.scenario_id from proposal_item i where i.proposal_id = p.id and i.dropped_event is null) as scenarios
         from proposal p join event e on e.id = p.event_id where p.id = any($1)`, [unique(open.map((q) => q.proposal_id ?? q.about))],
  )).map((p) => [p.id, p]));
  // One to nobody in particular is for who made the proposal, and for those responsible for what it changes.
  const questions = open.filter((q) => {
    if (q.asked_to) return people.includes(q.asked_to) || teams.includes(q.asked_to);
    const proposal = asking.get(q.proposal_id ?? q.about)!;
    return people.includes(proposal.acts_for) || (q.proposal_id ? [q.about] : proposal.scenarios).some((s) => byScenario.has(s) && responsible(byScenario.get(s)!));
  });
  return {
    for: graph.brief(me.id),
    teams: teams.map((t) => graph.brief(t)),
    to_approve: await withTalk(tx, to_approve), to_confirm, asked_for_an_opinion: await withTalk(tx, opinions), objections,
    pointed_out: await listPoints(tx, { concerns: me.id }),
    notifications: me.kind === 'person' ? await readNotifications(tx, me.id) : [],
    questions: questions.map((q) => ({ id: q.id, about: graph.brief(q.about), ...(q.proposal_id && { proposal: graph.brief(q.proposal_id) }), question: q.body, by: who(graph, q) })),
    teams_without_lead: teams.filter((t) => !graph.to(t, 'leads').length).map((t) => graph.brief(t)),
    for_information,
  };
}
