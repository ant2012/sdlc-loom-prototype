import { LoomError, refusedForAgents, row, rows, type Actor, type Tx } from './db.ts';
import { Editor, Graph, unique } from './graph.ts';
import { agreeWhereReady, examine, loadProposal } from './proposals.ts';
import { currentContents, evidenceLevels, openQuestions, who, type EvidenceLevel } from './scenarios.ts';

export async function askQuestion(tx: Tx, event: number, input: { about: string; question: string; to?: string }) {
  const graph = await Graph.load(tx);
  const about = graph.find(input.about);
  const to = input.to ? graph.find(input.to, 'person', 'team').id : null;
  const added = await row(
    tx, "insert into message (about, kind, body, asked_to, event_id) values ($1, 'question', $2, $3, $4) returning id",
    [about.id, input.question, to, event],
  );
  return { question: added!.id, about: about.id };
}

async function questionById(tx: Tx, id: number) {
  const question = (await openQuestions(tx)).find((q) => q.id === id);
  if (!question) throw new LoomError(`There is no open question ${id}.`);
  return question;
}

export async function answerQuestion(tx: Tx, event: number, input: { question: number; answer: string }) {
  const question = await questionById(tx, input.question);
  await tx.query("insert into message (about, kind, body, reply_to, event_id) values ($1, 'answer', $2, $3, $4)", [
    question.about, input.answer, question.id, event,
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

export async function giveOpinion(tx: Tx, event: number, input: { proposal: string; opinion: string }) {
  const { id } = (await Graph.load(tx)).find(input.proposal, 'proposal');
  await tx.query("insert into message (about, kind, body, event_id) values ($1, 'opinion', $2, $3)", [id, input.opinion, event]);
  return { proposal: id };
}

export async function recordNeed(tx: Tx, event: number, input: { title: string; stakeholder: string; words: string; why: string }) {
  const edit = await Editor.open(tx, event);
  const stakeholder = edit.graph.find(input.stakeholder, 'person', 'team');
  const { id } = await edit.add('need', input.title);
  await tx.query('insert into need values ($1, $2, $3, $4, $5)', [id, stakeholder.id, input.words, input.why, event]);
  return { need: id };
}

/** User needs that no open or agreed proposal answers. Silence never declines a need. */
async function openNeeds(tx: Tx, graph: Graph) {
  const list = await rows(
    tx,
    `select n.id, n.stakeholder from need n where not exists (
       select from proposal_need pn join proposal p on p.id = pn.proposal_id where pn.need_id = n.id and p.state in ('open', 'agreed'))
     order by n.event_id`,
  );
  return list.map((n) => ({ ...graph.brief(n.id), stakeholder: graph.brief(n.stakeholder) }));
}

export async function overview(tx: Tx, actor?: Actor) {
  const graph = await Graph.load(tx);
  const count: Record<string, number> = {};
  for (const { kind } of graph.items.values()) count[kind] = (count[kind] ?? 0) + 1;
  const scenarios = (await currentContents(tx)).filter((c) => !['withdrawn', 'retired'].includes(c.state));
  const levels = await evidenceLevels(tx, scenarios);
  const by = <K extends string>(values: K[]) => values.reduce((n, v) => ({ ...n, [v]: (n[v] ?? 0) + 1 }), {} as Record<K, number>);
  const uncovered = await rows(tx, 'select item_id, description from uncovered_part order by id');
  const coverage = [...graph.items.values()].filter((i) => ['process', 'product', 'system', 'module'].includes(i.kind)).map((i) => {
    const mine = scenarios.filter((c) =>
      i.kind === 'process' ? c.processes.includes(i.id)
        : i.kind === 'module' ? c.modules.includes(i.id)
          : i.kind === 'system' ? c.modules.some((m) => graph.to(m, 'consists_of').includes(i.id))
            : c.processes.some((p) => graph.from(p, 'serves').includes(i.id)));
    return {
      ...graph.brief(i.id), kind: i.kind,
      approved: mine.filter((c) => c.state !== 'proposed').length,
      waiting_for_approval: mine.filter((c) => c.state === 'proposed').length,
      not_covered: uncovered.filter((u) => u.item_id === i.id).map((u) => u.description),
    };
  });
  return {
    ...(actor && { you_act_for: graph.brief(actor.actsFor), as: actor.agent }),
    items: count,
    scenarios: by(scenarios.map((c) => c.state)),
    evidence: by(scenarios.map((c) => levels.get(c.id)!)) as Partial<Record<EvidenceLevel, number>>,
    open_questions: (await openQuestions(tx)).length,
    open_needs: await openNeeds(tx, graph),
    nobody_is_responsible: graph.gaps(),
    coverage,
  };
}

/** What waits for a person, or for the leads of a team. */
export async function attention(tx: Tx, ref: string) {
  const graph = await Graph.load(tx);
  const me = graph.find(ref, 'person', 'team');
  const people = me.kind === 'team' ? unique([me.id, ...graph.peopleOf(me.id)]) : [me.id];
  const mine = (id: string) => graph.owners(id).some((p) => people.includes(p));
  const contents = (await currentContents(tx)).filter((c) => ['proposed', 'agreed', 'in_effect'].includes(c.state));
  const responsible = (c: (typeof contents)[number]) =>
    mine(c.scenario_id) || c.processes.some((p) => mine(p) || graph.from(p, 'serves').some(mine))
    || [...c.modules.flatMap((m) => graph.teamsBehind(m)), ...c.teams].some((t) => graph.to(t, 'leads').some((p) => people.includes(p)));

  const to_approve = [], to_confirm = [], objections = [], for_information = [];
  for (const { id } of await rows<{ id: string }>(tx, "select id from proposal where state = 'open' order by event_id")) {
    const proposal = await loadProposal(tx, graph, id);
    const seen = await examine(tx, graph, proposal);
    const line = { ...graph.brief(id), by: who(graph, proposal), in_the_way: seen.problems.filter((p) => p.holds_up_the_proposal).length };
    if (seen.approvals.some((a) => people.includes(a.person.id) && a.answer === 'missing')) to_approve.push(line);
    else if (seen.notified.some((n) => people.includes(n.person.id))) for_information.push(line);
    for (const i of seen.impact) {
      if (i.waiting_for?.some((p) => people.includes(p.id))) to_confirm.push({ proposal: line, scenario: i.scenario, reason: i.reason, by: i.by });
    }
    for (const a of seen.approvals) {
      if (a.answer === 'objected' && people.includes(proposal.acts_for)) objections.push({ proposal: line, by: a.person, reason: a.reason });
    }
  }

  const levels = await evidenceLevels(tx, contents);
  const teams = me.kind === 'team' ? [me.id] : graph.teamsOf(me.id);
  const questions = (await openQuestions(tx)).filter((q) => {
    if (q.asked_to) return people.includes(q.asked_to) || teams.includes(q.asked_to);
    const content = contents.find((c) => c.scenario_id === q.about);
    return content ? responsible(content) : mine(q.about);
  });
  return {
    for: graph.brief(me.id),
    to_approve, to_confirm, objections,
    questions: questions.map((q) => ({ id: q.id, about: graph.brief(q.about), question: q.body, by: who(graph, q) })),
    contradicted: contents.filter((c) => levels.get(c.id) === 'contradicted' && responsible(c)).map((c) => graph.brief(c.scenario_id)),
    teams_without_lead: teams.filter((t) => !graph.to(t, 'leads').length).map((t) => graph.brief(t)),
    for_information,
  };
}
