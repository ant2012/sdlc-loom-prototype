import { each, LoomError, refusedForAgents, row, rows, type Actor, type Tx } from './db.ts';
import { Editor, Graph, unique, type Brief } from './graph.ts';
import {
  addEvidence, baseOf, contents, currentContents, evidenceLevels, messagesAbout, openQuestions, showWithEvidence, who,
  type Content, type EvidenceInput,
} from './scenarios.ts';

/**
 * How alike two scenarios have to read before Loom asks whether they overlap. From 0 to 1.
 * The most alike pair of the 15 returns and refunds scenarios, which do not overlap, reaches 0.54.
 */
const OVERLAP = 0.55;

type Proposal = {
  id: string; scenario_kind: 'existing' | 'change'; why: string; alternatives: string; revisit: string;
  state: 'draft' | 'open' | 'agreed' | 'withdrawn'; state_reason: string; revision: number; agent: string | null; acts_for: string;
};
type ProposalItem = { scenario_id: string; action: 'add' | 'change' | 'retire'; reason: string };
/** A scenario in a proposal: what is proposed, and what counts until then. */
type Part = ProposalItem & { draft?: Content; base?: Content };

export async function loadProposal(tx: Tx, graph: Graph, ref: string): Promise<Proposal> {
  const { id } = graph.find(ref, 'proposal');
  return (await row(tx, 'select p.*, e.agent, e.acts_for from proposal p join event e on e.id = p.event_id where p.id = $1', [id]))!;
}

async function partsOf(tx: Tx, proposal: Proposal): Promise<Part[]> {
  const items = await rows<ProposalItem>(
    tx, 'select scenario_id, action, reason from proposal_item where proposal_id = $1 and dropped_event is null order by id', [proposal.id],
  );
  const drafts = await contents(
    tx, 'select distinct on (scenario_id) * from version_now where proposal_id = $1 order by scenario_id, id desc', [proposal.id],
  );
  const parts: Part[] = [];
  for (const item of items) {
    const draft = item.action === 'retire' ? undefined : drafts.find((d) => d.scenario_id === item.scenario_id);
    // Once agreed, the proposal is compared with what it replaced, not with itself.
    const base = proposal.state === 'agreed' && draft
      ? (draft.based_on ? (await contents(tx, 'select * from version_now where id = $1', [draft.based_on]))[0] : undefined)
      : await baseOf(tx, item.scenario_id, proposal.scenario_kind);
    parts.push({ ...item, draft, base });
  }
  return parts;
}

// ---- Who approves ----

type Approver = { person: Brief; because: string[] };

class Approvers {
  graph: Graph;
  needed = new Map<string, string[]>();
  notified = new Map<string, string[]>();
  gaps: string[] = [];

  constructor(graph: Graph) {
    this.graph = graph;
  }

  private add(to: Map<string, string[]>, people: string[], because: string) {
    for (const p of people) to.set(p, unique([...(to.get(p) ?? []), because]));
  }

  owners(id: string, needed: boolean, gapIfNone = true) {
    const owners = this.graph.owners(id);
    const { name, kind } = this.graph.item(id);
    this.add(needed ? this.needed : this.notified, owners, `approves the ${kind} ${name}`);
    if (needed && gapIfNone && !owners.length) this.gaps.push(`Nobody can approve changes to the ${kind} ${id} "${name}".`);
  }

  leads(id: string, needed: boolean) {
    const teams = this.graph.item(id).kind === 'team' ? [id] : this.graph.teamsBehind(id);
    const name = this.graph.fullName(id);
    if (needed && !teams.length) this.gaps.push(`No team is responsible for the module ${id} "${name}".`);
    for (const team of teams) {
      const leads = this.graph.to(team, 'leads');
      const what = team === id ? 'which carries out manual steps' : `which delivers ${name}`;
      this.add(needed ? this.needed : this.notified, leads, `leads ${this.graph.item(team).name}, ${what}`);
      if (needed && !leads.length) this.gaps.push(`The team ${team} "${this.graph.item(team).name}" has no lead who could approve.`);
    }
  }

  stakeholders(process: string) {
    for (const id of [...this.graph.to(process, 'has_stake'), ...this.graph.to(process, 'delivers')]) {
      this.add(this.notified, this.graph.peopleOf(id), `has a stake in ${this.graph.item(process).name}`);
    }
  }

  show(map: Map<string, string[]>): Approver[] {
    return [...map].map(([id, because]) => ({ person: this.graph.brief(id), because }));
  }
}

