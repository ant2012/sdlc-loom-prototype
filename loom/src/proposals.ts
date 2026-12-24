import { each, LoomError, refusedForAgents, row, rows, rowsOf, together, type Actor, type Tx } from './db.ts';
import { Editor, Graph, PAGE, unique, type Brief, type Page } from './graph.ts';
import { addContractApprovers, changesIn, dropContractChange, putContractsIntoEffect, showChanges, type ContractChange } from './contracts.ts';
import { audiencesOf, deliveryOf, rolloutOf, stepsOf } from './delivery.ts';
import { tellStakeholders } from './needs.ts';
import { isAsked, notify } from './people.ts';
import {
  addEvidence, baseOf, basesOf, contents, currentContents, evidenceLevels, findScenarios, judge, markAsWrong, messagesAbout, onlyFor, openQuestions, scenariosLinkedTo, showWithEvidence, takeBackMarks, who, withInside, withTalk,
  type Content, type EvidenceInput,
} from './scenarios.ts';
import { copyFlow, flowAsSent, partiesNear, sameFlow, saveFlow, type FlowInput } from './steps.ts';

export type Proposal = {
  id: string; scenario_kind: 'existing' | 'change' | 'rollout'; batch: boolean; rollout_of: string | null; running_rollout: 'continues' | 'ends' | null;
  overlap: string; source_base: string; ends_when: string; ends_on: Date | null; revisit_on: Date | null; why: string; alternatives: string; revisit: string;
  state: 'draft' | 'open' | 'agreed' | 'withdrawn'; state_reason: string; revision: number; agent: string | null; acts_for: string;
};
type ProposalItem = { scenario_id: string; action: 'add' | 'change' | 'retire'; reason: string };
/** A scenario in a proposal: what is proposed, and what counts until then. */
export type Part = ProposalItem & { draft?: Content; base?: Content };

export async function loadProposal(tx: Tx, graph: Graph, ref: string): Promise<Proposal> {
  const { id } = graph.find(ref, 'proposal');
  return (await rowsOf<Proposal>(tx, 'id', [id], 'select p.*, e.agent, e.acts_for from proposal p join event e on e.id = p.event_id where p.id = any($1)'))[0]!;
}

export async function partsOf(tx: Tx, proposal: Proposal): Promise<Part[]> {
  const items = (await rowsOf<ProposalItem & { proposal_id: string }>(
    tx, 'proposal_id', [proposal.id], 'select proposal_id, scenario_id, action, reason from proposal_item where proposal_id = any($1) and dropped_event is null order by id',
  )).map(({ proposal_id, ...item }) => item);
  const drafts = await withInside(tx, await rowsOf(
    tx, 'proposal_id', [proposal.id], 'select distinct on (proposal_id, scenario_id) * from version_now where proposal_id = any($1) order by proposal_id, scenario_id, id desc',
  ));
  const closed = proposal.state !== 'draft' && proposal.state !== 'open';
  const bases = closed ? [] : await basesOf(tx, items.map((i) => i.scenario_id), proposal.scenario_kind === 'existing' ? 'existing' : 'change');
  const replaced = closed ? await contents(tx, 'select * from version_now where id = any($1)', [drafts.map((d) => d.based_on).filter(Boolean)]) : [];
  const parts: Part[] = [];
  for (const item of items) {
    const draft = item.action === 'retire' ? undefined : drafts.find((d) => d.scenario_id === item.scenario_id);
    // Once decided, the proposal is compared with what it replaced, not with itself.
    const base = !closed ? bases.find((b) => b.scenario_id === item.scenario_id)
      : draft ? replaced.find((r) => r.id === draft.based_on)
      : await baseOf(tx, item.scenario_id, proposal.scenario_kind === 'existing' ? 'existing' : 'change');
    parts.push({ ...item, draft, base });
  }
  return parts;
}

// ---- Who approves ----

type Approver = { person: Brief; because: string[] };

export class Approvers {
  graph: Graph;
  /** Those who approve as product owners. Withdrawing an agreed change needs them again. */
  productOwners = new Set<string>();
  needed = new Map<string, string[]>();
  notified = new Map<string, string[]>();
  gaps: string[] = [];

  constructor(graph: Graph) {
    this.graph = graph;
  }

  add(to: Map<string, string[]>, people: string[], because: string) {
    for (const p of people) to.set(p, unique([...(to.get(p) ?? []), because]));
  }

  owners(id: string, needed: boolean, gapIfNone = true) {
    const owners = this.graph.accountable(id);
    const { name, kind } = this.graph.item(id);
    for (const { person, approves } of owners) {
      this.add(needed ? this.needed : this.notified, [approves], `approves the ${kind} ${name}${this.instead(person, approves)}`);
      if (needed) this.productOwners.add(approves);
      if (person !== approves) this.add(this.notified, [person], `is accountable for the ${kind} ${name}`);
    }
    if (needed && gapIfNone && !owners.length) this.gaps.push(`Nobody can approve changes to the ${kind} ${id} "${name}".`);
  }

  private instead(person: string, approves: string) {
    return person === approves ? '' : `, delegated by ${this.graph.item(person).name}`;
  }

