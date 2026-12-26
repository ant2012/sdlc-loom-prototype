import { LoomError, refusedForAgents, row, rows, rowsOf, together, type Actor, type Tx } from './db.ts';
import { leadsBehind } from './contracts.ts';
import { Graph, PAGE, unique, type Item } from './graph.ts';
import { readNeeds } from './needs.ts';
import { notify, readNotifications } from './people.ts';
import { agreeWhereReady, examine, loadProposal, openProposalsNear, requireApprover, revise } from './proposals.ts';
import { coverageOf, counting, currentContents, evidenceLevels, openQuestions, peopleBehind, scenariosLinkedTo, who, withTalk, type EvidenceLevel, type OpenQuestion } from './scenarios.ts';
import { listPoints } from './watch.ts';

const instead = 'If it looks like a mistake, mark the statement. If someone needs it to be different, record the need. To change it, start a proposal, and talk there.';

type Message = { kind: 'question' | 'answer' | 'opinion'; proposal: string; scenario?: string | null; finding?: number; reply_to?: number; text: string; to?: string[] };

/** Adds a message from whoever acts now. */
export async function say(tx: Tx, event: number, m: Message) {
  const { id } = (await row<{ id: number }>(
    tx, `insert into message (kind, proposal_id, scenario_id, finding_id, replies_to_id, text, person_id, agent_id) select $1, $2, $3, $4, $5, $6, person_id, agent_id from event where id = $7 returning id`,
    // What is about a finding is about its scenario.
    [m.kind, m.proposal, m.finding ? null : m.scenario ?? null, m.finding ?? null, m.reply_to ?? null, m.text, event],
  ))!;
  for (const p of unique(m.to ?? [])) await tx.query('insert into message_recipient values ($1, $2)', [id, p]);
  return id;
}

/** A question that has to be settled before the proposal can be agreed. */
export async function raiseQuestion(tx: Tx, event: number, q: { proposal: string; scenario?: string | null; text: string; to?: string[] }) {
  const { id } = (await row<{ id: number }>(tx, "insert into finding (proposal_id, kind, scenario_id, description) values ($1, 'question', $2, $3) returning id", [q.proposal, q.scenario ?? null, q.text]))!;
  return say(tx, event, { ...q, kind: 'question', finding: id });
}

/** Conversations are about changes that are not decided yet: an open proposal, or one scenario in it. */
async function askedAbout(tx: Tx, graph: Graph, about: Item, ref?: string): Promise<{ proposal: string; scenario: string | null }> {
  if (about.kind !== 'scenario' && about.kind !== 'proposal') throw new LoomError(`Conversations are about proposals and the scenarios in them, not about a ${about.kind}. ${instead}`);
  if (about.kind === 'proposal' && ref) throw new LoomError('Name a proposal only together with one of its scenarios.');
  const open = about.kind === 'proposal' ? [] : (await rows<{ id: string }>(
    tx, `select p.id from proposal p where (p.state = 'open' or p.state = 'draft' and sees(p.author_id)) and exists (
           select from proposal_change c left join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = p.id and coalesce(v.scenario_id, c.scenario_id) = $1) order by p.event_id`, [about.id],
  )).map((p) => p.id);
  const id = about.kind === 'proposal' ? about.id : ref ? graph.find(ref, 'proposal').id
    : (await row<{ proposal_id: string }>(tx, "select proposal_id from scenario_now where scenario_id = $1 and state = 'proposed'", [about.id]))?.proposal_id;
  if (!id) throw new LoomError(`What counts now of ${about.id} is decided. ${open.length ? `Name the proposal that you mean: ${open.join(', ')}. ` : ''}${instead}`);
  const { state } = await loadProposal(tx, graph, id);
  if (!['draft', 'open'].includes(state)) throw new LoomError(`${id} is ${state}, so its conversations are closed.`);
  if (about.kind === 'scenario' && !open.includes(id)) throw new LoomError(`${about.id} is not in ${id}.`);
  return { proposal: id, scenario: about.kind === 'scenario' ? about.id : null };
}

export async function askQuestion(tx: Tx, event: number, input: { about: string; question: string; to?: string; proposal?: string }) {
  const graph = await Graph.load(tx);
  const about = graph.find(input.about);
  const where = await askedAbout(tx, graph, about, input.proposal);
  const to = input.to ? graph.peopleOf(graph.find(input.to, 'person', 'team').id) : [];
  const question = await raiseQuestion(tx, event, { ...where, text: input.question, to });
  await notify(tx, event, to, about.id, `You were asked: ${input.question}`);
  return { question, about: about.id, proposal: where.proposal };
}