function addApprovers(to: Approvers, scenario: string, draft?: Content, base?: Content) {
  const graph = to.graph;
  const both = (key: 'processes' | 'modules' | 'teams') => unique([...(draft?.[key] ?? []), ...(base?.[key] ?? [])]);
  const change = draft && base ? compare(draft, base) : undefined;
  const ownersNeeded = !change?.onlyModules;
  for (const process of both('processes')) {
    to.owners(process, ownersNeeded);
    for (const product of graph.from(process, 'serves')) {
      to.owners(product, ownersNeeded && (!change?.onlyProducts || change.onlyProducts.includes(product)));
    }
    to.stakeholders(process);
  }
  to.owners(scenario, ownersNeeded, false);
  for (const module of both('modules')) to.leads(module, true);
  for (const team of both('teams')) to.leads(team, !change?.onlyModules);
  for (const team of graph.to(scenario, 'delivers')) to.leads(team, !change?.onlyModules);
}

const statementText = (s: Content['statements'][number]) =>
  JSON.stringify([s.condition, s.result, s.proof, s.manual, s.recheck, s.product_id]);
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** What differs between two versions, as far as it decides who approves. */
function compare(draft: Content, base: Content) {
  const old = base.statements.map(statementText);
  const now = draft.statements.map(statementText);
  const changed = [
    ...draft.statements.filter((s) => !old.includes(statementText(s))),
    ...base.statements.filter((s) => !now.includes(statementText(s))),
  ];
  const restSame = draft.title === base.title && draft.situation === base.situation && sameSet(draft.processes, base.processes)
    && sameSet(draft.teams, base.teams) && sameSet(draft.refers_to, base.refers_to);
  const modulesSame = sameSet(draft.modules, base.modules);
  return {
    changed,
    onlyModules: restSame && !changed.length && !modulesSame,
    onlyProducts: restSame && modulesSame && changed.length && changed.every((s) => s.product_id)
      ? unique(changed.map((s) => s.product_id!)) : undefined,
  };
}

// ---- Impact ----

export type ImpactRow = {
  scenario: Brief; because: string[]; answer: 'affected' | 'not_affected' | 'cannot_tell' | 'not_assessed';
  effect?: string; reason?: string; by?: string; outdated?: boolean;
  holds_up_the_proposal: boolean; confirmed_by?: Brief[]; waiting_for?: Brief[]; without_evidence?: true;
};

async function impactOf(tx: Tx, graph: Graph, proposal: Proposal, parts: Part[], all: Content[]): Promise<ImpactRow[]> {
  if (proposal.scenario_kind === 'existing') return [];
  const inside = parts.map((p) => p.scenario_id);
  const modules = unique(parts.flatMap((p) => [...(p.draft?.modules ?? []), ...(p.base?.modules ?? [])]));
  const given = await rows(
    tx,
    `select distinct on (i.scenario_id) i.*, e.agent, e.acts_for from impact i join event e on e.id = i.event_id
     where i.proposal_id = $1 order by i.scenario_id, i.id desc`,
    [proposal.id],
  );
  const confirmed = await rows(
    tx, 'select c.* from impact_confirmation c join impact i on i.id = c.impact_id where i.proposal_id = $1', [proposal.id],
  );
  const result: ImpactRow[] = [];
  for (const other of all) {
    if (inside.includes(other.scenario_id) || !['in_effect', 'agreed', 'proposed'].includes(other.state)) continue;
    const refers = other.refers_to.filter((id) => inside.includes(id));
    const shared = other.modules.filter((m) => modules.includes(m));
    const answer = given.find((g) => g.scenario_id === other.scenario_id);
    const because = [
      ...refers.map((id) => `refers to ${id}`),
      ...(shared.length ? [`shares ${shared.map((m) => graph.fullName(m)).join(', ')}`] : []),
      ...(answer && !refers.length && !shared.length ? ['named in the assessment'] : []),
    ];
    if (!because.length) continue;
    const mustClear = refers.length > 0 && other.state !== 'proposed';
    const outdated = !!answer && answer.revision !== proposal.revision;
    const line: ImpactRow = {
      scenario: graph.brief(other.scenario_id), because, answer: answer?.answer ?? 'not_assessed',
      ...(answer && { effect: answer.effect ?? undefined, reason: answer.reason, by: who(graph, answer) }),
      ...(outdated && { outdated }),
      holds_up_the_proposal: mustClear || answer?.answer === 'affected',
    };
    if (answer?.answer === 'not_affected') {
      line.without_evidence = true;
      if (mustClear && !outdated) {
        const needed = new Approvers(graph);
        addApprovers(needed, other.scenario_id, other);
        const done = confirmed.filter((c) => c.impact_id === answer.id).map((c) => c.person_id);
        const missing = [...needed.needed.keys()].filter((p) => !done.includes(p));
        line.confirmed_by = done.map((p) => graph.brief(p));
        line.waiting_for = missing.map((p) => graph.brief(p));
        line.holds_up_the_proposal = missing.length > 0 || needed.gaps.length > 0;
      }
    }
    result.push(line);
  }
  return result.sort((a, b) => Number(b.holds_up_the_proposal) - Number(a.holds_up_the_proposal));
}