  leads(id: string, needed: boolean) {
    const teams = this.graph.item(id).kind === 'team' ? [id] : this.graph.teamsBehind(id);
    const name = this.graph.fullName(id);
    if (needed && !teams.length) this.gaps.push(`No team is responsible for the module ${id} "${name}".`);
    for (const team of teams) {
      const leads = this.graph.leadsOf(team, id);
      const what = team === id ? 'which carries out manual steps' : `which delivers ${name}`;
      for (const { person, approves } of leads) {
        this.add(needed ? this.needed : this.notified, [approves], `leads ${this.graph.item(team).name}, ${what}${this.instead(person, approves)}`);
        if (person !== approves) this.add(this.notified, [person], `is accountable for ${this.graph.item(team).name}`);
      }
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
  // A scenario about one product concerns the owners of the others only if it was about them before.
  const about = [draft, base].filter((c) => c !== undefined).map((c) => c.statements[0]?.product_id);
  const others = (product: string) => about.every(Boolean) && !about.includes(product);
  for (const process of both('processes')) {
    // Those who share the scenario already keep what they have when another process joins or leaves.
    const concerned = ownersNeeded && (!change?.onlyProcesses || change.onlyProcesses.includes(process));
    to.owners(process, concerned);
    for (const product of graph.from(process, 'serves')) {
      to.owners(product, concerned && !others(product) && (!change?.onlyProducts || change.onlyProducts.includes(product)));
    }
    to.stakeholders(process);
  }
  to.owners(scenario, ownersNeeded && !change?.onlyProcesses, false);
  for (const module of both('modules')) to.leads(module, true);
  for (const team of both('teams')) to.leads(team, !change?.onlyModules);
  for (const team of graph.to(scenario, 'delivers')) to.leads(team, !change?.onlyModules);
}

const statementText = (s: Content['statements'][number]) =>
  JSON.stringify([s.condition, s.result, s.proof, s.manual, s.recheck, s.product_id, day(s.expected_by)]);
/** A date as people write it. */
export const day = (d: Date | string | null | undefined) => (d instanceof Date ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : d ?? null);
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** What differs between two versions, as far as it decides who approves. */
function compare(draft: Content, base: Content) {
  const old = base.statements.map(statementText);
  const now = draft.statements.map(statementText);
  const different = (c: Content, texts: string[]) => c.statements.filter((s) => !texts.includes(statementText(s)));
  const changed = [...different(draft, old), ...different(base, now)];
  const products = [draft, base].flatMap((c) => different(c, c === draft ? old : now).map((s) => onlyFor(c, s)));
  const restSame = draft.title === base.title && draft.situation === base.situation
    && sameSet(draft.teams, base.teams) && sameSet(draft.refers_to, base.refers_to) && sameFlow(draft, base);
  const modulesSame = sameSet(draft.modules, base.modules);
  const processesSame = sameSet(draft.processes, base.processes);
  return {
    changed,
    onlyModules: restSame && processesSame && !changed.length && !modulesSame,
    onlyProcesses: restSame && modulesSame && !changed.length && !processesSame
      ? unique([...draft.processes, ...base.processes]).filter((p) => !(draft.processes.includes(p) && base.processes.includes(p))) : undefined,
    onlyProducts: restSame && processesSame && modulesSame && products.length && products.every((p) => p !== null)
      ? unique(products) : undefined,
  };
}

// ---- Impact ----

export type ImpactRow = {
  scenario: Brief; because: string[]; answer: 'affected' | 'not_affected' | 'cannot_tell' | 'not_assessed';
  effect?: string; reason?: string; by?: string; outdated?: boolean;
  holds_up_the_proposal: boolean; confirmed_by?: Brief[]; waiting_for?: Brief[]; without_evidence?: true;
};

async function impactOf(tx: Tx, graph: Graph, proposal: Proposal, parts: Part[]): Promise<ImpactRow[]> {
  if (proposal.scenario_kind === 'existing') return [];
  const inside = parts.map((p) => p.scenario_id);
  const modules = unique(parts.flatMap((p) => [...(p.draft?.modules ?? []), ...(p.base?.modules ?? [])]));
  const given = await rowsOf(
    tx, 'proposal_id', [proposal.id],
    `select distinct on (i.proposal_id, i.scenario_id) i.*, e.agent, e.acts_for from impact i join event e on e.id = i.event_id
     where i.proposal_id = any($1) order by i.proposal_id, i.scenario_id, i.id desc`,
  );
  const confirmed = await rowsOf(
    tx, 'proposal_id', [proposal.id], 'select c.*, i.proposal_id from impact_confirmation c join impact i on i.id = c.impact_id where i.proposal_id = any($1)',
  );
  const candidates = await currentContents(tx, [
    ...await scenariosLinkedTo(tx, inside, ['refers_to']), ...await scenariosLinkedTo(tx, modules, ['module']), ...given.map((g) => g.scenario_id),
  ]);
  const result: ImpactRow[] = [];
  for (const other of candidates) {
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

export type Problem = { question?: number; holds_up_the_proposal: boolean; about: string; text: string; can_be_set_aside?: true; other?: string; point?: string };

async function problemsOf(
  tx: Tx, graph: Graph, proposal: Proposal, parts: Part[], impact: ImpactRow[], gaps: string[], changes: ContractChange[],
): Promise<Problem[]> {
  const problems: Problem[] = [];
  const stop = (about: string, text: string, more: Partial<Problem> = {}) => problems.push({ holds_up_the_proposal: true, about, text, ...more });
  const aside = new Set((await rowsOf(tx, 'scenario_id', parts.map((p) => p.scenario_id), 'select scenario_id, point from point_dismissal where scenario_id = any($1)')).map((d) => `${d.scenario_id} ${d.point}`));
  const point = (about: string, text: string, settled = false) => {
    if (settled || !aside.has(`${about} ${text}`)) problems.push({ holds_up_the_proposal: false, about, text, ...(!settled && { can_be_set_aside: true, point: text }) });
  };

  const steps = await stepsOf(tx, proposal.id);
  if (proposal.scenario_kind === 'rollout') {
    if (!steps.length) stop(proposal.id, 'It does not say which audiences get the change.');
  } else if (!parts.length && !changes.length) stop(proposal.id, 'It contains no scenario and no contract change.');
  if (steps.some((s) => s.audience_id || s.pilot) && !proposal.ends_when && !proposal.ends_on) {
    stop(proposal.id, 'It is rolled out in parts, but does not say what ends the partial rollout: a date or a result.');
  }
  if (proposal.scenario_kind === 'change' && !proposal.running_rollout) {
    const running = await audiencesOf(tx, parts.flatMap((p) => (p.draft && p.base?.state === 'agreed' ? [p.base.id] : [])));
    for (const p of parts) {
      if (p.base && running.get(p.base.id)?.on.length) stop(p.scenario_id, `Version ${p.base.number} is being rolled out. Say whether that rollout continues until this change replaces it, or ends.`);
    }
  }
  for (const gap of unique(gaps)) stop(proposal.id, gap);

  for (const q of await openQuestions(tx, [proposal.id, ...parts.map((p) => p.scenario_id)])) {
    // One about the version of another proposal does not concern this one.
    if (q.proposal_id && q.proposal_id !== proposal.id) continue;
    stop(q.about, `Question ${q.id} is open: ${q.body}`, { question: q.id });
  }

  const drafts = parts.flatMap((p) => (p.draft ? [p.draft] : []));
  const levels = await evidenceLevels(tx, drafts);
  const sourced = new Set((await rowsOf(
    tx, 'statement_id', drafts.flatMap((d) => d.statements.map((s) => s.id)), 'select distinct statement_id from evidence where statement_id = any($1)',
  )).map((r) => r.statement_id));

  for (const { scenario_id: id, draft, base } of parts) {
    if (!draft) continue;
    if (!draft.processes.length) stop(id, 'No business process expects it.');
    if (!draft.modules.length) stop(id, 'No module delivers it.');
    if (draft.statements.some((s) => s.manual) && !draft.teams.length) stop(id, 'It has a manual step, but no team that carries it out.');
    for (const s of draft.statements) {
      // What stays as it was is proven, or not, as before.
      const kept = base?.statements.some((b) => b.id === s.id);
      if (proposal.scenario_kind === 'change' && !s.proof && !kept) stop(id, `"${s.key}" does not say how it will be proven.`);
      if (proposal.scenario_kind === 'existing' && !sourced.has(s.id)) stop(id, `"${s.key}" has no reference to what it was taken from.`);
      if (s.manual && !s.recheck) point(id, `"${s.key}" is a manual step, but does not say how often it is checked again.`);
    }
    for (const s of draft.statements) {
      const vague = s.result.match(/\b(as expected|as usual|correctly|properly|appropriate(ly)?|as needed|if necessary|and so on|etc)\b/i)?.[0];
      if (vague) point(id, `"${s.key}" says "${vague}". Would two people read that the same way?`);
    }
    if (proposal.scenario_kind === 'existing') {
      for (const [i, s] of draft.steps.entries()) if (!s.source) stop(id, `Step ${i + 1} has no reference to what it was taken from.`);
    }
    if (draft.statements.length > 16) point(id, `It has ${draft.statements.length - 1} variations. Are these several situations?`);
    if (draft.statements.length === 1) point(id, 'It has no variations. Does the outcome never change?');
    if (levels.get(draft.id) === 'contradicted') point(id, 'The latest evidence contradicts it.', true);
    if (proposal.state !== 'agreed' && base && draft.based_on !== base.id) {
      point(id, `It was drafted before version ${base.number} was agreed. Check that it keeps what that version changed.`, true);
    }
  }

  // Overlap with every other scenario that is agreed, in effect, or in an open proposal.
  const alike = (await rowsOf<{ mine: number; a: string; b: string; version_id: number }>(
    tx, 'mine', drafts.map((d) => d.id),
    `select mine.id as mine, mine.scenario_id as a, its.scenario_id as b, its.id as version_id
     from (select version_a as id, version_b as other from version_alike where version_a = any($1)
       union all select version_b, version_a from version_alike where version_b = any($1)) x
     join version mine on mine.id = x.id join version its on its.id = x.other
     where true
       and not exists (select from overlap_dismissal d
         where d.scenario_a = least(mine.scenario_id, its.scenario_id) and d.scenario_b = greatest(mine.scenario_id, its.scenario_id))
     order by mine.id, its.id`,
  )).sort((x, y) => x.mine - y.mine || x.version_id - y.version_id);
  const others = (await currentContents(tx, alike.map((x) => x.b))).filter((c) => ['in_effect', 'agreed', 'proposed'].includes(c.state));
  const reported = new Set<string>();
  for (const { a, b, version_id } of alike) {
    // Only versions that count now, or that this proposal drafts.
    const its = [...drafts, ...others].find((d) => d.id === version_id);
    if (!its) continue;
    const pair = [a, b].sort().join(' ');
    const mine = drafts.find((d) => d.scenario_id === a)!;
    const retiring = parts.some((p) => p.scenario_id === b && p.action === 'retire');
    if (reported.has(pair) || retiring || mine.refers_to.includes(b) || its.refers_to.includes(a)) continue;
    reported.add(pair);
    stop(a, `It may overlap with ${b} "${its.title}". Refer to it, share it, or change both. If the overlap is not real, a person who approves can set this aside.`, { can_be_set_aside: true, other: b });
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

export async function approversOf(tx: Tx, graph: Graph, proposal: Proposal, parts: Part[], changes: ContractChange[]) {
  const approvers = new Approvers(graph);
  for (const part of parts) addApprovers(approvers, part.scenario_id, part.draft, part.base);
  await addContractApprovers(tx, approvers, changes);
  if (proposal.rollout_of) {
    // Going beyond a rollout needs the same people as the change itself.
    const change = await loadProposal(tx, graph, proposal.rollout_of);
    const same = await approversOf(tx, graph, change, await partsOf(tx, change), await changesIn(tx, change.id));
    approvers.needed = same.needed;
    approvers.notified = same.notified;
    approvers.productOwners = same.productOwners;
    approvers.gaps = same.gaps;
  }
  for (const r of await isAsked(tx, proposal.id, 'approval')) approvers.add(approvers.needed, [r.person_id], `was asked by ${graph.item(r.asked_by).name}`);
  return approvers;
}

/** The latest answer of each person. */
const answersTo = (tx: Tx, proposal: Proposal) =>
  rowsOf(tx, 'proposal_id', [proposal.id], 'select distinct on (proposal_id, person_id) * from approval where proposal_id = any($1) order by proposal_id, person_id, id desc');

export async function examine(tx: Tx, graph: Graph, proposal: Proposal) {
  const parts = await partsOf(tx, proposal);
  const changes = await changesIn(tx, proposal.id);
  const approvers = await approversOf(tx, graph, proposal, parts, changes);
  const closed = proposal.state === 'agreed' || proposal.state === 'withdrawn';
  const impact = await impactOf(tx, graph, proposal, parts);
  const problems = closed ? [] : await problemsOf(tx, graph, proposal, parts, impact, approvers.gaps, changes);

  const answers = await answersTo(tx, proposal);
  const approved = answers.filter((a) => a.answer === 'approve' && a.revision === proposal.revision);
  // An objection holds until it is taken back, also when the proposal is revised.
  const objections = answers.filter((a) => a.answer === 'object' && approvers.needed.has(a.person_id));
  // Once agreed, it shows who approved then. Who is responsible today can be someone else.
  const asked = proposal.state !== 'agreed' ? approvers.show(approvers.needed)
    : approved.map((a) => ({ person: graph.brief(a.person_id), because: approvers.needed.get(a.person_id) ?? ['approved it when it was agreed'] }));
  const needed = asked.map((a) => ({
    ...a,
    answer: objections.some((o) => o.person_id === a.person.id) ? 'objected' as const
      : approved.some((o) => o.person_id === a.person.id) ? 'approved' as const : 'missing' as const,
    reason: (objections.find((o) => o.person_id === a.person.id) ?? approved.find((o) => o.person_id === a.person.id))?.reason || undefined,
  }));
  const notified = approvers.show(approvers.notified).filter((n) => !approvers.needed.has(n.person.id));
  const can_be_agreed = proposal.state === 'open' && needed.length > 0 && needed.every((a) => a.answer === 'approved')
    && !problems.some((p) => p.holds_up_the_proposal);
  return { parts, impact, problems, approvals: needed, notified, can_be_agreed, changes, productOwners: approvers.productOwners };
}

/** With `only`, the content of just that scenario. With `brief`, no content, because a whole proposal can be too long for an agent. */
export async function readProposal(tx: Tx, ref: string, view: { only?: string; brief?: boolean } = {}) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, ref);
  const seen = await examine(tx, graph, proposal);
  const only = view.only && graph.find(view.only, 'scenario').id;
  if (only && !seen.parts.some((p) => p.scenario_id === only)) throw new LoomError(`${only} is not in ${proposal.id}.`);
  const levels = await evidenceLevels(tx, seen.parts.flatMap((p) => (p.draft ? [p.draft] : [])));
  const needs = await rows(tx, 'select n.* from proposal_need p join need n on n.id = p.need_id where p.proposal_id = $1', [proposal.id]);
  const alternatives = await rows(
    tx,
    `select distinct p.id from proposal p join proposal_item i on i.proposal_id = p.id and i.dropped_event is null
     where p.state in ('draft', 'open') and p.id <> $1 and i.scenario_id = any($2) order by p.id`,
    [proposal.id, seen.parts.map((p) => p.scenario_id)],
  );
  return {
    ...graph.brief(proposal.id),
    kind: proposal.scenario_kind, batch: proposal.batch || undefined, state: proposal.state, state_reason: proposal.state_reason || undefined, revision: proposal.revision,
    why: proposal.why, rejected_alternatives: proposal.alternatives || undefined, revisit: [day(proposal.revisit_on), proposal.revisit].filter(Boolean).join(', ') || undefined,
    ...(await rolloutOf(tx, graph, proposal)),
    ...(seen.changes.length && { contract_changes: showChanges(graph, seen.changes) }),
    ...(proposal.state === 'agreed' && proposal.scenario_kind === 'change' && {
      delivery: await deliveryOf(tx, graph, seen.parts.flatMap((p) => (p.draft ? [p.draft] : []))),
    }),
    decisions: (await rows(tx, 'select id from decision where proposal_id = $1 order by event_id', [proposal.id])).map((d) => graph.brief(d.id)),
    asked_for_an_opinion: (await isAsked(tx, proposal.id, 'opinion')).map((r) => graph.brief(r.person_id)),
    tickets: await rows(tx, 'select t.id, t.title, t.url, t.state from ticket t join ticket_reference r on r.ticket_id = t.id where r.item_id = $1 order by t.id', [proposal.id]),
    by: who(graph, proposal),
    answers_needs: needs.map((n) => ({ id: n.id, words: n.words, stakeholder: graph.brief(n.stakeholder) })),
    other_proposals_for_the_same_scenarios: alternatives.map((a) => graph.brief(a.id)),
    problems: seen.problems,
    approvals: seen.approvals,
    notified: seen.notified,
    ...(view.brief ? shortImpact(seen.impact) : { impact: seen.impact }),
    scenarios: view.brief ? seen.parts.map((p) => ({
      id: p.scenario_id, action: p.action, title: (p.draft ?? p.base)?.title, statements: p.draft?.statements.length,
      evidence_level: p.draft && levels.get(p.draft.id),
    })) : await each(seen.parts.filter((p) => !only || p.scenario_id === only), async (p) => ({
      id: p.scenario_id, action: p.action, reason: p.reason || undefined,
      proposed: p.draft && { state: p.draft.state, ...(await showWithEvidence(tx, graph, p.draft)) },
      now: p.base && { version: p.base.number, state: p.base.state, ...(await showWithEvidence(tx, graph, p.base)) },
    })),
    messages: await messagesAbout(tx, graph, proposal.id),
  };
}

/** Scenarios that only share a module can be very many. An agent gets the rest in full, and the first of these. */
function shortImpact(impact: ImpactRow[]) {
  const weak = impact.filter((i) => i.answer === 'not_assessed' && !i.holds_up_the_proposal);
  const cut = new Set(weak.slice(PAGE));
  return {
    impact: impact.filter((i) => !cut.has(i)),
    ...(cut.size && { more_that_only_share_a_module: cut.size, how_to_see_them: 'find_scenarios with the module' }),
  };
}

/** Open proposals that may concern a person or team. Some may turn out not to. */
export async function openProposalsNear(tx: Tx, graph: Graph, id: string) {
  const near = graph.concerns(id);
  const scenarios = unique([...near.filter((i) => graph.item(i).kind === 'scenario'), ...await scenariosLinkedTo(tx, near, ['process', 'module', 'team'])]);
  const people = [id, ...graph.peopleOf(id)];
  return (await rows<{ id: string }>(
    tx,
    `select p.id from proposal p join event e on e.id = p.event_id
     where p.state = 'open' and (e.acts_for = any($1)
       or exists (select from request r where r.proposal_id = p.id and r.person_id = any($1) and r.ended_event is null)
       or (p.rollout_of is not null) or exists (select from contract_change c where c.proposal_id = p.id and c.dropped_event is null)
       or exists (select from proposal_item i where i.proposal_id = p.id and i.dropped_event is null and i.scenario_id = any($2))
       or exists (select from impact i where i.proposal_id = p.id and i.scenario_id = any($2)))
     order by p.event_id`,
    [people, scenarios],
  )).map((r) => r.id);
}

/** Each line is examined in full, so a page is shorter than elsewhere. */
const PROPOSALS = 20;

export async function listProposals(tx: Tx, filter: { state?: 'live' | 'closed'; words?: string; concerns?: string; skip?: number }) {
  const graph = await Graph.load(tx);
  const values: unknown[] = [];
  const value = (v: unknown) => `$${values.push(v)}`;
  const where = ['true'];
  if (filter.state) where.push(`p.state ${filter.state === 'live' ? '' : 'not '}in ('draft', 'open')`);
  for (const word of filter.words?.split(/\s+/).filter(Boolean) ?? []) where.push(`strpos(lower(p.id || ' ' || i.name), lower(${value(word)})) > 0`);
  if (filter.concerns) {
    const { id } = graph.find(filter.concerns, 'person', 'team');
    const scenarios = await scenariosLinkedTo(tx, graph.concerns(id), ['process', 'module', 'team']);
    where.push(`(e.acts_for = ${value(id)} or exists (select from proposal_item x
      where x.proposal_id = p.id and x.dropped_event is null and x.scenario_id = any(${value(scenarios)})))`);
  }
  const list = await rows<Proposal & { total: number }>(
    tx,
    `select p.*, e.agent, e.acts_for, count(*) over () as total from proposal p join event e on e.id = p.event_id join item i on i.id = p.id
     where ${where.join(' and ')} order by p.event_id desc, length(p.id) desc, p.id desc limit ${PROPOSALS} offset ${value(filter.skip ?? 0)}`,
    values,
  );
  const found = await together(tx, list, async (p) => {
    const seen = await examine(tx, graph, p);
    return {
      ...graph.brief(p.id), kind: p.scenario_kind, state: p.state, revision: p.revision, by: who(graph, p),
      scenarios: seen.parts.map((s) => graph.brief(s.scenario_id)),
      in_the_way: seen.problems.filter((x) => x.holds_up_the_proposal).length,
      approvals_needed: seen.approvals.length,
      approvals_missing: seen.approvals.filter((a) => a.answer !== 'approved').map((a) => a.person),
      cannot_tell: seen.impact.filter((i) => i.answer === 'cannot_tell').length,
    };
  });
  return { total: list[0]?.total ?? 0, found: await withTalk(tx, found) } satisfies Page<unknown>;
}

// ---- Drafting ----

export async function startProposal(
  tx: Tx, event: number,
  input: {
    title: string; kind: 'existing' | 'change'; why: string; rejected_alternatives?: string; revisit?: string; revisit_on?: string;
    answers_needs?: string[]; batch?: boolean; source_base?: string;
  },
) {
  const edit = await Editor.open(tx, event);
  const { id } = await edit.add('proposal', input.title);
  await tx.query(
    'insert into proposal (id, scenario_kind, why, alternatives, revisit, event_id, revisit_on, batch, source_base) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
    [id, input.kind, input.why, input.rejected_alternatives ?? '', input.revisit ?? '', event, input.revisit_on ?? null, input.batch ?? false, input.source_base ?? ''],
  );
  for (const need of unique((input.answers_needs ?? []).map((n) => edit.graph.find(n, 'need').id))) {
    await tx.query('insert into proposal_need values ($1, $2, $3)', [id, need, event]);
  }
  // Given here and not only in a skill, because an agent forgets a skill when its conversation is summarized.
  return { proposal: id, ...(input.kind === 'existing' && { look_for_in_every_scenario: cases }) };
}

export async function openForEditing(tx: Tx, graph: Graph, actor: Actor, ref: string) {
  const proposal = await loadProposal(tx, graph, ref);
  if (proposal.state === 'agreed' || proposal.state === 'withdrawn') {
    throw new LoomError(`${proposal.id} is ${proposal.state}. Start a new proposal instead.`);
  }
  if (proposal.acts_for !== actor.actsFor) {
    throw new LoomError(`${proposal.id} was made for ${graph.item(proposal.acts_for).name}. Only they, or an agent acting for them, can change it.`);
  }
  return proposal;
}

export const revise = (tx: Tx, proposal: string) => tx.query('update proposal set revision = revision + 1 where id = $1', [proposal]);

/** Where variations hide. Nearly every one that was missed belongs to one of these. */
export const cases = {
  refused: 'Every check, permission, and state that stops it',
  failed: 'Another system does not answer, or says no halfway. What is already saved then?',
  repeated: 'The same action twice, or again after a failure',
  late: 'Something was already sent, paid, cancelled, or deleted',
  partly: 'Some items but not all. Zero, one, and many',
  who: 'Guest, customer, staff, another program. The API often allows what the screen does not',
  settings: 'Every setting read on the way, and its default',
  afterwards: 'Totals, stock, emails, and states elsewhere that follow',
};
export type Checked = Record<keyof typeof cases, string>;

export type StatementInput = {
  then: string; proof?: string; manual?: boolean; recheck?: string; expected_by?: string; looks_wrong?: string; sources?: { reference: string; module?: string; observed?: string }[];
};
export type DraftInput = {
  proposal: string; scenario?: string; title: string; situation: string; outcome: StatementInput & { only_for_product?: string };
  variations?: (StatementInput & { when: string; only_for_product?: string })[];
  processes: { process: string; position?: number }[]; modules: string[]; teams?: string[]; refers_to?: string[];
  questions?: string[]; settles_questions?: number[]; seen_on?: string; checked?: Checked;
  /** Without it, the steps of the version before stay. */
  flow?: FlowInput;
};

/** A source given as a path starts where the proposal says. */
function wholeLink(proposal: Proposal, reference: string) {
  if (!proposal.source_base && /^[^:\s]+#L\d/.test(reference)) {
    throw new LoomError(`"${reference}" is only a path, and ${proposal.id} has no source_base. Send the whole link, to a fixed version.`);
  }
  return proposal.source_base && !reference.includes('://') ? proposal.source_base + reference.replace(/^\//, '') : reference;
}

export async function draftScenario(tx: Tx, event: number, actor: Actor, input: DraftInput) {
  const edit = await Editor.open(tx, event);
  const graph = edit.graph;
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  if (proposal.scenario_kind === 'rollout') throw new LoomError(`${proposal.id} is only about the rollout of ${proposal.rollout_of}. Start another proposal to change scenarios.`);

  if (proposal.scenario_kind === 'existing' && proposal.state === 'open' && !input.scenario && !input.checked) {
    throw new LoomError('Say in "checked" what you found for each kind of case. The proposal is open already.');
  }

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

  // Statements that stay the same keep their identity, also from the version before, and with it their evidence.
  const earlier = await rows(
    tx,
    `select distinct s.* from statement s join version_statement vs on vs.statement_id = s.id join version v on v.id = vs.version_id
     where (v.proposal_id = $1 and v.scenario_id = $2) or v.id = $3 order by s.id`,
    [proposal.id, scenario.id, base?.id ?? null],
  );
  const evidence: EvidenceInput[] = [];
  const list = [{ when: '', ...input.outcome } as NonNullable<DraftInput['variations']>[number], ...(input.variations ?? [])];
  const used = new Set<number>();
  for (const [position, s] of list.entries()) {
    const key = position ? `V${position}` : 'outcome';
    const product = s.only_for_product ? graph.find(s.only_for_product, 'product').id : null;
    const values = [s.when, s.then, s.proof ?? '', s.manual ?? false, s.recheck ?? '', product, s.expected_by ?? null];
    const same = earlier.find((e) => !used.has(e.id)
      && JSON.stringify([e.condition, e.result, e.proof, e.manual, e.recheck, e.product_id, day(e.expected_by)]) === JSON.stringify(values));
    const id = same?.id ?? (await row<{ id: number }>(
      tx,
      `insert into statement (condition, result, proof, manual, recheck, product_id, expected_by, event_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [...values, event],
    ))!.id;
    used.add(id);
    await tx.query('insert into version_statement values ($1, $2, $3, $4)', [version, id, key, position]);
    for (const source of s.sources ?? []) {
      if (!input.seen_on) throw new LoomError('Say in "seen_on" which version of the software the sources belong to.');
      evidence.push({ statement: key, kind: 'source', result: 'matches', seen_on: input.seen_on, ...source, reference: wholeLink(proposal, source.reference) });
    }
  }
  for (const [looked_for, finding] of Object.entries(input.checked ?? {})) {
    await tx.query('insert into version_check values ($1, $2, $3)', [version, looked_for, finding]);
  }
  if (!input.checked) { // A small correction does not have to repeat what was looked for.
    await tx.query(
      `insert into version_check select $1, looked_for, finding from version_check
       where version_id = (select max(id) from version where scenario_id = $2 and proposal_id = $3 and id < $1)`,
      [version, scenario.id, proposal.id],
    );
  }
  const placeOf = new Map((await rows<{ key: string; statement_id: number }>(tx, 'select key, statement_id from version_statement where version_id = $1 order by position', [version])).map((s) => [s.key, s.statement_id]));
  if (input.flow) {
    await saveFlow(tx, graph, version, scenario.id, placeOf, { ...input.flow, steps: input.flow.steps.map((s) => ({ ...s, source: s.source && wholeLink(proposal, s.source) })) });
  } else {
    const [before] = await contents(tx, 'select * from version where scenario_id = $1 and (proposal_id = $2 or id = $3) and id < $4 order by proposal_id = $2 desc, id desc limit 1', [scenario.id, proposal.id, base?.id ?? null, version]);
    if (before) {
      const keys = new Map([...placeOf].map(([key, id]) => [id, key]));
      const idOf = new Map(before.statements.map((s) => [s.key, s.id]));
      await saveFlow(tx, graph, version, scenario.id, placeOf, flowAsSent(before, (key) => keys.get(idOf.get(key)!)));
    }
  }
  await tx.query('insert into version_search select * from version_text where version_id = $1', [version]);
  const [content] = await contents(tx, 'select * from version_now where id = $1', [version]);
  await addEvidence(tx, event, graph, content, evidence);
  for (const [position, s] of list.entries()) {
    if (s.looks_wrong) await markAsWrong(tx, event, content, position ? `V${position}` : 'outcome', s.looks_wrong);
  }

  for (const body of input.questions ?? []) {
    await tx.query("insert into message (about, proposal_id, kind, body, event_id) values ($1, $2, 'question', $3, $4)", [scenario.id, proposal.id, body, event]);
  }
  for (const question of input.settles_questions ?? []) {
    const open = (await openQuestions(tx, [scenario.id])).find((q) => q.id === question && [null, proposal.id].includes(q.proposal_id));
    if (!open) throw new LoomError(`${scenario.id} has no open question ${question}.`);
    await tx.query("insert into question_closing (question_id, how, event_id) values ($1, 'answered_in_scenario', $2)", [question, event]);
  }
  await revise(tx, proposal.id);
  // Wording alone does not show an overlap, but the closest scenarios are nearly always among the first three.
  const known = [scenario.id, ...content.refers_to];
  const closest = base ? [] : (await findScenarios(tx, { words: `${input.title} ${input.situation} ${input.outcome.then}` })).found
    .filter((s) => !known.includes(s.id) && s.state !== 'retired').slice(0, 3);
  return {
    scenario: scenario.id, ...(await summary(tx, proposal.id, scenario.id)),
    ...(closest.length && { check_that_these_describe_something_else: closest.map((s) => ({ id: s.id, name: s.title })) }),
  };
}

export type ReviseInput = {
  proposal: string; scenario: string; seen_on?: string; title?: string; situation?: string;
  change?: (Partial<StatementInput> & { statement: string; when?: string; only_for_product?: string })[];
  add?: DraftInput['variations']; remove?: string[]; questions?: string[]; settles_questions?: number[]; checked?: Checked; flow?: FlowInput;
};

/** Changes single statements. The rest is taken over, so nothing gets lost by repeating it. */
export async function reviseStatements(tx: Tx, event: number, actor: Actor, input: ReviseInput) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const { id } = graph.find(input.scenario, 'scenario');
  const [here] = await contents(tx, "select * from version_now where scenario_id = $1 and proposal_id = $2 and state = 'proposed' order by id desc limit 1", [id, proposal.id]);
  const now = here ?? (await baseOf(tx, id, proposal.scenario_kind === 'change' ? 'change' : 'existing'));
  if (!now) throw new LoomError(`${id} is not in ${proposal.id}, and nothing of it is agreed yet. Name the proposal that adds it.`);

  const keyOf = (name: string) => {
    const found = now.statements.find((s) => s.key.toLowerCase() === name.toLowerCase());
    if (!found) throw new LoomError(`${id} has no statement "${name}". It has: ${now.statements.map((s) => s.key).join(', ')}.`);
    return found.key;
  };
  const removed = (input.remove ?? []).map(keyOf);
  if (removed.includes('outcome')) throw new LoomError('A scenario needs its outcome. Change it instead.');
  const changes = new Map((input.change ?? []).map((c) => [keyOf(c.statement), c]));
  const both = removed.find((k) => changes.has(k));
  if (both) throw new LoomError(`${both} is both changed and removed.`);
  if (changes.get('outcome')?.when) throw new LoomError('The outcome has no "when". It is what happens normally.');
  if (removed.length && proposal.scenario_kind === 'existing' && !input.checked) {
    throw new LoomError('Removing a statement gives the later ones new numbers. Send "checked" again with the new ones.');
  }

  const sources = Map.groupBy(await rows<{ statement_id: number; reference: string; module_id: string | null; observed: string; seen_on: string; event_id: number }>(
    tx, `select distinct on (statement_id, reference, module_id) * from evidence
         where kind = 'source' and result = 'matches' and statement_id = any($1) order by statement_id, reference, module_id, id desc`,
    [now.statements.map((s) => s.id)],
  ), (e) => e.statement_id);
  const kept: EvidenceInput[] = [];
  const seen = Map.groupBy((await judge(tx, [now])).get(now.id)!.outdated ? [] : (await rows(
    tx, "select * from evidence where kind in ('test', 'run') and statement_id = any($1) order by id", [now.statements.map((s) => s.id)],
  )).map((e) => ({
    id: e.statement_id as number, kind: e.kind, result: e.result, reference: e.reference, module: e.module_id ?? undefined, observed: e.observed || undefined, seen_on: e.seen_on, seen_in: e.for_item ?? undefined, found_by: e.event_id,
  })), (e) => e.id);
  const statements = now.statements.filter((s) => !removed.includes(s.key)).map((s, position) => {
    const { statement: _, looks_wrong, ...c } = changes.get(s.key) ?? { statement: s.key };
    const as = position ? `V${position}` : 'outcome';
    const same = (c.then ?? s.result) === s.result && (c.when ?? s.condition) === s.condition;
    // With other words it is another statement. What was read in the source is taken over unless the author names it anew. What was seen running is not: it has to be seen again.
    if (changes.has(s.key) && !c.sources) {
      for (const e of sources.get(s.id) ?? []) {
        kept.push({ statement: as, kind: 'source', result: 'matches', reference: e.reference, module: e.module_id ?? undefined, observed: e.observed || undefined, seen_on: e.seen_on, found_by: same ? e.event_id : undefined });
      }
    }
    // Saying which product it is about does not make it less proven.
    if (same && changes.has(s.key) && !s.manual) kept.push(...(seen.get(s.id) ?? []).map(({ id: _, ...e }) => ({ ...e, statement: as })));
    return {
      when: s.condition, then: s.result, proof: s.proof, manual: s.manual, recheck: s.recheck, expected_by: (day(s.expected_by) as string | null) ?? undefined,
      only_for_product: s.product_id ?? undefined, ...c,
      // A mark on existing behavior stays unless it is taken back. A change of behavior is there to end it.
      marks: looks_wrong !== undefined ? [looks_wrong].filter(Boolean) : same || proposal.scenario_kind === 'existing' ? s.wrong.map((w) => w.why) : [],
    };
  });
  const [{ marks: _marks, when: _when, ...outcome }, ...variations] = statements;
  const places = new Map((await rows(tx, "select item_id, position from version_link where version_id = $1 and kind = 'process'", [now.id])).map((l) => [l.item_id, l.position]));
  const answer = await draftScenario(tx, event, actor, {
    proposal: proposal.id, scenario: id, title: input.title ?? now.title, situation: input.situation ?? now.situation, outcome,
    variations: [...variations.map(({ marks: _, ...v }) => v), ...(input.add ?? [])],
    processes: now.processes.map((process) => ({ process, position: places.get(process) })), modules: now.modules, teams: now.teams, refers_to: now.refers_to,
    questions: input.questions, settles_questions: input.settles_questions, seen_on: input.seen_on, checked: input.checked,
    flow: input.flow ?? flowAsSent(now, (key) => { const at = now.statements.filter((s) => !removed.includes(s.key)).findIndex((s) => s.key === key); return at > 0 ? `V${at}` : undefined; }),
  });
  const [after] = await contents(tx, 'select * from version_now where scenario_id = $1 and proposal_id = $2 order by id desc limit 1', [id, proposal.id]);
  await addEvidence(tx, event, graph, after, kept);
  for (const s of now.statements) {
    const c = changes.get(s.key);
    if (c?.looks_wrong !== undefined && (c.then ?? s.result) === s.result && (c.when ?? s.condition) === s.condition) await takeBackMarks(tx, event, actor, now, s, c.looks_wrong);
  }
  for (const [position, s] of statements.entries()) for (const why of s.marks) await markAsWrong(tx, event, after, position ? `V${position}` : 'outcome', why);
  // The number of sources shows the author that they were kept, so nobody sends them again.
  const read = new Map((await rows<{ statement_id: number; sources: number }>(
    tx, "select statement_id, count(*) as sources from evidence where kind = 'source' and statement_id = any($1) group by 1", [after.statements.map((s) => s.id)],
  )).map((r) => [r.statement_id, r.sources]));
  // What stands in the way is looked at again, because the sources that stay were added only now.
  return { ...answer, ...(await summary(tx, proposal.id, id)), statements: after.statements.map((s) => ({ statement: s.key, ...(s.condition && { when: s.condition }), sources: read.get(s.id) ?? 0 })) };
}

/** Says in what order things happen. The statements stay as they are. */
export async function describeSteps(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenario: string } & FlowInput) {
  const { proposal, scenario, ...flow } = input;
  const { statements: _, ...answer } = await reviseStatements(tx, event, actor, { proposal, scenario, flow });
  const [now] = await contents(tx, 'select * from version_now where scenario_id = $1 and proposal_id = $2 order by id desc limit 1', [answer.scenario, answer.proposal]);
  const others = await partiesNear(tx, now.processes, answer.scenario);
  // Some belong to no single step. The author sees which, in case one was forgotten.
  const without = now.statements.filter((s) => s.key !== 'outcome' && !s.branch).map((s) => s.key);
  return { ...answer, ...(without.length && { without_a_place: without }), ...(others.length && { names_used_in_the_same_process: others }) };
}

/** What the author has to know after each edit. */
export async function summary(tx: Tx, id: string, scenario?: string) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, id);
  const seen = await examine(tx, graph, proposal);
  // Open questions are only counted: repeating them after every edit would bury the rest.
  const questions = seen.problems.filter((p) => p.question);
  const others = seen.problems.filter((p) => !p.question);
  const toAssess = seen.impact.filter((i) => i.answer === 'not_assessed' || i.outdated);
  const mine = scenario ? others.filter((p) => p.about === scenario || p.other === scenario || p.about === id) : others;
  return {
    proposal: id, state: proposal.state, revision: proposal.revision, open_questions: questions.length, problems: mine,
    ...(mine.length < others.length && { problems_of_other_scenarios: others.length - mine.length }),
    ...(proposal.scenario_kind === 'change' && {
      to_assess: toAssess.slice(0, PAGE).map((i) => ({ ...i.scenario, because: i.because })),
      ...(toAssess.length > PAGE && { more_to_assess: toAssess.length - PAGE }),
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

export async function dropFromProposal(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenario?: string; contract?: string }) {
  if (input.contract) return dropContractChange(tx, event, actor, { proposal: input.proposal, contract: input.contract });
  if (!input.scenario) throw new LoomError('Name the scenario or the contract to take out.');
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

export async function submitProposal(tx: Tx, event: number, actor: Actor, ref: string) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, ref);
  if (proposal.state === 'open') throw new LoomError(`${proposal.id} is already open.`);
  const seen = await examine(tx, graph, proposal);
  if (!seen.parts.length && !seen.changes.length && proposal.scenario_kind !== 'rollout') throw new LoomError(`${proposal.id} contains no scenario and no contract change.`);
  if (proposal.scenario_kind === 'existing') {
    const unchecked = await rows<{ scenario_id: string }>(
      tx,
      `select v.scenario_id from version_now v join proposal_item i on i.proposal_id = v.proposal_id and i.scenario_id = v.scenario_id and i.dropped_event is null
       where v.proposal_id = $1 and v.state = 'proposed' and not exists (select from version_check c where c.version_id = v.id) order by v.id`,
      [proposal.id],
    );
    if (unchecked.length) {
      throw new LoomError(`Say in "checked" what you found for each kind of case in ${unchecked.map((u) => u.scenario_id).join(', ')}. Revise them with draft_scenario: missing variations are the most common mistake.`);
    }
  }
  await tx.query("update proposal set state = 'open' where id = $1", [proposal.id]);
  await notify(tx, event, seen.approvals.map((a) => a.person.id), proposal.id, 'It waits for your approval.');
  await notify(tx, event, seen.notified.map((a) => a.person.id), proposal.id, 'It was proposed, and concerns you. Your approval is not needed.');
  return { ...(await summary(tx, proposal.id)), approvals_needed: seen.approvals };
}

export async function withdrawProposal(tx: Tx, event: number, actor: Actor, input: { proposal: string; reason: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const seen = proposal.state === 'open' ? await examine(tx, graph, proposal) : undefined;
  await tx.query("update proposal set state = 'withdrawn', state_reason = $2 where id = $1", [proposal.id, input.reason]);
  await notify(tx, event, seen ? [...seen.approvals, ...seen.notified].map((a) => a.person.id) : [], proposal.id, `It was withdrawn: ${input.reason}`);
  return { proposal: proposal.id, state: 'withdrawn' };
}

export type Assessment = {
  scenario: string; answer: 'affected' | 'not_affected' | 'cannot_tell'; effect?: 'statement_no_longer_true' | 'new_case'; reason: string;
};

export async function assessImpact(tx: Tx, event: number, input: { proposal: string; assessments: Assessment[] }) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.scenario_kind !== 'change') throw new LoomError('Only a change of scenarios has an impact to assess.');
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
  return { proposal: proposal.id, revision: proposal.revision, ...shortImpact((await examine(tx, graph, proposal)).impact) };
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

/** The people approving decide that a point about completeness is no real problem. Loom does not raise it again. */
export async function setAside(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenario: string; point: string; reason: string }) {
  refusedForAgents(actor, 'set a point aside');
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  const seen = await requireApprover(tx, graph, actor, proposal);
  const { id } = graph.find(input.scenario, 'scenario');
  if (!seen.problems.some((p) => p.about === id && p.point === input.point)) throw new LoomError(`${proposal.id} has no such point about ${id}.`);
  await tx.query('insert into point_dismissal values ($1, $2, $3, $4, $5)', [id, input.point, actor.actsFor, input.reason, event]);
  return { proposal: proposal.id, set_aside: input.point };
}

/** Takes some scenarios out into a proposal of their own, so they can be agreed sooner. */
export async function splitProposal(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenarios: string[]; title: string }) {
  const edit = await Editor.open(tx, event);
  const { graph } = edit;
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  if (proposal.batch) throw new LoomError(`The scenarios of ${proposal.id} are a batch, so they stay together.`);
  const parts = await partsOf(tx, proposal);
  const wanted = unique(input.scenarios.map((s) => graph.find(s, 'scenario').id));
  const moving = parts.filter((p) => wanted.includes(p.scenario_id));
  if (moving.length !== wanted.length) throw new LoomError(`${proposal.id} does not contain ${wanted.filter((w) => !parts.some((p) => p.scenario_id === w)).join(', ')}.`);
  if (moving.length === parts.length) throw new LoomError('Leave at least one scenario in the proposal.');
  const { id } = await edit.add('proposal', input.title);
  await tx.query(
    `insert into proposal (id, scenario_kind, why, alternatives, revisit, revisit_on, running_rollout, ends_when, ends_on, overlap, state, source_base, event_id)
     select $2, scenario_kind, why, alternatives, revisit, revisit_on, running_rollout, ends_when, ends_on, overlap, state, source_base, $3 from proposal where id = $1`, [proposal.id, id, event],
  );
  await tx.query('insert into proposal_need select $2, need_id, $3 from proposal_need where proposal_id = $1', [proposal.id, id, event]);
  await tx.query(
    `insert into rollout_step select $2, 1, position, audience_id, pilot, $3 from rollout_step
     where proposal_id = $1 and revision = (select max(revision) from rollout_step where proposal_id = $1)`, [proposal.id, id, event],
  );
  for (const { scenario_id, action, reason, draft } of moving) {
    await tx.query('update proposal_item set dropped_event = $3 where proposal_id = $1 and scenario_id = $2 and dropped_event is null', [proposal.id, scenario_id, event]);
    await tx.query('insert into proposal_item (proposal_id, scenario_id, action, reason, event_id) values ($1, $2, $3, $4, $5)', [id, scenario_id, action, reason, event]);
    if (!draft) continue;
    const copy = (await row<{ id: number }>(
      tx, `insert into version (scenario_id, proposal_id, based_on, title, situation, event_id)
           select scenario_id, $2, based_on, title, situation, $3 from version where id = $1 returning id`, [draft.id, id, event],
    ))!.id;
    await tx.query('insert into version_link select $2, kind, item_id, position from version_link where version_id = $1', [draft.id, copy]);
    await tx.query('insert into version_statement select $2, statement_id, key, position from version_statement where version_id = $1', [draft.id, copy]);
    await tx.query('insert into version_check select $2, looked_for, finding from version_check where version_id = $1', [draft.id, copy]);
    await copyFlow(tx, draft.id, copy);
    await tx.query('insert into version_search select * from version_text where version_id = $1', [copy]);
  }
  await revise(tx, proposal.id);
  if (proposal.state === 'open') {
    const seen = await examine(tx, graph, await loadProposal(tx, graph, id));
    await notify(tx, event, seen.approvals.map((a) => a.person.id), id, `It was split off from ${proposal.id}, and waits for your approval.`);
  }
  return { split_off: await summary(tx, id), left: await summary(tx, proposal.id) };
}

/** The last approval, or a person removing the last problem, turns an open proposal into a decision. */
export async function agreeWhereReady(tx: Tx, event: number) {
  const open = await rows<{ id: string }>(
    tx,
    `select id from proposal p where state = 'open'
       and exists (select from approval a where a.proposal_id = p.id and a.revision = p.revision and a.answer = 'approve') order by event_id`,
  );
  let edit = await Editor.open(tx, event);
  for (const { id } of open) {
    const proposal = await loadProposal(tx, edit.graph, id);
    // Most still miss an approval, which is quick to see. Only the others are examined.
    const approved = (await answersTo(tx, proposal)).filter((a) => a.answer === 'approve' && a.revision === proposal.revision).map((a) => a.person_id);
    const { needed } = await approversOf(tx, edit.graph, proposal, await partsOf(tx, proposal), await changesIn(tx, id));
    if (![...needed.keys()].every((p) => approved.includes(p))) continue;
    const seen = await examine(tx, edit.graph, proposal);
    if (!seen.can_be_agreed) continue;
    await agree(edit, proposal, seen.parts);
    await notify(tx, event, [...seen.approvals.map((a) => a.person.id), ...seen.notified.map((n) => n.person.id), proposal.acts_for].filter((p) => edit.graph.item(p).kind === 'person'), id, 'It is agreed.');
    await tellStakeholders(tx, event, edit.graph, id, proposal.scenario_kind === 'existing' ? `${id} answers it, and it works this way already.` : `It was agreed in ${id}, and waits to be delivered.`);
    edit = await Editor.open(tx, event);
  }
}

async function agree(edit: Editor, proposal: Proposal, parts: Part[]) {
  const { tx, event } = edit;
  const decision = await edit.add('decision', edit.graph.item(proposal.id).name);
  const revisit = [day(proposal.revisit_on), proposal.revisit].filter(Boolean).join(', ');
  await tx.query('insert into decision values ($1, $2, $3, $4, $5, $6, $7, $8)', [
    decision.id, proposal.id, proposal.revision, edit.graph.item(proposal.id).name, proposal.why, proposal.alternatives, revisit, event,
  ]);
  await putContractsIntoEffect(tx, event, proposal.id);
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
    const running = await audiencesOf(tx, old.map((v) => v.id));
    for (const v of old) await setState(v.id, proposal.running_rollout === 'continues' && running.get(v.id)!.on.length ? 'overtaken' : 'superseded');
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