export async function answerQuestion(tx: Tx, event: number, input: { question: number; answer: string }) {
  const question = await row<{ proposal_id: string; scenario_id: string | null; finding_id: number | null; state: string }>(
    tx, "select m.proposal_id, m.scenario_id, m.finding_id, p.state from message m join proposal p on p.id = m.proposal_id where m.id = $1 and m.kind = 'question' and (p.state <> 'draft' or sees(p.author_id))", [input.question],
  );
  const open = (await openQuestions(tx)).some((q) => q.id === input.question);
  // One that asks for an opinion is no finding. It can be answered as long as the proposal is open.
  const opinion = question && ['draft', 'open'].includes(question.state) && !await row(tx, 'select from message where id = $1 and finding_id is not null', [input.question]);
  if (!question || (!open && !opinion)) throw new LoomError(`There is no open question ${input.question}.`);
  await say(tx, event, { kind: 'answer', proposal: question.proposal_id, scenario: question.scenario_id, finding: question.finding_id ?? undefined, reply_to: input.question, text: input.answer });
  return { question: input.question, still_open: open };
}

/** The author says that it is settled, which is a new revision to approve. Someone who approves can say that it does not matter. */
export async function closeQuestion(tx: Tx, event: number, actor: Actor, input: { question: number; how: 'resolved' | 'dismissed'; note?: string }) {
  refusedForAgents(actor, 'close a question');
  const question = (await openQuestions(tx)).find((q) => q.id === input.question);
  if (!question) throw new LoomError(`There is no open question ${input.question}.`);
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, question.proposal_id);
  if (input.how === 'resolved') {
    if (proposal.author_id !== actor.actsFor) throw new LoomError(`Only ${graph.item(proposal.author_id).name}, who made the proposal, can say that it is settled.`);
    await revise(tx, proposal.id);
    await tx.query("update finding set state = 'resolved', settled_event_id = $2 where id = $1", [question.finding_id, event]);
  } else {
    if (!input.note) throw new LoomError('Say why it does not matter.');
    await requireApprover(tx, graph, actor, proposal);
    await tx.query(
      "update finding set state = 'dismissed', dismissed_by_id = $2, dismissed_reason = $3, dismissed_revision = $4, settled_event_id = $5 where id = $1", [question.finding_id, actor.actsFor, input.note, proposal.revision, event],
    );
  }
  await agreeWhereReady(tx, event);
  return { question: question.id, closed: input.how };
}

export async function giveOpinion(tx: Tx, event: number, input: { proposal: string; opinion: string; scenario?: string }) {
  const graph = await Graph.load(tx);
  const proposal = graph.find(input.proposal, 'proposal');
  const scenario = input.scenario ? graph.find(input.scenario, 'scenario') : undefined;
  const where = await askedAbout(tx, graph, scenario ?? proposal, scenario ? proposal.id : undefined);
  await say(tx, event, { ...where, kind: 'opinion', text: input.opinion });
  return { proposal: proposal.id, ...(scenario && { scenario: scenario.id }) };
}

/** Those who were asked what they think, and have not said anything about the proposal since. */
export const waitingForOpinion = async (tx: Tx, proposal: string) => (await rowsOf<{ person_id: string }>(
  tx, 'proposal_id', [proposal],
  `select distinct m.proposal_id, r.person_id from message m join message_recipient r on r.message_id = m.id
   where m.proposal_id = any($1) and m.kind = 'question' and m.finding_id is null
     and not exists (select from message x join event_by e on e.id = x.event_id where x.proposal_id = m.proposal_id and x.id > m.id and e.acts_for = r.person_id) order by r.person_id`,
)).map((r) => r.person_id);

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
    unanswered_needs: needs.slice(0, PAGE).map((n) => ({ id: n.id, name: n.name, stakeholder: n.stakeholder ?? 'a customer' })),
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

const showQuestion = (graph: Graph, q: OpenQuestion) => ({
  id: q.id, about: graph.brief(q.scenario_id ?? q.proposal_id), proposal: graph.brief(q.proposal_id), question: q.body, by: who(graph, q),
  ...(q.asked_to.length && { asked_to: { id: q.asked_to[0]!, name: q.asked_to.map((p) => graph.brief(p).name).join(', ') } }),
});

/** Every question that holds up a proposal, the oldest first. */
export async function listQuestions(tx: Tx, filter: { skip?: number }) {
  const graph = await Graph.load(tx);
  const all = await openQuestions(tx);
  return {
    total: all.length,
    found: all.slice(filter.skip ?? 0, (filter.skip ?? 0) + PAGE).map((q) => (
      showQuestion(graph, q))),
  };
}