// ---- Problems ----

export type Problem = { holds_up_the_proposal: boolean; about: string; text: string; can_be_set_aside?: true; other?: string };

async function problemsOf(
  tx: Tx, graph: Graph, proposal: Proposal, parts: Part[], impact: ImpactRow[], gaps: string[], all: Content[],
): Promise<Problem[]> {
  const problems: Problem[] = [];
  const stop = (about: string, text: string, more: Partial<Problem> = {}) => problems.push({ holds_up_the_proposal: true, about, text, ...more });
  const point = (about: string, text: string) => problems.push({ holds_up_the_proposal: false, about, text });

  if (!parts.length) stop(proposal.id, 'It contains no scenario.');
  for (const gap of unique(gaps)) stop(proposal.id, gap);

  const questions = await openQuestions(tx);
  for (const q of questions) {
    if (q.about === proposal.id || parts.some((p) => p.scenario_id === q.about)) stop(q.about, `Question ${q.id} is open: ${q.body}`);
  }

  const drafts = parts.flatMap((p) => (p.draft ? [p.draft] : []));
  const levels = await evidenceLevels(tx, drafts);
  const sourced = new Set((await rows(
    tx, "select distinct statement_id from evidence where statement_id = any($1)", [drafts.flatMap((d) => d.statements.map((s) => s.id))],
  )).map((r) => r.statement_id));

  for (const { scenario_id: id, draft, base } of parts) {
    if (!draft) continue;
    if (!draft.processes.length) stop(id, 'No business process expects it.');
    if (!draft.modules.length) stop(id, 'No module delivers it.');
    if (draft.statements.some((s) => s.manual) && !draft.teams.length) stop(id, 'It has a manual step, but no team that carries it out.');
    for (const s of draft.statements) {
      if (proposal.scenario_kind === 'change' && !s.proof) stop(id, `"${s.key}" does not say how it will be proven.`);
      if (proposal.scenario_kind === 'existing' && !sourced.has(s.id)) stop(id, `"${s.key}" has no reference to what it was taken from.`);
      if (s.manual && !s.recheck) point(id, `"${s.key}" is a manual step, but does not say how often it is checked again.`);
    }
    if (draft.statements.length === 1) point(id, 'It has no variations. Does the outcome never change?');
    if (levels.get(draft.id) === 'contradicted') point(id, 'The latest evidence contradicts it.');
    if (proposal.state !== 'agreed' && base && draft.based_on !== base.id) {
      point(id, `It was drafted before version ${base.number} was agreed. Check that it keeps what that version changed.`);
    }
  }

  // Overlap with every other scenario that is agreed, in effect, or in an open proposal.
  const others = all.filter((c) => ['in_effect', 'agreed', 'proposed'].includes(c.state));
  const alike = await rows(
    tx,
    `with doc as (
       select v.id, v.scenario_id, v.title || ' ' || v.situation || ' ' || s.result as d
       from version v join version_statement vs on vs.version_id = v.id and vs.key = 'outcome' join statement s on s.id = vs.statement_id)
     select a.scenario_id as a, b.scenario_id as b from doc a, doc b
     where a.id = any($1) and b.id = any($2) and a.scenario_id <> b.scenario_id and similarity(a.d, b.d) >= $3
       and not exists (select from overlap_dismissal o
         where o.scenario_a = least(a.scenario_id, b.scenario_id) and o.scenario_b = greatest(a.scenario_id, b.scenario_id))`,
    [drafts.map((d) => d.id), unique([...drafts, ...others].map((d) => d.id)), OVERLAP],
  );
  const reported = new Set<string>();
  for (const { a, b } of alike) {
    const pair = [a, b].sort().join(' ');
    const mine = drafts.find((d) => d.scenario_id === a)!;
    const its = drafts.find((d) => d.scenario_id === b) ?? others.find((d) => d.scenario_id === b)!;
    const retiring = parts.some((p) => p.scenario_id === b && p.action === 'retire');
    if (reported.has(pair) || retiring || mine.refers_to.includes(b) || its.refers_to.includes(a)) continue;
    reported.add(pair);
    stop(a, `It may overlap with ${b} "${its.title}". Refer to it, share it, or change both.`, { can_be_set_aside: true, other: b });
  }

  for (const line of impact) {
    if (!line.holds_up_the_proposal) continue;
    const { id, name } = line.scenario;
    if (line.answer === 'affected') stop(id, `"${name}" is affected, so it has to join the proposal: ${line.reason}`);
    else if (line.answer === 'cannot_tell') stop(id, `"${name}" refers to a changed scenario, and it is not clear whether it is affected: ${line.reason}`);
    else if (line.answer === 'not_assessed') stop(id, `"${name}" refers to a changed scenario and has not been assessed.`);
    else if (line.outdated) stop(id, `"${name}" was assessed for an earlier revision. Assess it again.`);
    else stop(id, `"Not affected" for "${name}" has to be confirmed by ${line.waiting_for!.map((p) => p.name).join(', ') || 'its owners, but there are none'}.`);
  }
  return problems.sort((a, b) => Number(b.holds_up_the_proposal) - Number(a.holds_up_the_proposal));
}