/** Parts that someone noted as known but not described. */
export async function listNotCovered(tx: Tx, filter: { skip?: number }) {
  const graph = await Graph.load(tx);
  const list = await rows<{ item_id: string; description: string; total: number }>(
    tx, `select coalesce(business_process_id, module_id) as item_id, description, count(*) over () as total from uncovered_part order by id limit ${PAGE} offset $1`, [filter.skip ?? 0],
  );
  return { total: list[0]?.total ?? 0, found: list.map((r) => ({ item: { ...graph.brief(r.item_id), kind: graph.item(r.item_id).kind }, description: r.description })) };
}

/** What waits for a person, or for the leads of a team. */
export async function attention(tx: Tx, ref: string) {
  const graph = await Graph.load(tx);
  const me = graph.find(ref, 'person', 'team');
  const people = me.kind === 'team' ? unique([me.id, ...graph.peopleOf(me.id)]) : [me.id];

  const to_approve = [], to_confirm = [], opinions = [], objections = [], for_information = [];
  const examined = await together(tx, await openProposalsNear(tx, graph, me.id), async (id) => {
    const proposal = await loadProposal(tx, graph, id);
    return { id, proposal, seen: await examine(tx, graph, proposal), asked: await waitingForOpinion(tx, id) };
  });
  for (const { id, proposal, seen, asked } of examined) {
    const line = { ...graph.brief(id), by: who(graph, proposal), in_the_way: seen.problems.filter((p) => p.holds_up_the_proposal).length };
    if (seen.approvals.some((a) => people.includes(a.person.id) && a.answer === 'missing')) to_approve.push(line);
    else if (asked.some((p) => people.includes(p))) opinions.push(line);
    else if (seen.notified.some((n) => people.includes(n.person.id))) for_information.push(line);
    for (const c of seen.changes) {
      for (const u of c.users) {
        if (u.answer === 'not_affected' && !u.confirmed_by && leadsBehind(graph, u.module).some((l) => people.includes(l))) to_confirm.push({ proposal: line, contract: graph.brief(c.contract_id), module: graph.brief(u.module), reason: u.reason });
      }
    }
    for (const i of seen.impact) {
      if (i.waiting_for?.some((p) => people.includes(p.id))) to_confirm.push({ proposal: line, scenario: i.scenario, reason: i.reason, by: i.by });
    }
    for (const a of seen.approvals) {
      if (a.answer === 'objected' && people.includes(proposal.author_id)) objections.push({ proposal: line, by: a.person, reason: a.reason });
    }
  }

  const teams = me.kind === 'team' ? [me.id] : graph.teamsOf(me.id);
  const open = await openQuestions(tx);
  const asking = new Map((await rows<{ id: string; author_id: string; scenarios: string[] }>(
    tx, `select p.id, p.author_id, array(select coalesce(v.scenario_id, c.scenario_id) from proposal_change c left join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = p.id) as scenarios
         from proposal p where p.id = any($1)`, [unique(open.map((q) => q.proposal_id))],
  )).map((p) => [p.id, p]));
  const near = await scenariosLinkedTo(tx, graph.concerns(me.id), ['process', 'module', 'team']);
  const responsible = new Set((await currentContents(tx, near)).filter((c) => [...counting, 'proposed'].includes(c.state) && peopleBehind(graph, c).some((p) => people.includes(p))).map((c) => c.scenario_id));
  // One to nobody in particular is for who made the proposal, and for those responsible for what it changes.
  const questions = open.filter((q) => {
    if (q.asked_to.length) return q.asked_to.some((p) => people.includes(p));
    const proposal = asking.get(q.proposal_id)!;
    return people.includes(proposal.author_id) || (q.scenario_id ? [q.scenario_id] : proposal.scenarios).some((s) => responsible.has(s));
  });
  return {
    for: graph.brief(me.id),
    teams: teams.map((t) => graph.brief(t)),
    to_approve: await withTalk(tx, to_approve), to_confirm, asked_for_an_opinion: await withTalk(tx, opinions), objections,
    pointed_out: await listPoints(tx, { concerns: me.id }),
    notifications: me.kind === 'person' ? await readNotifications(tx, me.id) : [],
    questions: questions.map((q) => showQuestion(graph, q)),
    teams_without_lead: teams.filter((t) => !graph.to(t, 'leads').length).map((t) => graph.brief(t)),
    for_information,
  };
}