// ---- The whole picture ----

export async function examine(tx: Tx, graph: Graph, proposal: Proposal) {
  const parts = await partsOf(tx, proposal);
  const all = await currentContents(tx);
  const approvers = new Approvers(graph);
  for (const part of parts) addApprovers(approvers, part.scenario_id, part.draft, part.base);
  const closed = proposal.state === 'agreed' || proposal.state === 'withdrawn';
  const impact = await impactOf(tx, graph, proposal, parts, all);
  const problems = closed ? [] : await problemsOf(tx, graph, proposal, parts, impact, approvers.gaps, all);

  const answers = await rows(
    tx, 'select distinct on (person_id) * from approval where proposal_id = $1 order by person_id, id desc', [proposal.id],
  );
  const approved = answers.filter((a) => a.answer === 'approve' && a.revision === proposal.revision);
  // An objection holds until it is taken back, also when the proposal is revised.
  const objections = answers.filter((a) => a.answer === 'object' && approvers.needed.has(a.person_id));
  const needed = approvers.show(approvers.needed).map((a) => ({
    ...a,
    answer: objections.some((o) => o.person_id === a.person.id) ? 'objected' as const
      : approved.some((o) => o.person_id === a.person.id) ? 'approved' as const : 'missing' as const,
    reason: (objections.find((o) => o.person_id === a.person.id) ?? approved.find((o) => o.person_id === a.person.id))?.reason || undefined,
  }));
  const notified = approvers.show(approvers.notified).filter((n) => !approvers.needed.has(n.person.id));
  const can_be_agreed = proposal.state === 'open' && needed.length > 0 && needed.every((a) => a.answer === 'approved')
    && !problems.some((p) => p.holds_up_the_proposal);
  return { parts, impact, problems, approvals: needed, notified, can_be_agreed };
}

export async function readProposal(tx: Tx, ref: string) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, ref);
  const seen = await examine(tx, graph, proposal);
  const needs = await rows(tx, 'select n.* from proposal_need p join need n on n.id = p.need_id where p.proposal_id = $1', [proposal.id]);
  const alternatives = await rows(
    tx,
    `select distinct p.id from proposal p join proposal_item i on i.proposal_id = p.id and i.dropped_event is null
     where p.state in ('draft', 'open') and p.id <> $1 and i.scenario_id = any($2) order by p.id`,
    [proposal.id, seen.parts.map((p) => p.scenario_id)],
  );
  return {
    ...graph.brief(proposal.id),
    kind: proposal.scenario_kind, state: proposal.state, state_reason: proposal.state_reason || undefined, revision: proposal.revision,
    why: proposal.why, rejected_alternatives: proposal.alternatives || undefined, revisit: proposal.revisit || undefined,
    by: who(graph, proposal),
    answers_needs: needs.map((n) => ({ id: n.id, words: n.words, stakeholder: graph.brief(n.stakeholder) })),
    other_proposals_for_the_same_scenarios: alternatives.map((a) => graph.brief(a.id)),
    problems: seen.problems,
    approvals: seen.approvals,
    notified: seen.notified,
    impact: seen.impact,
    scenarios: await each(seen.parts, async (p) => ({
      id: p.scenario_id, action: p.action, reason: p.reason || undefined,
      proposed: p.draft && (await showWithEvidence(tx, graph, p.draft)),
      now: p.base && { version: p.base.number, state: p.base.state, ...(await showWithEvidence(tx, graph, p.base)) },
    })),
    messages: await messagesAbout(tx, graph, proposal.id),
  };
}

export async function listProposals(tx: Tx) {
  const graph = await Graph.load(tx);
  const list = await rows<Proposal>(
    tx, 'select p.*, e.agent, e.acts_for from proposal p join event e on e.id = p.event_id order by p.event_id desc',
  );
  return each(list, async (p) => {
    const seen = await examine(tx, graph, p);
    return {
      ...graph.brief(p.id), kind: p.scenario_kind, state: p.state, revision: p.revision, by: who(graph, p),
      scenarios: seen.parts.map((s) => graph.brief(s.scenario_id)),
      in_the_way: seen.problems.filter((x) => x.holds_up_the_proposal).length,
      approvals_missing: seen.approvals.filter((a) => a.answer !== 'approved').map((a) => a.person),
      cannot_tell: seen.impact.filter((i) => i.answer === 'cannot_tell').length,
    };
  });
}

// ---- Drafting ----

export async function startProposal(
  tx: Tx, event: number,
  input: { title: string; kind: 'existing' | 'change'; why: string; rejected_alternatives?: string; revisit?: string; answers_needs?: string[] },
) {
  const edit = await Editor.open(tx, event);
  const { id } = await edit.add('proposal', input.title);
  await tx.query(
    'insert into proposal (id, scenario_kind, why, alternatives, revisit, event_id) values ($1, $2, $3, $4, $5, $6)',
    [id, input.kind, input.why, input.rejected_alternatives ?? '', input.revisit ?? '', event],
  );
  for (const need of unique((input.answers_needs ?? []).map((n) => edit.graph.find(n, 'need').id))) {
    await tx.query('insert into proposal_need values ($1, $2, $3)', [id, need, event]);
  }
  return { proposal: id };
}

async function openForEditing(tx: Tx, graph: Graph, actor: Actor, ref: string) {
  const proposal = await loadProposal(tx, graph, ref);
  if (proposal.state === 'agreed' || proposal.state === 'withdrawn') {
    throw new LoomError(`${proposal.id} is ${proposal.state}. Start a new proposal instead.`);
  }
  if (proposal.acts_for !== actor.actsFor) {
    throw new LoomError(`${proposal.id} was made for ${graph.item(proposal.acts_for).name}. Only they, or an agent acting for them, can change it.`);
  }
  return proposal;
}

const revise = (tx: Tx, proposal: string) => tx.query('update proposal set revision = revision + 1 where id = $1', [proposal]);

export type StatementInput = {
  then: string; proof?: string; manual?: boolean; recheck?: string; sources?: { reference: string; module?: string; observed?: string }[];
};
export type DraftInput = {
  proposal: string; scenario?: string; title: string; situation: string; outcome: StatementInput;
  variations?: (StatementInput & { when: string; only_for_product?: string })[];
  processes: { process: string; position?: number }[]; modules: string[]; teams?: string[]; refers_to?: string[];
  questions?: string[]; settles_questions?: number[]; seen_on?: string;
};

export async function draftScenario(tx: Tx, event: number, actor: Actor, input: DraftInput) {
  const edit = await Editor.open(tx, event);
  const graph = edit.graph;
  const proposal = await openForEditing(tx, graph, actor, input.proposal);

  let scenario = input.scenario ? graph.find(input.scenario, 'scenario') : undefined;
  const base = scenario && (await baseOf(tx, scenario.id, proposal.scenario_kind));
  const part = scenario && (await row<ProposalItem>(
    tx, 'select * from proposal_item where proposal_id = $1 and scenario_id = $2 and dropped_event is null', [proposal.id, scenario.id],
  ));
  if (scenario && !part && !base) {
    throw new LoomError(`${scenario.id} is not ${proposal.scenario_kind === 'change' ? 'agreed or ' : ''}in effect. Revise it in the proposal that adds it, or leave out "scenario" to draft a new one.`);
  }
  if (part?.action === 'retire') throw new LoomError(`${proposal.id} retires ${scenario!.id}. Drop it from the proposal before changing it.`);
  if (scenario && !base) await edit.correct(scenario, { name: input.title });
  scenario ??= await edit.add('scenario', input.title);
  if (!part) {
    await tx.query('insert into proposal_item (proposal_id, scenario_id, action, event_id) values ($1, $2, $3, $4)', [
      proposal.id, scenario.id, base ? 'change' : 'add', event,
    ]);
  }

  const version = (await row<{ id: number }>(
    tx,
    'insert into version (scenario_id, proposal_id, based_on, title, situation, event_id) values ($1, $2, $3, $4, $5, $6) returning id',
    [scenario.id, proposal.id, base?.id ?? null, input.title, input.situation, event],
  ))!.id;
  const link = async (kind: string, ids: string[], positions: (number | undefined)[] = []) => {
    for (const [i, id] of ids.entries()) {
      if (ids.indexOf(id) !== i) continue;
      if (id === scenario!.id) throw new LoomError('A scenario cannot refer to itself.');
      await tx.query('insert into version_link values ($1, $2, $3, $4)', [version, kind, id, positions[i] ?? 0]);
    }
  };
  await link('process', input.processes.map((p) => graph.find(p.process, 'process').id), input.processes.map((p) => p.position));
  await link('module', input.modules.map((m) => graph.find(m, 'module').id));
  await link('refers_to', (input.refers_to ?? []).map((s) => graph.find(s, 'scenario').id));
  const teams = (input.teams ?? []).map((t) => graph.find(t, 'team'));
  const dev = teams.find((t) => t.team_type === 'dev');
  if (dev) throw new LoomError(`${dev.name} is a dev team. It is found through the modules. Name only business ops teams that carry out manual steps.`);
  await link('team', teams.map((t) => t.id));

  // Statements that stay the same keep their identity within the proposal, and with it their evidence.
  const earlier = await rows(
    tx,
    `select distinct s.* from statement s join version_statement vs on vs.statement_id = s.id join version v on v.id = vs.version_id
     where v.proposal_id = $1 and v.scenario_id = $2 order by s.id`,
    [proposal.id, scenario.id],
  );
  const evidence: EvidenceInput[] = [];
  const list = [{ when: '', ...input.outcome } as NonNullable<DraftInput['variations']>[number], ...(input.variations ?? [])];
  const used = new Set<number>();
  for (const [position, s] of list.entries()) {
    const key = position ? `V${position}` : 'outcome';
    const product = s.only_for_product ? graph.find(s.only_for_product, 'product').id : null;
    const values = [s.when, s.then, s.proof ?? '', s.manual ?? false, s.recheck ?? '', product];
    const same = earlier.find((e) => !used.has(e.id)
      && JSON.stringify([e.condition, e.result, e.proof, e.manual, e.recheck, e.product_id]) === JSON.stringify(values));
    const id = same?.id ?? (await row<{ id: number }>(
      tx,
      `insert into statement (condition, result, proof, manual, recheck, product_id, event_id)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [...values, event],
    ))!.id;
    used.add(id);
    await tx.query('insert into version_statement values ($1, $2, $3, $4)', [version, id, key, position]);
    for (const source of s.sources ?? []) {
      if (!input.seen_on) throw new LoomError('Say in "seen_on" which version of the software the sources belong to.');
      evidence.push({ statement: key, kind: 'source', result: 'matches', seen_on: input.seen_on, ...source });
    }
  }
  const [content] = await contents(tx, 'select * from version_now where id = $1', [version]);
  await addEvidence(tx, event, graph, content, evidence);

  for (const body of input.questions ?? []) {
    await tx.query("insert into message (about, kind, body, event_id) values ($1, 'question', $2, $3)", [scenario.id, body, event]);
  }
  for (const question of input.settles_questions ?? []) {
    const open = (await openQuestions(tx)).find((q) => q.id === question && q.about === scenario!.id);
    if (!open) throw new LoomError(`${scenario.id} has no open question ${question}.`);
    await tx.query("insert into question_closing (question_id, how, event_id) values ($1, 'answered_in_scenario', $2)", [question, event]);
  }
  await revise(tx, proposal.id);
  return { scenario: scenario.id, ...(await summary(tx, proposal.id)) };
}

/** What the author has to know after each edit. */
async function summary(tx: Tx, id: string) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, id);
  const seen = await examine(tx, graph, proposal);
  return {
    proposal: id, state: proposal.state, revision: proposal.revision, problems: seen.problems,
    ...(proposal.scenario_kind === 'change' && {
      to_assess: seen.impact.filter((i) => i.answer === 'not_assessed' || i.outdated).map((i) => ({ ...i.scenario, because: i.because })),
    }),
  };
}

export async function proposeRetiring(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenario: string; reason: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  if (proposal.scenario_kind === 'existing') throw new LoomError('Retiring a scenario is a change. Start a proposal of the kind "change".');
  const { id } = graph.find(input.scenario, 'scenario');
  if (!(await baseOf(tx, id, 'change'))) throw new LoomError(`${id} is not agreed or in effect, so there is nothing to retire.`);
  const there = await row(
    tx, 'select id from proposal_item where proposal_id = $1 and scenario_id = $2 and dropped_event is null', [proposal.id, id],
  );
  if (there) throw new LoomError(`${id} is already in ${proposal.id}. Drop it first.`);
  await tx.query("insert into proposal_item (proposal_id, scenario_id, action, reason, event_id) values ($1, $2, 'retire', $3, $4)", [
    proposal.id, id, input.reason, event,
  ]);
  await revise(tx, proposal.id);
  return summary(tx, proposal.id);
}

export async function dropFromProposal(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenario: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const { id } = graph.find(input.scenario, 'scenario');
  const { rowCount } = await tx.query(
    'update proposal_item set dropped_event = $3 where proposal_id = $1 and scenario_id = $2 and dropped_event is null',
    [proposal.id, id, event],
  );
  if (!rowCount) throw new LoomError(`${id} is not in ${proposal.id}.`);
  await revise(tx, proposal.id);
  return summary(tx, proposal.id);
}

export async function submitProposal(tx: Tx, actor: Actor, ref: string) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, ref);
  if (proposal.state === 'open') throw new LoomError(`${proposal.id} is already open.`);
  if (!(await partsOf(tx, proposal)).length) throw new LoomError(`${proposal.id} contains no scenario.`);
  await tx.query("update proposal set state = 'open' where id = $1", [proposal.id]);
  return { ...(await summary(tx, proposal.id)), approvals_needed: (await examine(tx, graph, proposal)).approvals };
}

export async function withdrawProposal(tx: Tx, actor: Actor, input: { proposal: string; reason: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  await tx.query("update proposal set state = 'withdrawn', state_reason = $2 where id = $1", [proposal.id, input.reason]);
  return { proposal: proposal.id, state: 'withdrawn' };
}

export type Assessment = {
  scenario: string; answer: 'affected' | 'not_affected' | 'cannot_tell'; effect?: 'statement_no_longer_true' | 'new_case'; reason: string;
};

export async function assessImpact(tx: Tx, event: number, input: { proposal: string; assessments: Assessment[] }) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.scenario_kind === 'existing') throw new LoomError('A proposal for existing behavior changes nothing, so it has no impact.');
  if (!['draft', 'open'].includes(proposal.state)) throw new LoomError(`${proposal.id} is ${proposal.state}.`);
  const inside = (await partsOf(tx, proposal)).map((p) => p.scenario_id);
  for (const a of input.assessments) {
    const { id } = graph.find(a.scenario, 'scenario');
    if (inside.includes(id)) throw new LoomError(`${id} is part of ${proposal.id}, so there is nothing to assess.`);
    if (a.answer === 'affected' && !a.effect) throw new LoomError(`Say how ${id} is affected: a statement is no longer true, or there is a new case.`);
    await tx.query(
      'insert into impact (proposal_id, revision, scenario_id, answer, effect, reason, event_id) values ($1, $2, $3, $4, $5, $6, $7)',
      [proposal.id, proposal.revision, id, a.answer, a.answer === 'affected' ? a.effect : null, a.reason, event],
    );
  }
  return { proposal: proposal.id, revision: proposal.revision, impact: (await examine(tx, graph, proposal)).impact };
}

// ---- Only people ----

async function requireApprover(tx: Tx, graph: Graph, actor: Actor, proposal: Proposal) {
  if (proposal.state !== 'open') throw new LoomError(`${proposal.id} is ${proposal.state}, not open.`);
  const seen = await examine(tx, graph, proposal);
  if (!seen.approvals.some((a) => a.person.id === actor.actsFor)) {
    throw new LoomError(`The approval of ${graph.item(actor.actsFor).name} is not needed for ${proposal.id}. They can give an opinion.`);
  }
  return seen;
}

export async function answerProposal(
  tx: Tx, event: number, actor: Actor,
  input: { proposal: string; revision: number; answer: 'approve' | 'object' | 'withdraw_objection'; reason?: string },
) {
  refusedForAgents(actor, 'approve or object');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  const seen = await requireApprover(tx, graph, actor, proposal);
  if (input.revision !== proposal.revision) {
    throw new LoomError(`${proposal.id} was revised. You read revision ${input.revision}, and it is now ${proposal.revision}.`);
  }
  if (input.answer === 'object' && !input.reason) throw new LoomError('Say why you object.');
  const mine = seen.approvals.find((a) => a.person.id === actor.actsFor)!;
  if (input.answer === 'withdraw_objection' && mine.answer !== 'objected') throw new LoomError('You have no objection to take back.');
  await tx.query('insert into approval (proposal_id, revision, person_id, answer, reason, event_id) values ($1, $2, $3, $4, $5, $6)', [
    proposal.id, proposal.revision, actor.actsFor, input.answer, input.reason ?? '', event,
  ]);
  await agreeWhereReady(tx, event);
  return { proposal: proposal.id, state: (await loadProposal(tx, graph, proposal.id)).state };
}

export async function confirmNotAffected(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenario: string }) {
  refusedForAgents(actor, 'confirm that a scenario is not affected');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.state !== 'open') throw new LoomError(`${proposal.id} is ${proposal.state}, not open.`);
  const { id } = graph.find(input.scenario, 'scenario');
  const line = (await examine(tx, graph, proposal)).impact.find((i) => i.scenario.id === id);
  if (!line?.waiting_for?.some((p) => p.id === actor.actsFor)) {
    throw new LoomError(`${proposal.id} is not waiting for ${graph.item(actor.actsFor).name} to confirm anything about ${id}.`);
  }
  await tx.query(
    `insert into impact_confirmation
     select id, $3, $4 from impact where proposal_id = $1 and scenario_id = $2 order by id desc limit 1`,
    [proposal.id, id, actor.actsFor, event],
  );
  await agreeWhereReady(tx, event);
  return { proposal: proposal.id, state: (await loadProposal(tx, graph, proposal.id)).state };
}

export async function dismissOverlap(
  tx: Tx, event: number, actor: Actor, input: { proposal: string; scenario: string; other: string; reason: string },
) {
  refusedForAgents(actor, 'decide that an overlap is not real');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  const seen = await requireApprover(tx, graph, actor, proposal);
  const pair = [graph.find(input.scenario, 'scenario').id, graph.find(input.other, 'scenario').id].sort();
  if (!seen.problems.some((p) => p.other && [p.about, p.other].sort().join() === pair.join())) {
    throw new LoomError(`${proposal.id} has no possible overlap between ${pair.join(' and ')}.`);
  }
  await tx.query('insert into overlap_dismissal values ($1, $2, $3, $4, $5)', [...pair, actor.actsFor, input.reason, event]);
  await agreeWhereReady(tx, event);
  return { proposal: proposal.id, state: (await loadProposal(tx, graph, proposal.id)).state };
}

/** The last approval, or a person removing the last problem, turns an open proposal into a decision. */
export async function agreeWhereReady(tx: Tx, event: number) {
  const open = await rows<{ id: string }>(tx, "select id from proposal where state = 'open' order by event_id");
  for (const { id } of open) {
    const edit = await Editor.open(tx, event);
    const proposal = await loadProposal(tx, edit.graph, id);
    const seen = await examine(tx, edit.graph, proposal);
    if (seen.can_be_agreed) await agree(edit, proposal, seen.parts);
  }
}

async function agree(edit: Editor, proposal: Proposal, parts: Part[]) {
  const { tx, event } = edit;
  const decision = await edit.add('decision', edit.graph.item(proposal.id).name);
  await tx.query('insert into decision values ($1, $2, $3, $4, $5, $6, $7, $8)', [
    decision.id, proposal.id, proposal.revision, edit.graph.item(proposal.id).name, proposal.why, proposal.alternatives, proposal.revisit, event,
  ]);
  const setState = (version: number, state: string) =>
    tx.query('insert into version_state (version_id, state, event_id) values ($1, $2, $3)', [version, state, event]);
  for (const { scenario_id, draft } of parts) {
    if (!draft) continue;
    const { next } = (await row<{ next: number }>(
      tx, 'select coalesce(max(number), 0) + 1 as next from version_now where scenario_id = $1', [scenario_id],
    ))!;
    // A change waits to be delivered, next to the version in effect. Existing behavior is in effect already.
    const replaced = proposal.scenario_kind === 'existing' ? 'in_effect' : 'agreed';
    const old = await rows(tx, 'select id from version_now where scenario_id = $1 and state = $2', [scenario_id, replaced]);
    for (const v of old) await setState(v.id, 'superseded');
    await tx.query('insert into decision_version values ($1, $2, $3)', [decision.id, draft.id, next]);
    await setState(draft.id, proposal.scenario_kind === 'existing' ? 'in_effect' : 'agreed');
    await edit.correct(edit.graph.item(scenario_id), { name: draft.title });
  }
  await tx.query("update proposal set state = 'agreed' where id = $1", [proposal.id]);
  // Others for the same scenarios are now compared with this version, so they have to be approved again.
  await tx.query(
    `update proposal set revision = revision + 1 where state in ('draft', 'open') and id in (
       select proposal_id from proposal_item where dropped_event is null and scenario_id = any($1))`,
    [parts.map((p) => p.scenario_id)],
  );
}

/** Records that people now get what an agreed change says. Loom only notes it, and never switches anything. */
export async function putIntoEffect(tx: Tx, event: number, actor: Actor, ref: string) {
  refusedForAgents(actor, 'record that a change is in effect');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, ref);
  if (proposal.state !== 'agreed' || proposal.scenario_kind !== 'change') throw new LoomError(`${proposal.id} is not an agreed change.`);
  const setState = (version: number, state: string) =>
    tx.query('insert into version_state (version_id, state, event_id) values ($1, $2, $3)', [version, state, event]);
  let changed = 0;
  for (const { scenario_id, action, draft } of await partsOf(tx, proposal)) {
    if (action !== 'retire' && draft?.state !== 'agreed') continue;
    const replaced = action === 'retire' ? ['agreed', 'in_effect'] : ['in_effect'];
    const old = await rows(tx, 'select id from version_now where scenario_id = $1 and state = any($2)', [scenario_id, replaced]);
    for (const v of old) await setState(v.id, action === 'retire' ? 'retired' : 'superseded');
    if (draft) await setState(draft.id, 'in_effect');
    changed += draft ? 1 : old.length;
  }
  if (!changed) throw new LoomError(`Nothing in ${proposal.id} waits to come into effect.`);
  return { proposal: proposal.id, scenarios_changed: changed };
}
