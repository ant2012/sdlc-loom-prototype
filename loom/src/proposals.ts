// Proposals: what they change, who has to approve them, and what stands in the way.
import { authorOf, deleteDraft, each, LoomError, refusedForAgents, row, rows, rowsOf, together, type Actor, type Tx } from './db.ts';
import { Graph, newId, PAGE, unique, type Accountable, type Brief, type Page } from './graph.ts';
import { addContractApprovers, changesIn, dropContractChange, showChanges, type ContractChange } from './contracts.ts';
import { applyAgreement, deliveryOf } from './delivery.ts';
import { openFindings, syncFindings } from './findings.ts';
import { answersOf, linkNeeds, tellStakeholders } from './needs.ts';
import { notify } from './people.ts';
import {
  addSources, baseOf, basesOf, contents, currentContents, findScenarios, inEffect, judge, markAsWrong, messagesAbout, scenariosLinkedTo, showWithEvidence, takeBackMarks, ticketsOf, who, withInside, withTalk,
  counting, nameOf, type Behavior, type ComesFrom, type Content, type Proof, type SourceInput,
} from './scenarios.ts';
import { sameOrder } from './flow.ts';
import { raiseQuestion, waitingForOpinion } from './talk.ts';

export type ProposalKind = 'existing' | 'change' | 'withdraw';
export type Proposal = {
  id: string; title: string; author_id: string; kind: ProposalKind; usual_behavior: Behavior; source_base: string; why: string; alternatives: string; drawbacks: string;
  state: 'draft' | 'open' | 'agreed' | 'withdrawn'; state_reason: string; revision: number; agreed_at: Date | null; agent: string | null; acts_for: string;
};
export type ChangeKind = 'add' | 'change' | 'retire' | 'join' | 'leave' | 'move' | 'contract' | 'withdraw';
/** One line of a proposal. */
export type Change = {
  id: number; proposal_id: string; kind: ChangeKind; scenario_id: string | null; version_id: number | null; contract_version_id: number | null; withdraws: string | null;
  process: string | null; product: string | null; batch: number | null; position: number | null; behavior: Behavior | null; reason: string; revised_in: number; rebased: boolean; modules: string[];
};
/** Everything a proposal does with one scenario: what is proposed, and what counts until then. */
export type Part = { scenario_id: string; action: Exclude<ChangeKind, 'contract' | 'withdraw'>; reason: string; batch: number | null; changes: Change[]; draft?: Content; base?: Content };

/** The kind follows from the changes. Until there are any, it is what the author said. */
const proposals = `select p.id, p.title, p.author_id, p.usual_behavior, p.source_base, coalesce(p.rationale, '') as why, coalesce(p.rejected_alternatives, '') as alternatives, coalesce(p.accepted_drawbacks, '') as drawbacks, p.state,
    coalesce(p.withdrawn_reason, '') as state_reason, p.revision, p.agreed_at, e.agent, e.acts_for,
    case when k.withdraws then 'withdraw' when coalesce(k.existing, p.usual_behavior = 'existing') then 'existing' else 'change' end as kind
  from proposal p join event_by e on e.id = p.event_id left join lateral (
    select bool_or(c.kind = 'withdraw') as withdraws, bool_and(coalesce(c.behavior = 'existing', false)) as existing
    from proposal_change c where c.proposal_id = p.id) k on true`;

export async function loadProposal(tx: Tx, graph: Graph, ref: string): Promise<Proposal> {
  const { id } = graph.find(ref, 'proposal');
  return (await rowsOf<Proposal>(tx, 'id', [id], `${proposals} where p.id = any($1)`))[0]!;
}

export const changesOf = (tx: Tx, proposal: string) => rowsOf<Change>(
  tx, 'proposal_id', [proposal],
  `select c.id, c.proposal_id, c.kind, coalesce(v.scenario_id, c.scenario_id) as scenario_id, c.scenario_version_id as version_id, c.contract_version_id, c.withdraws_proposal_id as withdraws,
     c.business_process_id as process, c.product_id as product, c.batch_number as batch, c.position, c.behavior, c.reason, c.revised_in, c.rebased,
     array(select m.module_id from proposal_change_module m where m.proposal_change_id = c.id order by length(m.module_id), m.module_id) as modules
   from proposal_change c left join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = any($1) order by c.id`,
);

const main: ChangeKind[] = ['add', 'change', 'retire', 'move'];

export async function partsOf(tx: Tx, proposal: Proposal): Promise<Part[]> {
  const byScenario = Map.groupBy((await changesOf(tx, proposal.id)).filter((c) => c.scenario_id), (c) => c.scenario_id!);
  const drafts = await withInside(tx, await rowsOf(tx, 'proposal_id', [proposal.id], 'select * from version_now where proposal_id = any($1) order by id'));
  const closed = proposal.state === 'agreed' || proposal.state === 'withdrawn';
  const ids = [...byScenario.keys()];
  const kindOf = (id: string) => drafts.find((d) => d.scenario_id === id)?.behavior ?? 'changed';
  const bases = [
    ...await basesOf(tx, ids.filter((id) => kindOf(id) === 'changed'), 'changed'), ...await basesOf(tx, ids.filter((id) => kindOf(id) !== 'changed'), 'existing'),
  ];
  const replaced = closed ? await contents(tx, 'select * from version_now where id = any($1)', [drafts.map((d) => d.based_on).filter(Boolean)]) : [];
  const gone = closed ? (await currentContents(tx, ids)).filter((c) => c.state === 'retired') : [];
  return [...byScenario].map(([scenario_id, changes]) => {
    const draft = drafts.find((d) => d.scenario_id === scenario_id);
    const first = changes.find((c) => main.includes(c.kind)) ?? changes[0]!;
    return {
      scenario_id, action: first.kind as Part['action'], reason: first.reason, batch: first.batch, changes, draft,
      // Once decided, the proposal is compared with what it replaced, not with itself.
      base: closed && draft ? replaced.find((r) => r.id === draft.based_on) : [...bases, ...gone].find((b) => b.scenario_id === scenario_id),
    };
  });
}

// ---- Who approves ----

/** Why someone has to approve. `person` is accountable, and can have delegated it. */
export type Reason = { text: string; person: string; responsibility: number | null; kind: 'owns' | 'delivers' | 'asked' };

export class Approvers {
  graph: Graph;
  /** By who gives the approval. */
  needed = new Map<string, Reason[]>();
  notified = new Map<string, string[]>();
  gaps: string[] = [];

  constructor(graph: Graph) {
    this.graph = graph;
  }

  need(person: string, reason: Reason) {
    const known = this.needed.get(person) ?? [];
    if (!known.some((r) => r.text === reason.text && r.person === reason.person)) this.needed.set(person, [...known, reason]);
  }

  tell(people: string[], because: string) {
    for (const p of people) this.notified.set(p, unique([...(this.notified.get(p) ?? []), because]));
  }

  private add({ person, approves, responsibility }: Accountable, needed: boolean, text: string, about: string) {
    const by = person === approves ? '' : `, delegated by ${this.graph.item(person).name}`;
    if (needed) this.need(approves, { text: text + by, person, responsibility: responsibility.id, kind: responsibility.kind });
    else this.tell([approves], text + by);
    if (person !== approves) this.tell([person], `is accountable for ${about}`);
  }

  owners(id: string, needed: boolean) {
    const { name, kind } = this.graph.item(id);
    const owners = this.graph.accountable(id);
    for (const a of owners) this.add(a, needed, `approves the ${kind} ${name}`, `the ${kind} ${name}`);
    if (needed && !owners.length) this.gaps.push(`Nobody can approve changes to the ${kind} ${id} "${name}".`);
  }

  /** The leads behind a module, or of the business ops teams that carry out a process. */
  leads(id: string, needed: boolean) {
    const { kind } = this.graph.item(id);
    const name = this.graph.fullName(id);
    const leads = this.graph.leadsFor(id);
    for (const a of leads) {
      const team = this.graph.item(a.responsibility.team).name;
      this.add(a, needed, `leads ${team}, which ${kind === 'module' ? 'delivers' : 'carries out'} ${name}`, team);
    }
    if (!needed) return;
    const teams = this.graph.teamsBehind(id);
    if (!teams.length && kind === 'module') this.gaps.push(`No team is responsible for the module ${id} "${name}".`);
    for (const team of teams) if (!leads.some((a) => a.responsibility.team === team)) this.gaps.push(`The team ${team} "${this.graph.item(team).name}" has no lead who could approve.`);
  }

  stakeholders(process: string) {
    for (const team of this.graph.stakeholders(process)) this.tell(this.graph.peopleOf(team), `has a stake in ${this.graph.item(process).name}`);
  }
}

const byPeople = (c?: Content) => !!c?.statements.some((s) => s.proofs.some((p) => p.by_people));

/** Everyone who approves what a scenario says. */
function addContentApprovers(to: Approvers, draft?: Content, base?: Content) {
  const both = (key: 'processes' | 'modules' | 'products') => unique([...(draft?.[key] ?? []), ...(base?.[key] ?? [])]);
  const only = draft && base ? compare(draft, base).onlyProducts : undefined;
  for (const process of both('processes')) {
    to.owners(process, true);
    // Existing behavior can be wrong in what people do as well as in the software.
    to.leads(process, draft?.behavior === 'existing' || byPeople(draft) || byPeople(base));
    to.stakeholders(process);
  }
  for (const product of both('products')) to.owners(product, !only || only.includes(product));
  for (const module of both('modules')) to.leads(module, true);
}

function addApprovers(to: Approvers, { action, draft, base, changes }: Part) {
  if (draft || action === 'retire') addContentApprovers(to, draft, base);
  if (draft) return;
  const { graph } = to;
  for (const c of changes) {
    if (c.kind === 'move') for (const module of unique([...c.modules, ...(base?.modules ?? [])])) to.leads(module, true);
    if (c.kind !== 'join' && c.kind !== 'leave') continue;
    to.owners(c.process!, true);
    to.stakeholders(c.process!);
    const products = c.product ? [c.product] : c.kind === 'join' ? graph.from(c.process!, 'serves') : (base?.applies ?? []).filter((a) => a.process === c.process).map((a) => a.product);
    for (const p of products) to.owners(p, true);
    if (c.behavior === 'existing') continue;
    for (const module of base?.modules ?? []) to.leads(module, true);
    if (byPeople(base)) to.leads(c.process!, true);
  }
  if (action === 'retire' || !base) return;
  // Those who share the scenario already keep what they have.
  for (const id of [...base.processes, ...base.products]) to.owners(id, false);
}

const proofText = (p: Pick<Proof, 'what' | 'how' | 'comes_from' | 'why_not_production' | 'by_people'>) => JSON.stringify([p.what, p.how, p.comes_from, p.why_not_production, p.by_people]);
const statementText = (s: Content['statements'][number]) =>
  JSON.stringify([s.condition, s.result, s.only_for, s.ends_here, s.proofs.map(proofText)]);
/** A date as people write it. */
export const day = (d: Date | string | null | undefined) => (d instanceof Date ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : d ?? null);
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Loom suggests, and people decide. Nothing of it is stored, and it holds nothing up. */
const suggestionsFor = (parts: Part[]) => parts.flatMap(({ scenario_id: about, draft }) => (draft && draft.statements.length > 16
  ? [{ about, text: `It has ${draft.statements.length - 1} variations. If these are several situations, it could be split.` }] : []));

/** What differs between two versions, as far as it decides who approves. */
function compare(draft: Content, base: Content) {
  const old = base.statements.map(statementText);
  const now = draft.statements.map(statementText);
  const changed = [...draft.statements.filter((s) => !old.includes(statementText(s))), ...base.statements.filter((s) => !now.includes(statementText(s)))];
  const restSame = draft.title === base.title && draft.situation === base.situation && sameSet(draft.refers_to, base.refers_to) && sameOrder(draft, base);
  const places = (c: Content) => c.applies.map((a) => `${a.process} ${a.product}`);
  const modulesSame = sameSet(draft.modules, base.modules);
  const placesSame = sameSet(places(draft), places(base));
  return {
    contentSame: restSame && !changed.length, modulesSame, placesSame,
    onlyProducts: restSame && placesSame && modulesSame && changed.length && changed.every((s) => s.only_for.length) ? unique(changed.flatMap((s) => s.only_for)) : undefined,
  };
}

// ---- What it builds on ----

export type BuiltOn = {
  /** The scenario in the proposal, and the one it builds on. */
  for: string; on: Brief; how: 'changes' | 'relies_on';
  statements: { key: string; when?: string; then: string; known: 'proven' | 'not_yet' | 'differs'; comes_from?: ComesFrom; why_not_production?: string }[];
};

/** What is in effect today and a change starts from: the statements it words differently or drops, and the scenarios it relies on. A change on top of one that is not in effect yet has nothing to look at. */
export async function buildsOn(tx: Tx, graph: Graph, parts: Part[]): Promise<BuiltOn[]> {
  const changing = parts.filter((p) => p.draft?.behavior === 'changed');
  const inside = parts.map((p) => p.scenario_id);
  const relied = (await currentContents(tx, unique(changing.flatMap((p) => p.draft!.refers_to)).filter((id) => !inside.includes(id)))).filter((c) => inEffect.includes(c.state));
  const judged = await judge(tx, [...changing.flatMap((p) => (p.base ? [p.base] : [])), ...relied]);
  const show = (c: Content, which: Content['statements']) => {
    const { missing, differs, tested } = judged.get(c.id)!;
    return which.map((s) => {
      const known = differs.includes(s) ? 'differs' as const : missing.includes(s) ? 'not_yet' as const : 'proven' as const;
      const test = tested.find((t) => t.statement === s);
      return { key: s.key, ...(s.condition && { when: s.condition }), then: s.result, known, ...(known === 'proven' && { comes_from: test ? 'testing_environment' as const : 'production' as const }), ...(test && { why_not_production: test.why }) };
    });
  };
  const says = (s: Content['statements'][number]) => JSON.stringify([s.condition, s.result, [...s.only_for].sort(), s.ends_here]);
  return changing.flatMap(({ scenario_id, draft, base }) => {
    const gone = base && inEffect.includes(base.state) ? base.statements.filter((s) => !(draft!.situation === base.situation && draft!.statements.some((d) => says(d) === says(s)))) : [];
    return [
      ...(gone.length ? [{ for: scenario_id, on: graph.brief(scenario_id), how: 'changes' as const, statements: show(base!, gone) }] : []),
      ...relied.filter((c) => draft!.refers_to.includes(c.scenario_id)).map((c) => ({ for: scenario_id, on: graph.brief(c.scenario_id), how: 'relies_on' as const, statements: show(c, c.statements) })),
    ];
  });
}

/** What the people who approve have to know about the evidence: where the proposal starts from, and what will not be proven in production, and why. */
async function whereSeen(tx: Tx, graph: Graph, parts: Part[]) {
  // Several scenarios of the proposal can rely on the same one. It is shown once, with all of them.
  const builds_on = [...Map.groupBy(await buildsOn(tx, graph, parts), (b) => `${b.how} ${b.on.id}`).values()].map((same) => ({ ...same[0]!, for: same.map((b) => b.for) }));
  const outside = parts.flatMap(({ scenario_id, draft, base }) => (draft?.statements ?? []).filter((s) => !base?.statements.some((b) => b.id === s.id))
    .flatMap((s) => s.proofs.filter((p) => p.comes_from === 'testing_environment').map((p) => ({ scenario: graph.brief(scenario_id), statement: s.key, ...(s.condition && { when: s.condition }), then: s.result, what: p.what, why_not_production: p.why_not_production! }))));
  return { ...(builds_on.length && { builds_on }), ...(outside.length && { not_proven_in_production: outside }) };
}

// ---- Impact ----

export type ImpactRow = {
  scenario: Brief; because: string[]; answer: 'affected' | 'not_affected' | 'cannot_tell' | 'not_assessed';
  reason?: string; by?: string; outdated?: boolean;
  holds_up_the_proposal: boolean; confirmed_by?: Brief[]; waiting_for?: Brief[]; without_evidence?: true;
  /** Its link to what changes is weak, so nobody has to answer for it one by one. */
  loosely?: { process?: string; same: string[]; needing: string[]; beside: string[] };
};

async function impactOf(tx: Tx, graph: Graph, proposal: Proposal, parts: Part[]): Promise<ImpactRow[]> {
  // Joining, leaving, and describing what is there already change nothing that others rely on. A move can only disturb what shares the modules.
  const changing = parts.filter((p) => p.draft?.behavior === 'changed' || p.action === 'retire');
  const moving = parts.filter((p) => p.action === 'move');
  if (!changing.length && !moving.length) return [];
  const inside = parts.map((p) => p.scenario_id);
  const changed = changing.map((p) => p.scenario_id);
  const places = [...changing, ...moving].map((p) => ({
    modules: [...(p.draft?.modules ?? []), ...(p.base?.modules ?? []), ...p.changes.flatMap((c) => c.modules)], processes: [...(p.draft?.processes ?? []), ...(p.base?.processes ?? [])],
  }));
  const modules = unique(places.flatMap((p) => p.modules));
  const given = await rowsOf(
    tx, 'proposal_id', [proposal.id],
    `select distinct on (i.proposal_id, i.scenario_id) i.*, e.agent, e.acts_for from impact i join event_by e on e.id = i.event_id
     where i.proposal_id = any($1) and i.scenario_id is not null order by i.proposal_id, i.scenario_id, i.id desc`,
  );
  const confirmed = await rowsOf(
    tx, 'proposal_id', [proposal.id], 'select c.*, i.proposal_id from impact_confirmation c join impact i on i.id = c.impact_id where i.proposal_id = any($1)',
  );
  // What a module does can reach those that need it or use its contracts, in any process and for any product.
  const needing = unique(modules.flatMap((m) => [...graph.to(m, 'depends_on'), ...graph.from(m, 'exposes').flatMap((c) => graph.to(c, 'uses'))])).filter((m) => !modules.includes(m));
  const after = new Map(changing.map((p) => [p.scenario_id, [p.draft, p.base].flatMap((c) => c?.statements.flatMap((s) => s.next) ?? [])]));
  const before = await rows<{ scenario_id: string }>(
    tx, 'select distinct v.scenario_id from outcome_next n join scenario_version v on v.id = n.scenario_version_id where n.next_scenario_id = any($1)', [changed],
  );
  const candidates = await currentContents(tx, unique([
    ...await scenariosLinkedTo(tx, changed, ['refers_to']), ...await scenariosLinkedTo(tx, [...modules, ...needing], ['module']), ...given.map((g) => g.scenario_id),
    ...[...after.values()].flat(), ...before.map((b) => b.scenario_id),
  ]));
  const result: ImpactRow[] = [];
  for (const other of candidates) {
    if (inside.includes(other.scenario_id) || ![...counting, 'proposed'].includes(other.state)) continue;
    const refers = other.refers_to.filter((id) => changed.includes(id));
    const shared = other.modules.filter((m) => modules.includes(m));
    const needs = other.modules.filter((m) => needing.includes(m));
    const beside = changed.filter((id) => after.get(id)!.includes(other.scenario_id) || other.statements.some((s) => s.next.includes(id)));
    const answer = given.find((g) => g.scenario_id === other.scenario_id);
    const because = [
      ...refers.map((id) => `refers to ${id}`),
      ...(shared.length ? [`shares ${shared.map((m) => graph.fullName(m)).join(', ')}`] : []),
      ...(beside.length ? [`comes right before or after ${beside.join(', ')}`] : []),
      ...(!shared.length && needs.length ? [`uses ${needs.map((m) => graph.fullName(m)).join(', ')}, which needs what changes`] : []),
      ...(answer && !refers.length && !shared.length && !beside.length && !needs.length ? ['named in the assessment'] : []),
    ];
    if (!because.length) continue;
    const near = places.some((p) => p.modules.some((m) => other.modules.includes(m)) && p.processes.some((x) => other.processes.includes(x)));
    const mustClear = refers.length > 0 && other.state !== 'proposed';
    const outdated = !!answer && answer.proposal_revision !== proposal.revision;
    const line: ImpactRow = {
      scenario: graph.brief(other.scenario_id), because, answer: answer?.result ?? 'not_assessed',
      ...(answer && { reason: answer.reason, by: who(graph, answer) }),
      ...(outdated && { outdated }),
      holds_up_the_proposal: mustClear || answer?.result === 'affected',
      ...(!answer && !refers.length && !near && { loosely: { process: other.processes[0], same: shared, needing: shared.length ? [] : needs, beside } }),
    };
    if (answer?.result === 'not_affected') {
      line.without_evidence = true;
      if (mustClear && !outdated) {
        const needed = new Approvers(graph);
        addContentApprovers(needed, undefined, other);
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

export type Problem = { finding?: number; question?: number; holds_up_the_proposal: boolean; about: string; text: string; statements?: string[]; can_be_dismissed?: true; other?: string };

async function problemsOf(
  tx: Tx, graph: Graph, proposal: Proposal, parts: Part[], impact: ImpactRow[], gaps: string[], contracts: ContractChange[],
): Promise<Problem[]> {
  const problems: Problem[] = [];
  const stop = (about: string, text: string, more: Partial<Problem> = {}) => problems.push({ holds_up_the_proposal: true, about, text, ...more });
  const note = (about: string, text: string, more: Partial<Problem> = {}) => problems.push({ holds_up_the_proposal: false, about, text, ...more });

  const withdraws = (await changesOf(tx, proposal.id)).flatMap((c) => (c.withdraws ? [c.withdraws] : []));
  if (!parts.length && !contracts.length && !withdraws.length) stop(proposal.id, 'It contains no scenario and no contract change.');
  for (const other of withdraws) {
    const open = await row(tx, "select from proposal_change c join proposal p on p.id = c.proposal_id where p.id = $1 and p.state = 'agreed' and c.id in (select id from change_to_give_up)", [other]);
    if (!open) stop(proposal.id, `Nothing in ${other} can be given up any more: everyone has got it, a newer version took its place, or it is given up already.`);
  }
  for (const gap of unique(gaps)) stop(proposal.id, gap);

  for (const f of await openFindings(tx, proposal.id)) {
    const about = f.scenario_id ?? proposal.id;
    if (f.scenario_id && !parts.some((p) => p.scenario_id === f.scenario_id)) continue;
    stop(about, f.kind === 'question' ? `Question ${f.question} is open: ${f.description}` : f.description, {
      finding: f.id, can_be_dismissed: true, ...(f.question && { question: f.question }), ...(f.other_scenario_id && { other: f.other_scenario_id }),
    });
  }

  const drafts = parts.flatMap((p) => (p.draft ? [p.draft] : []));
  const judged = await judge(tx, drafts);
  const sourced = new Set((await rowsOf(
    tx, 'statement_id', drafts.flatMap((d) => d.statements.map((s) => s.id)), 'select distinct outcome_id as statement_id from outcome_source where outcome_id = any($1)',
  )).map((r) => r.statement_id));

  for (const { scenario_id: id, action, draft, base, changes } of parts) {
    if (action !== 'add' && !base) stop(id, 'Nothing of it is agreed or in effect any more, so there is nothing to change.');
    for (const c of changes) {
      if (c.kind !== 'join') continue;
      if (!graph.from(c.process!, 'serves').length) stop(id, `The process ${c.process} "${graph.item(c.process!).name}" serves no product yet, so nobody would get the scenario there.`);
      else if (c.product && !graph.from(c.process!, 'serves').includes(c.product)) stop(id, `The process ${c.process} does not serve ${c.product} "${graph.item(c.product).name}".`);
    }
    if (!draft) continue;
    const existing = draft.behavior === 'existing';
    if (!draft.processes.length) stop(id, 'No business process expects it.');
    if (!draft.modules.length) stop(id, 'No module delivers it.');
    if (byPeople(draft) && !draft.teams.length) stop(id, 'People carry out a part of it, but no business ops team carries out its processes.');
    const isKept = (s: Content['statements'][number]) => !!base?.statements.some((b) => b.id === s.id);
    const lack = (which: Content['statements'], one: string, several: string) => {
      if (which.length) stop(id, which.length === 1 ? `A statement ${one}` : `${which.length} statements ${several}`, { statements: which.map((s) => s.key) });
    };
    lack(draft.statements.filter((s) => !s.proofs.length), 'does not say how it will be proven.', 'do not say how they will be proven.');
    if (existing) lack(draft.statements.filter((s) => !sourced.has(s.id) && !isKept(s)), 'has no reference to what it was taken from.', 'have no reference to what they were taken from.');
    for (const s of draft.statements) {
      const elsewhere = s.only_for.filter((p) => !draft.products.includes(p));
      if (elsewhere.length && !isKept(s)) stop(id, `"${s.key}" is only for ${elsewhere.map((p) => graph.item(p).name).join(', ')}, which the scenario does not apply to.`);
    }
    const against = judged.get(draft.id)!.differs;
    if (against.length) note(id, 'What was seen differs from it.', { statements: against.map((s) => s.key) });
    if (base && draft.based_on !== base.id) note(id, `It was drafted before version ${base.number} was agreed. Check that it keeps what that version changed.`);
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

export async function approversOf(tx: Tx, graph: Graph, proposal: Proposal, parts: Part[], contracts: ContractChange[]) {
  const approvers = new Approvers(graph);
  for (const part of parts) addApprovers(approvers, part);
  await addContractApprovers(tx, approvers, contracts);
  for (const { withdraws } of await changesOf(tx, proposal.id)) {
    if (!withdraws) continue;
    const other = await loadProposal(tx, graph, withdraws);
    const same = await approversOf(tx, graph, other, await partsOf(tx, other), await changesIn(tx, graph, other.id));
    // Product owners decide. A pure move or a contract change was approved by team leads only.
    const decide = [...same.needed.values()].flat().some((r) => r.kind === 'owns') ? 'owns' : 'delivers';
    for (const [person, reasons] of same.needed) {
      const mine = reasons.filter((r) => r.kind === decide);
      for (const r of mine) approvers.need(person, r);
      if (!mine.length) approvers.tell([person], reasons[0]!.text);
    }
    for (const [person, because] of same.notified) for (const b of because) approvers.tell([person], b);
    approvers.gaps.push(...same.gaps);
  }
  const asked = await rowsOf(tx, 'proposal_id', [proposal.id], 'select * from approver where proposal_id = any($1) and asked_by_id is not null and request_ended_at is null order by id');
  for (const r of asked) approvers.need(r.person_id, { text: `was asked by ${graph.item(r.asked_by_id).name}`, person: r.person_id, responsibility: null, kind: 'asked' });
  return approvers;
}

type Answer = { proposal_id: string; person_id: string; responsibility: number | null; given_by_id: string; answer: 'approved' | 'objected'; proposal_revision: number; reason: string | null };

/** Approvals, and objections that nobody has taken back. */
const answersTo = (tx: Tx, proposal: string) => rowsOf<Answer>(
  tx, 'proposal_id', [proposal],
  `select r.proposal_id, r.person_id, r.team_responsibility_id as responsibility, a.given_by_id, a.answer, a.proposal_revision, a.reason
   from approval a join approver r on r.id = a.approver_id where r.proposal_id = any($1) and a.withdrawn_at is null order by a.id`,
);

/** What someone said, as far as it counts. It counts for the responsibility, also if somebody else gave it before. */
function stand(approvers: Approvers, answers: Answer[], revision: number, person: string) {
  const isFor = (a: Answer, r: Reason) => a.person_id === r.person && a.responsibility === r.responsibility;
  const reasons = approvers.needed.get(person)!;
  // An objection holds until it is taken back, also when the proposal is revised.
  const objection = answers.find((a) => a.answer === 'objected' && (a.given_by_id === person || reasons.some((r) => isFor(a, r))));
  if (objection) return { answer: 'objected' as const, reason: objection.reason ?? undefined };
  const approved = answers.filter((a) => a.answer === 'approved' && a.proposal_revision === revision);
  const mine = approved.findLast((a) => a.given_by_id === person);
  if (mine || reasons.every((r) => approved.some((a) => isFor(a, r)))) return { answer: 'approved' as const, reason: (mine ?? approved.find((a) => reasons.some((r) => isFor(a, r))))?.reason ?? undefined };
  return { answer: 'missing' as const, reason: undefined };
}

export async function examine(tx: Tx, graph: Graph, proposal: Proposal) {
  const parts = await partsOf(tx, proposal);
  const changes = await changesIn(tx, graph, proposal.id);
  const approvers = await approversOf(tx, graph, proposal, parts, changes);
  const closed = proposal.state === 'agreed' || proposal.state === 'withdrawn';
  const impact = await impactOf(tx, graph, proposal, parts);
  const problems = closed ? [] : await problemsOf(tx, graph, proposal, parts, impact, approvers.gaps, changes);
  const answers = await answersTo(tx, proposal.id);
  const because = (person: string) => approvers.needed.get(person)?.map((r) => r.text);
  // Once agreed, it shows who approved then. Who is responsible today can be someone else.
  const approvals = proposal.agreed_at
    ? unique(answers.filter((a) => a.answer === 'approved' && a.proposal_revision === proposal.revision).map((a) => a.given_by_id)).map((person) => ({
      person: graph.brief(person), because: because(person) ?? ['approved it when it was agreed'], answer: 'approved' as const,
      reason: answers.findLast((a) => a.given_by_id === person && a.answer === 'approved')?.reason ?? undefined,
    }))
    : [...approvers.needed.keys()].map((person) => ({ person: graph.brief(person), because: because(person)!, ...stand(approvers, answers, proposal.revision, person) }));
  const notified = [...approvers.notified].filter(([p]) => !approvers.needed.has(p)).map(([p, because]) => ({ person: graph.brief(p), because }));
  const can_be_agreed = proposal.state === 'open' && approvals.length > 0 && approvals.every((a) => a.answer === 'approved')
    && !problems.some((p) => p.holds_up_the_proposal);
  return { parts, impact, problems, approvals, notified, can_be_agreed, changes, approvers };
}

/** With `only`, the content of just that scenario. With `brief`, no content, because a whole proposal can be too long for an agent. */
export async function readProposal(tx: Tx, ref: string, view: { only?: string; brief?: boolean } = {}) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, ref);
  const seen = await examine(tx, graph, proposal);
  const only = view.only && graph.find(view.only, 'scenario').id;
  if (only && !seen.parts.some((p) => p.scenario_id === only)) throw new LoomError(`${only} is not in ${proposal.id}.`);
  const alternatives = await rows(
    tx,
    `select p.id from proposal p where p.state in ('draft', 'open') and p.id <> $1 and (p.state = 'open' or sees(p.author_id)) and exists (
       select from proposal_change c left join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = p.id and coalesce(v.scenario_id, c.scenario_id) = any($2)) order by p.id`,
    [proposal.id, seen.parts.map((p) => p.scenario_id)],
  );
  const withdraws = (await changesOf(tx, proposal.id)).flatMap((c) => (c.withdraws ? [c.withdraws] : []));
  const givenUpBy = await rows(tx, "select p.id from proposal_change c join proposal p on p.id = c.proposal_id where c.withdraws_proposal_id = $1 and (p.state in ('open', 'agreed') or p.state = 'draft' and sees(p.author_id)) order by p.event_id", [proposal.id]);
  const unfinished = proposal.state === 'agreed' ? (await rows(tx, 'select id from proposal_change where proposal_id = $1 and id in (select id from change_to_give_up)', [proposal.id])).length : 0;
  const places = (p: Part, kind: 'join' | 'leave') => [...Map.groupBy(p.changes.filter((c) => c.kind === kind), (c) => c.process!)].map(([process, list]) => ({
    process: graph.brief(process), ...(list.every((c) => c.product) && { products: list.map((c) => graph.brief(c.product!)) }), behavior: list[0]!.behavior!,
  }));
  const about = (p: Part) => {
    const moves = p.changes.find((c) => c.kind === 'move');
    return {
      id: p.scenario_id, action: p.action, reason: p.reason || undefined, ...(p.batch && { batch: p.batch }),
      ...(places(p, 'join').length && { joins: places(p, 'join') }), ...(places(p, 'leave').length && { leaves: places(p, 'leave') }),
      ...(moves && { moves_to: moves.modules.map((m) => graph.brief(m)) }),
    };
  };
  return {
    ...graph.brief(proposal.id),
    kind: proposal.kind, state: proposal.state, state_reason: proposal.state_reason || undefined, revision: proposal.revision,
    why: proposal.why, rejected_alternatives: proposal.alternatives || undefined, accepted_drawbacks: proposal.drawbacks || undefined, agreed_at: proposal.agreed_at ?? undefined,
    ...(withdraws.length && { gives_up: withdraws.map((p) => graph.brief(p)) }),
    ...(givenUpBy.length && { given_up_by: givenUpBy.map((p) => graph.brief(p.id)) }),
    ...(unfinished && { can_be_given_up: true }),
    // An agent cleared the last problem after everyone had approved. The decision is still for people.
    ...(seen.can_be_agreed && { waits_only_for_a_person: 'Everyone has approved, and nothing is in the way any more. One of them has to approve once more to decide it.' }),
    ...(seen.changes.length && { contract_changes: showChanges(graph, seen.changes, ['draft', 'open'].includes(proposal.state) ? new Set(seen.approvals.filter((a) => a.answer === 'approved').map((a) => a.person.id)) : undefined) }),
    ...(proposal.state === 'agreed' && proposal.kind === 'change' && {
      delivery: await deliveryOf(tx, graph, seen.parts.flatMap((p) => (p.draft ? [p.draft] : p.base && p.action !== 'retire' ? [p.base] : []))),
    }),
    asked_for_an_opinion: (await waitingForOpinion(tx, proposal.id)).map((p) => graph.brief(p)),
    tickets: await ticketsOf(tx, 'r.proposal_change_id in (select id from proposal_change where proposal_id = $1)', proposal.id),
    by: who(graph, proposal),
    answers_needs: await answersOf(tx, graph, proposal.id),
    other_proposals_for_the_same_scenarios: alternatives.map((a) => graph.brief(a.id)),
    problems: seen.problems,
    ...await whereSeen(tx, graph, seen.parts),
    ...(suggestionsFor(seen.parts).length && { suggestions: suggestionsFor(seen.parts) }),
    approvals: seen.approvals,
    notified: seen.notified,
    ...impactShown(graph, seen.impact, view.brief),
    ...(proposal.kind === 'change' && { searched: await searchesOf(tx, graph, proposal) }),
    scenarios: view.brief ? seen.parts.map((p) => ({
      ...about(p), title: (p.draft ?? p.base)?.title, statements: p.draft?.statements.length,
    })) : await each(seen.parts.filter((p) => !only || p.scenario_id === only), async (p) => ({
      ...about(p),
      proposed: p.draft && { state: p.draft.state, ...(await showWithEvidence(tx, graph, p.draft)) },
      now: p.base && { version: p.base.number, state: p.base.state, ...(await showWithEvidence(tx, graph, p.base)) },
    })),
    messages: await messagesAbout(tx, graph, proposal.id),
  };
}

/** Loosely linked scenarios are told in one line for each process. There can be very many, so an agent gets the first of each. */
function impactShown(graph: Graph, impact: ImpactRow[], brief?: boolean) {
  const listed = impact.filter((i) => !i.loosely);
  const cut = new Set(brief ? listed.filter((i) => i.answer === 'not_assessed' && !i.holds_up_the_proposal).slice(PAGE) : []);
  const module = (m: string) => ({ ...graph.brief(m), name: graph.fullName(m) });
  const loosely = [...Map.groupBy(impact.filter((i) => i.loosely), (i) => i.loosely!.process)].map(([process, list]) => {
    const all = (key: 'same' | 'needing' | 'beside') => unique(list.flatMap((i) => i.loosely![key]));
    return {
      ...(process && { process: graph.brief(process) }),
      ...(all('same').length && { share_modules: all('same').map(module) }),
      ...(all('needing').length && { use_modules_that_need_it: all('needing').map(module) }),
      ...(all('beside').length && { right_before_or_after: all('beside').map((s) => graph.brief(s)) }),
      scenarios: list.slice(0, brief ? PAGE : undefined).map((i) => i.scenario),
      ...(brief && list.length > PAGE && { more: list.length - PAGE, how_to_see_them: 'find_scenarios with the process and the module' }),
    };
  });
  return {
    impact: listed.filter((i) => !cut.has(i)),
    ...(cut.size && { more_that_share_a_module: cut.size, how_to_see_them: 'find_scenarios with the module' }),
    ...(loosely.length && { loosely_linked: loosely }),
  };
}

/** Open proposals that may concern a person or team. Some may turn out not to. */
export async function openProposalsNear(tx: Tx, graph: Graph, id: string) {
  const scenarios = await scenariosLinkedTo(tx, graph.concerns(id), ['process', 'module', 'team']);
  const people = [id, ...graph.peopleOf(id)];
  return (await rows<{ id: string }>(
    tx,
    `select p.id from proposal p
     where p.state = 'open' and (p.author_id = any($1)
       or exists (select from approver a where a.proposal_id = p.id and a.person_id = any($1))
       or exists (select from message m join message_recipient r on r.message_id = m.id where m.proposal_id = p.id and r.person_id = any($1))
       or exists (select from proposal_change c left join scenario_version v on v.id = c.scenario_version_id where c.proposal_id = p.id
         and (c.contract_version_id is not null or c.withdraws_proposal_id is not null or coalesce(v.scenario_id, c.scenario_id) = any($2)))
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
  const where = ["(p.state <> 'draft' or sees(p.author_id))"];
  if (filter.state) where.push(`p.state ${filter.state === 'live' ? '' : 'not '}in ('draft', 'open')`);
  for (const word of filter.words?.split(/\s+/).filter(Boolean) ?? []) where.push(`strpos(lower(p.id || ' ' || p.title), lower(${value(word)})) > 0`);
  if (filter.concerns) {
    const { id } = graph.find(filter.concerns, 'person', 'team');
    const scenarios = await scenariosLinkedTo(tx, graph.concerns(id), ['process', 'module', 'team']);
    where.push(`(${value(id)} in (p.author_id, e.acts_for) or exists (select from proposal_change c left join scenario_version v on v.id = c.scenario_version_id
      where c.proposal_id = p.id and coalesce(v.scenario_id, c.scenario_id) = any(${value(scenarios)})))`);
  }
  const list = await rows<Proposal & { total: number }>(
    tx,
    `select x.*, count(*) over () as total from (${proposals} where ${where.join(' and ')}) x join proposal o on o.id = x.id
     order by o.event_id desc, length(x.id) desc, x.id desc limit ${PROPOSALS} offset ${value(filter.skip ?? 0)}`,
    values,
  );
  const found = await together(tx, list, async (p) => {
    const seen = await examine(tx, graph, p);
    return {
      ...graph.brief(p.id), kind: p.kind, state: p.state, revision: p.revision, by: who(graph, p),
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

const behaviors = { existing: 'existing', change: 'changed' } as const;

export async function startProposal(
  tx: Tx, event: number, actor: Actor, input: { title: string; kind: 'existing' | 'change'; why: string; rejected_alternatives?: string; accepted_drawbacks?: string; source_base?: string },
) {
  const id = await newId(tx, 'proposal');
  await tx.query(
    `insert into proposal (id, title, author_id, drafted_by_agent_id, usual_behavior, rationale, rejected_alternatives, accepted_drawbacks, source_base)
     select $1, $2, $3, agent_id, $4, $5, $6, $7, $8 from event where id = $9`,
    [id, input.title, await authorOf(tx, actor), behaviors[input.kind], input.why, input.rejected_alternatives ?? null, input.accepted_drawbacks ?? null, input.source_base ?? '', event],
  );
  // Given here and not only in a skill, because an agent forgets a skill when its conversation is summarized.
  return { proposal: id, ...(input.kind === 'existing' && { look_for_in_every_scenario: cases }) };
}

export async function openForEditing(tx: Tx, graph: Graph, actor: Actor, ref: string) {
  const proposal = await loadProposal(tx, graph, ref);
  if (proposal.state === 'agreed' || proposal.state === 'withdrawn') {
    throw new LoomError(`${proposal.id} is ${proposal.state}. Start a new proposal instead.`);
  }
  if (proposal.author_id !== actor.actsFor && proposal.author_id !== await authorOf(tx, actor).catch(() => undefined)) {
    throw new LoomError(`${proposal.id} was made for ${graph.item(proposal.author_id).name}. Only they, or an agent acting for them, can change it.`);
  }
  return proposal;
}

/** Every edit starts a new revision, so nobody approves something they have not read. */
export const revise = async (tx: Tx, proposal: string) => (await row<{ revision: number }>(tx, 'update proposal set revision = revision + 1 where id = $1 returning revision', [proposal]))!.revision;

/** What follows from an edit: which findings there are now, and who has to approve. */
export async function afterEdit(tx: Tx, event: number, id: string) {
  await syncFindings(tx, event, id);
  await syncApprovers(tx, id);
}

/** Writes down who has to approve, and why. Someone who said something stays, as history. */
export async function syncApprovers(tx: Tx, id: string) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, id);
  const { needed } = await approversOf(tx, graph, proposal, await partsOf(tx, proposal), await changesIn(tx, graph, id));
  const wanted = [...needed.values()].flat().filter((r) => r.responsibility);
  await tx.query(
    `delete from approver a where proposal_id = $1 and asked_by_id is null and not exists (select from approval x where x.approver_id = a.id)
       and not exists (select from unnest($2::text[], $3::bigint[]) w(person, responsibility) where w.person = a.person_id and w.responsibility = a.team_responsibility_id)`,
    [id, wanted.map((r) => r.person), wanted.map((r) => r.responsibility)],
  );
  await tx.query(
    `insert into approver (proposal_id, person_id, team_responsibility_id) select distinct $1, w.person, w.responsibility from unnest($2::text[], $3::bigint[]) w(person, responsibility)
     on conflict do nothing`, [id, wanted.map((r) => r.person), wanted.map((r) => r.responsibility)],
  );
}

/** Where variations hide. Nearly every one that was missed belongs to one of these. */
export const cases = {
  refused: 'Every check, permission, and state that stops it',
  failed: 'Another system does not answer, or says no halfway. What is already saved then?',
  repeated: 'The same action twice, or again after a failure',
  early: 'Something it needs has not happened yet: nothing chosen, paid, arrived, or set up',
  late: 'Something was already sent, paid, cancelled, or deleted',
  order: 'The steps come in another order, or one is skipped. A program can do what the pages prevent',
  partly: 'Some items but not all. Zero, one, and many',
  amount: 'More or less than expected: a quantity, a price, a payment, a delivery',
  replaced: 'Something else takes its place: another item, person, address, currency, or way to pay',
  who: 'Guest, customer, staff, another program. The API often allows what the screen does not',
  settings: 'Every setting read on the way, and its default',
  afterwards: 'Totals, stock, emails, and states elsewhere that follow',
};
export type Checked = Record<keyof typeof cases, string>;

export type ProofInput = { what: string; how: string; comes_from: ComesFrom; why_not_production?: string; by_people?: boolean };
export type StatementInput = {
  then: string; proofs?: ProofInput[]; looks_wrong?: string; sources?: { reference: string; module?: string; observed?: string }[];
  /** The scenarios that can come next. Without it, an outcome that says the same keeps those it had. */
  leads_to?: string[];
};
/** `number` is that of a variation that has one already. Without a position, one that says the same keeps its place. */
type VariationInput = StatementInput & { when: string; only_for_products?: string[]; position?: number | null; ends_here: boolean; number?: number };
type OutcomeInput = Omit<VariationInput, 'ends_here'> & { ends_here: boolean | null };
type ProcessInput = { process: string; position?: number; products?: string[] };
export type DraftInput = {
  proposal: string; scenario?: string; kind?: 'existing' | 'change'; title: string; situation: string; outcome: StatementInput; variations?: VariationInput[];
  processes: ProcessInput[]; modules: string[]; refers_to?: string[]; reason?: string; batch?: number; answers_needs?: string[];
  questions?: string[]; settles_questions?: number[]; seen_on?: string; checked?: Checked;
};

/** A source given as a path starts where the proposal says. */
function wholeLink(proposal: Proposal, reference: string) {
  if (!proposal.source_base && /^[^:\s]+#L\d/.test(reference)) {
    throw new LoomError(`"${reference}" is only a path, and ${proposal.id} has no source_base. Send the whole link, to a fixed version.`);
  }
  return proposal.source_base && !reference.includes('://') ? proposal.source_base + reference.replace(/^\//, '') : reference;
}

function proofFrom(when: string, { what, how, comes_from, why_not_production, by_people }: ProofInput) {
  const about = when ? `"${when}"` : 'the outcome';
  if (comes_from === 'testing_environment' && !why_not_production) throw new LoomError(`Say in "why_not_production" why the evidence for ${about} cannot come from production. The people who approve will see it.`);
  if (comes_from === 'production' && why_not_production) throw new LoomError(`The evidence for ${about} comes from production, so leave out "why_not_production".`);
  return { what, how, comes_from, why_not_production: why_not_production ?? null, by_people: !!by_people };
}

/** The outcomes of a version. One that stays the same keeps its identity, also from the version before, and with it its evidence. In another situation it is another one. */
async function saveOutcomes(tx: Tx, graph: Graph, version: number, situation: string, earlier: Content[], list: OutcomeInput[]) {
  const used = new Set<number>();
  const before = earlier.flatMap((c) => c.statements);
  const reusable = earlier.filter((c) => c.situation === situation).flatMap((c) => c.statements);
  const next: [outcome: number, scenarios: string[]][] = [];
  for (const [i, s] of list.entries()) {
    const like = before.find((e) => e.condition === s.when && e.result === s.then);
    const products = unique((s.only_for_products ?? []).map((p) => graph.find(p, 'product').id)).sort();
    const proofs = s.proofs?.map((p) => proofFrom(s.when, p));
    const same = reusable.find((e) => !used.has(e.id) && e.condition === s.when && e.result === s.then && e.ends_here === s.ends_here && JSON.stringify([...e.only_for].sort()) === JSON.stringify(products)
      && (!proofs || !e.proofs.length || JSON.stringify(e.proofs.map(proofText)) === JSON.stringify(proofs.map(proofText))));
    const id = same?.id ?? (await row<{ id: number }>(tx, "insert into outcome (situation, expected_outcome) values (nullif($1, ''), $2) returning id", [s.when, s.then]))!.id;
    used.add(id);
    if (!same) for (const p of products) await tx.query('insert into outcome_product values ($1, $2)', [id, p]);
    if (!same?.proofs.length) {
      for (const p of proofs ?? []) {
        await tx.query('insert into proof (outcome_id, what_proves_it, how_obtained, source, why_not_production, by_people) values ($1, $2, $3, $4, $5, $6)', [id, p.what, p.how, p.comes_from, p.why_not_production, p.by_people]);
      }
    }
    await tx.query('insert into version_outcome values ($1, $2, $3, $4, $5)', [version, id, s.number ?? i, s.position === undefined ? like?.position ?? null : s.position, s.ends_here]);
    next.push([id, s.leads_to ?? like?.next ?? []]);
  }
  return next;
}

/** Says which processes expect a scenario, and for which products, as joining and leaving. What is there already stays out of the proposal. */
async function savePlaces(tx: Tx, graph: Graph, proposal: Proposal, scenario: string, revision: number, behavior: Behavior, wanted: ProcessInput[]) {
  await tx.query("delete from proposal_change where proposal_id = $1 and scenario_id = $2 and kind in ('join', 'leave')", [proposal.id, scenario]);
  const now = new Map((await rows<{ process: string; position: number | null; products: string[] }>(
    tx, `select s.business_process_id as process, s.position, array(select x.product_id from process_scenario_product x where x.scenario_id = s.scenario_id and x.business_process_id = s.business_process_id) as products
         from process_scenario s where s.scenario_id = $1`, [scenario],
  )).map((p) => [p.process, p]));
  const add = (kind: 'join' | 'leave', process: string, product: string | null, position?: number) => tx.query(
    'insert into proposal_change (proposal_id, kind, scenario_id, business_process_id, product_id, position, behavior, revised_in) values ($1, $2, $3, $4, $5, $6, $7, $8)',
    [proposal.id, kind, scenario, process, product, position ?? null, behavior, revision],
  );
  const named = new Set<string>();
  for (const w of wanted) {
    const process = graph.find(w.process, 'process').id;
    if (named.has(process)) continue;
    named.add(process);
    const products = w.products && unique(w.products.map((p) => graph.find(p, 'product').id));
    const here = now.get(process);
    if (!here) {
      const serves = graph.from(process, 'serves');
      if (!products || (serves.length === products.length && serves.every((p) => products.includes(p)))) await add('join', process, null, w.position);
      else for (const p of products) await add('join', process, p, w.position);
      continue;
    }
    // The reading order is no content, so it needs no approval.
    if (w.position !== undefined && w.position !== here.position) await tx.query('update process_scenario set position = $3 where business_process_id = $1 and scenario_id = $2', [process, scenario, w.position]);
    if (!products) continue;
    for (const p of products) if (!here.products.includes(p)) await add('join', process, p, w.position);
    for (const p of here.products) if (!products.includes(p)) await add('leave', process, p);
  }
  for (const process of now.keys()) if (!named.has(process)) await add('leave', process, null);
}

/** Nothing but the name differs. */
const onlyName = (draft: Content, base: Content) => {
  const same = compare({ ...draft, title: base.title }, base);
  return draft.title !== base.title && same.contentSame && same.modulesSame && same.placesSame;
};

/** A draft stays what it is. One that was existing behavior only because nothing but its name was new is what the proposal says, as soon as more is. */
async function behaviorOf(tx: Tx, proposal: Proposal, draft?: Content): Promise<Behavior> {
  if (draft?.behavior !== 'existing' || proposal.usual_behavior === 'existing') return draft?.behavior ?? proposal.usual_behavior;
  const base = await baseOf(tx, draft.scenario_id, 'existing');
  return base && onlyName(draft, base) ? 'changed' : 'existing';
}

export async function draftScenario(tx: Tx, event: number, actor: Actor, input: DraftInput) {
  let graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const known = input.scenario ? graph.find(input.scenario, 'scenario').id : undefined;
  const mine = known ? (await changesOf(tx, proposal.id)).filter((c) => c.scenario_id === known) : [];
  const other = mine.find((c) => c.kind === 'retire' || c.kind === 'move');
  if (other) throw new LoomError(`${proposal.id} ${other.kind}s ${known}. Drop it from the proposal before changing it.`);
  const part = mine.find((c) => c.version_id);
  const [draft] = part ? await contents(tx, 'select * from version_now where id = $1', [part.version_id]) : [];
  let behavior = input.kind ? behaviors[input.kind] : await behaviorOf(tx, proposal, draft);
  const existing = behavior === 'existing';
  if (existing && proposal.state === 'open' && !known && !input.checked) {
    throw new LoomError('Say in "checked" what you found for each kind of case. The proposal is open already.');
  }
  const base = known ? await baseOf(tx, known, behavior) : undefined;
  if (known && !part && !base) {
    throw new LoomError(`${known} is not ${existing ? '' : 'agreed or '}in effect. Revise it in the proposal that adds it, or leave out "scenario" to draft a new one.`);
  }

  const revision = await revise(tx, proposal.id);
  const scenario = known ?? await newId(tx, 'scenario');
  if (!known) await tx.query('insert into scenario (id, name) values ($1, $2)', [scenario, input.title]);
  else if (!base) await tx.query('update scenario set name = $2 where id = $1', [scenario, input.title]);
  const values = [base?.id ?? null, input.title, input.situation];
  const version = draft?.id ?? (await row<{ id: number }>(tx, 'insert into scenario_version (scenario_id, previous_version_id, name, situation) values ($4, $1, $2, $3) returning id', [...values, scenario]))!.id;
  if (draft) {
    // Until it is agreed, there is one version for each change. What it said before is in the history of the actions.
    await tx.query('update scenario_version set previous_version_id = $1, name = $2, situation = $3 where id = $4', [...values, version]);
    for (const table of ['version_outcome', 'scenario_dependency', 'version_search', ...(input.checked ? ['version_check'] : [])]) {
      await tx.query(`delete from ${table} where scenario_version_id = $1`, [version]);
    }
    await tx.query('delete from version_alike where $1 in (version_a, version_b)', [version]);
  }
  const change = part?.id ?? (await row<{ id: number }>(
    tx, 'insert into proposal_change (proposal_id, kind, scenario_version_id, behavior) values ($1, $2, $3, $4) returning id', [proposal.id, base ? 'change' : 'add', version, behavior],
  ))!.id;
  await tx.query('update proposal_change set kind = $2, revised_in = $3, rebased = false, reason = coalesce($4, reason), batch_number = coalesce($5, batch_number), behavior = $6 where id = $1', [change, base ? 'change' : 'add', revision, input.reason ?? null, input.batch ?? null, behavior]);
  await tx.query('delete from proposal_change_module where proposal_change_id = $1', [change]);
  for (const m of unique(input.modules.map((m) => graph.find(m, 'module').id))) await tx.query('insert into proposal_change_module (proposal_change_id, module_id) values ($1, $2)', [change, m]);
  for (const s of unique((input.refers_to ?? []).map((s) => graph.find(s, 'scenario').id))) {
    if (s === scenario) throw new LoomError('A scenario cannot refer to itself.');
    await tx.query('insert into scenario_dependency values ($1, $2)', [version, s]);
  }
  await savePlaces(tx, graph, proposal, scenario, revision, behavior, input.processes);
  await linkNeeds(tx, graph, change, input.answers_needs);

  const list: OutcomeInput[] = [{ when: '', ends_here: null, ...input.outcome }, ...(input.variations ?? [])];
  const next = await saveOutcomes(tx, graph, version, input.situation, [draft, base].flatMap((c) => c ?? []), list);
  for (const [looked_for, found] of Object.entries(input.checked ?? {})) await tx.query('insert into version_check values ($1, $2, $3)', [version, looked_for, found]);

  graph = await Graph.load(tx);
  for (const [outcome, scenarios] of next) {
    for (const to of unique(scenarios.map((x) => graph.find(x, 'scenario').id))) {
      if (to === scenario) throw new LoomError('A scenario does not lead to itself. If a variation repeats something, say so in what happens then.');
      await tx.query('insert into outcome_next values ($1, $2, $3)', [version, outcome, to]);
    }
  }
  await tx.query('insert into version_search select * from version_text where scenario_version_id = $1', [version]);
  // Marks stay with the words, also when the outcome got other proofs.
  await tx.query(
    `update outcome_doubt d set outcome_id = n.id from outcome old, version_outcome o join outcome n on n.id = o.outcome_id
     where old.id = d.outcome_id and o.scenario_version_id = $1 and d.outcome_id = any($2) and n.id <> old.id and n.situation is not distinct from old.situation and n.expected_outcome = old.expected_outcome
       and not exists (select from version_outcome x where x.outcome_id = old.id)`, [version, (draft?.statements ?? []).map((s) => s.id)],
  );

  let [content] = await contents(tx, 'select * from version_now where id = $1', [version]);
  if (base && !existing) {
    const same = compare(content!, base);
    if (same.contentSame && !same.modulesSame) throw new LoomError(`Only the modules of ${scenario} would change. Use propose_moving, so that only the team leads have to approve.`);
    if (same.contentSame && !same.placesSame) throw new LoomError(`Only the processes of ${scenario} would change. Use propose_joining or propose_leaving, so that only those who join or leave have to approve.`);
    // The software does not change with a name, so there is nothing to deliver.
    if (!input.kind && onlyName(content!, base) && (await baseOf(tx, scenario, 'existing'))?.id === base.id) {
      behavior = 'existing';
      await tx.query('update proposal_change set behavior = $2 where id = $1', [change, behavior]);
      [content] = await contents(tx, 'select * from version_now where id = $1', [version]);
    }
  }
  const sources: SourceInput[] = [];
  for (const [i, s] of list.entries()) {
    const key = nameOf(s.number ?? i);
    for (const source of s.sources ?? []) {
      if (!input.seen_on) throw new LoomError('Say in "seen_on" which version of the software the sources belong to.');
      sources.push({ statement: key, seen_on: input.seen_on, ...source, reference: wholeLink(proposal, source.reference) });
    }
    if (s.looks_wrong) await markAsWrong(tx, content!, key, s.looks_wrong);
  }
  await addSources(tx, graph, content!, sources);

  for (const body of input.questions ?? []) await raiseQuestion(tx, event, { proposal: proposal.id, scenario, text: body });
  await settleQuestions(tx, event, proposal.id, input.settles_questions, scenario);
  await afterEdit(tx, event, proposal.id);
  // Wording alone does not show an overlap, but the closest scenarios are nearly always among the first three.
  const anyTime = content!.statements.filter((s) => s.key !== 'outcome' && s.position === null).map((s) => s.key);
  const near = [scenario, ...content!.refers_to];
  const closest = base ? [] : (await findScenarios(tx, { words: `${input.title} ${input.situation} ${input.outcome.then}` })).found
    .filter((s) => !near.includes(s.id) && s.state !== 'retired').slice(0, 3);
  return {
    scenario, ...(await summary(tx, proposal.id, scenario)),
    // The author sees them, in case a place was forgotten.
    ...(anyTime.length && { can_happen_at_any_time: anyTime }),
    ...(closest.length && { check_that_these_describe_something_else: closest.map((s) => ({ id: s.id, name: s.title })) }),
  };
}

/** The author has answered them in the text. */
async function settleQuestions(tx: Tx, event: number, proposal: string, questions: number[] = [], scenario?: string) {
  for (const question of questions) {
    const { rowCount } = await tx.query(
      `update finding f set state = 'resolved', settled_event_id = $3 from message m
       where m.id = $1 and m.finding_id = f.id and m.kind = 'question' and f.proposal_id = $2 and f.state = 'open' and ($4::text is null or f.scenario_id = $4)`, [question, proposal, event, scenario ?? null],
    );
    if (!rowCount) throw new LoomError(`${scenario ?? proposal} has no open question ${question}.`);
  }
}

export type ReviseInput = {
  proposal: string; scenario: string; seen_on?: string; title?: string; situation?: string; processes?: ProcessInput[]; modules?: string[]; refers_to?: string[]; answers_needs?: string[];
  change?: (Partial<StatementInput> & { statement: string; when?: string; only_for_products?: string[]; position?: number | null; ends_here?: boolean })[];
  add?: VariationInput[]; remove?: string[]; questions?: string[]; settles_questions?: number[]; checked?: Checked;
};

/** Changes single statements. The rest is taken over, so nothing gets lost by repeating it. */
export async function reviseStatements(tx: Tx, event: number, actor: Actor, input: ReviseInput) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const { id } = graph.find(input.scenario, 'scenario');
  const [here] = await contents(tx, 'select * from version_now where scenario_id = $1 and proposal_id = $2', [id, proposal.id]);
  const now = here ?? (await baseOf(tx, id, proposal.usual_behavior));
  if (!now) throw new LoomError(`${id} is not in ${proposal.id}, and nothing of it is agreed yet. Name the proposal that adds it.`);
  const existing = (await behaviorOf(tx, proposal, here)) === 'existing';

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
  if (changes.get('outcome')?.only_for_products) throw new LoomError('The outcome holds for the whole scenario. Say in "processes" for which products a process expects it.');
  if (changes.get('outcome')?.position !== undefined || changes.get('outcome')?.ends_here !== undefined) throw new LoomError('The outcome is where the scenario leads. Only variations have "position" and "ends_here".');
  if (removed.length && existing && !input.checked) {
    throw new LoomError('Send "checked" again, without what is removed. The others keep their numbers.');
  }

  const left = now.statements.filter((s) => !removed.includes(s.key));
  const statements = left.map((s) => {
    const { statement: _, looks_wrong, ...c } = changes.get(s.key) ?? { statement: s.key };
    const same = (c.then ?? s.result) === s.result && (c.when ?? s.condition) === s.condition;
    return {
      when: s.condition, then: s.result, only_for_products: s.only_for, position: s.position, ends_here: s.ends_here!, leads_to: s.next, number: s.number, ...c,
      proofs: c.proofs ?? s.proofs.map((p) => ({ what: p.what, how: p.how, comes_from: p.comes_from, why_not_production: p.why_not_production ?? undefined, by_people: p.by_people })),
      // A mark on existing behavior stays unless it is taken back. A change of behavior is there to end it.
      marks: looks_wrong !== undefined ? [looks_wrong].filter(Boolean) : same || existing ? s.wrong.map((w) => w.why) : [],
    };
  });
  for (const s of now.statements) {
    const c = changes.get(s.key);
    if (c?.looks_wrong !== undefined && (c.then ?? s.result) === s.result && (c.when ?? s.condition) === s.condition) await takeBackMarks(tx, actor, now, s, c.looks_wrong);
  }
  const [{ marks: _marks, when: _when, only_for_products: _only, position: _position, ends_here: _ends, number: _number, ...outcome }, ...variations] = statements as [(typeof statements)[number], ...typeof statements];
  const places = new Map((await rows(tx, 'select business_process_id as id, position from version_process where version_id = $1', [now.id])).map((l) => [l.id, l.position ?? undefined]));
  // A number that was in use is not given to something else.
  const base = here && await baseOf(tx, id, here.behavior);
  const last = Math.max(...[...now.statements, ...(base?.statements ?? [])].map((s) => s.number));
  const answer = await draftScenario(tx, event, actor, {
    proposal: proposal.id, scenario: id, title: input.title ?? now.title, situation: input.situation ?? now.situation, outcome,
    variations: [...variations.map(({ marks: _, ...v }) => v), ...(input.add ?? []).map((v, i) => ({ ...v, number: last + 1 + i }))],
    processes: input.processes ?? now.processes.map((process) => ({ process, position: places.get(process), products: now.applies.filter((a) => a.process === process).map((a) => a.product) })),
    modules: input.modules ?? now.modules, refers_to: input.refers_to ?? now.refers_to, answers_needs: input.answers_needs,
    questions: input.questions, settles_questions: input.settles_questions, seen_on: input.seen_on, checked: input.checked,
  });
  const [after] = await contents(tx, 'select * from version_now where scenario_id = $1 and proposal_id = $2', [id, proposal.id]);
  for (const [i, s] of left.entries()) {
    const to = after!.statements[i]!;
    if (to.id === s.id) continue;
    const words = to.condition === s.condition && to.result === s.result;
    // With other words it is another statement. What was read in the source is taken over unless the author names it anew. What was seen running is not: it has to be seen again.
    if (!changes.get(s.key)?.sources) {
      await tx.query(
        `insert into outcome_source (outcome_id, where_read, module_version_id, other_module_id, other_version, note, event_id)
         select $2, where_read, module_version_id, other_module_id, other_version, note, case when $3 then event_id else $4 end from outcome_source o where outcome_id = $1
           and not exists (select from outcome_source x where x.outcome_id = $2 and x.where_read = o.where_read and x.module_version_id is not distinct from o.module_version_id and x.other_version = o.other_version) order by id`, [s.id, to.id, words, event],
      );
    }
    // Saying which products it is about does not make it less proven. In another situation, or if it now ends there, it has to be seen again.
    if (words && after!.situation === now.situation && to.ends_here === s.ends_here) {
      await tx.query(
        `insert into evidence (proof_id, business_process_id, audience_id, module_version_id, matches, where_observed, observed_at, conflicts_with_scenario_id, observed, source, why_not_production, event_id)
         select n.id, e.business_process_id, e.audience_id, e.module_version_id, e.matches, e.where_observed, e.observed_at, e.conflicts_with_scenario_id, e.observed, e.source, e.why_not_production, e.event_id
         from evidence e join proof f on f.id = e.proof_id join proof n on n.outcome_id = $2 and n.what_proves_it = f.what_proves_it and n.how_obtained = f.how_obtained where f.outcome_id = $1 order by e.id`, [s.id, to.id],
      );
    }
  }
  for (const [i, s] of statements.entries()) for (const why of s.marks) await markAsWrong(tx, after!, after!.statements[i]!.key, why);
  // The number of sources shows the author that they were kept, so nobody sends them again.
  const read = new Map((await rows<{ id: number; sources: number }>(tx, 'select outcome_id as id, count(*) as sources from outcome_source where outcome_id = any($1) group by 1', [after!.statements.map((s) => s.id)])).map((r) => [r.id, r.sources]));
  // What stands in the way is looked at again, because the sources that stay were added only now.
  return { ...answer, ...(await summary(tx, proposal.id, id)), statements: after!.statements.map((s) => ({ statement: s.key, ...(s.condition && { when: s.condition }), sources: read.get(s.id) ?? 0 })) };
}

/** What the author has to know after each edit. */
export async function summary(tx: Tx, id: string, scenario?: string) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, id);
  const seen = await examine(tx, graph, proposal);
  // Open questions are only counted: repeating them after every edit would bury the rest.
  const questions = seen.problems.filter((p) => p.question);
  const others = seen.problems.filter((p) => !p.question);
  const toAssess = seen.impact.filter((i) => !i.loosely && (i.answer === 'not_assessed' || i.outdated));
  const loosely = seen.impact.filter((i) => i.loosely).length;
  const searched = proposal.kind === 'change' && (await searchesOf(tx, graph, proposal)).length;
  const mine = scenario ? others.filter((p) => p.about === scenario || p.other === scenario || p.about === id) : others;
  return {
    proposal: id, state: proposal.state, revision: proposal.revision, open_questions: questions.length, problems: mine,
    ...(suggestionsFor(seen.parts).some((s) => !scenario || s.about === scenario) && { suggestions: suggestionsFor(seen.parts).filter((s) => !scenario || s.about === scenario) }),
    ...(mine.length < others.length && { problems_of_other_scenarios: others.length - mine.length }),
    ...(proposal.kind === 'change' && {
      to_assess: toAssess.slice(0, PAGE).map((i) => ({ ...i.scenario, because: i.because })),
      ...(toAssess.length > PAGE && { more_to_assess: toAssess.length - PAGE }),
      ...(loosely && { loosely_linked: loosely, how_to_see_them: 'read_proposal' }),
      ...(!searched && { not_searched: 'Nobody has searched for effects beyond the links. Do it with search_impact when the drafts are finished.' }),
    }),
  };
}

export async function reviseProposal(
  tx: Tx, event: number, actor: Actor, input: { proposal: string; title?: string; why?: string; rejected_alternatives?: string; accepted_drawbacks?: string; source_base?: string; settles_questions?: number[] },
) {
  const proposal = await openForEditing(tx, await Graph.load(tx), actor, input.proposal);
  await revise(tx, proposal.id);
  await tx.query(
    'update proposal set title = coalesce($2, title), rationale = coalesce($3, rationale), rejected_alternatives = coalesce($4, rejected_alternatives), source_base = coalesce($5, source_base), accepted_drawbacks = coalesce($6, accepted_drawbacks) where id = $1',
    [proposal.id, input.title ?? null, input.why ?? null, input.rejected_alternatives ?? null, input.source_base ?? null, input.accepted_drawbacks ?? null],
  );
  await settleQuestions(tx, event, proposal.id, input.settles_questions);
  return summary(tx, proposal.id);
}

type Common = { proposal: string; scenario: string; reason: string; batch?: number; answers_needs?: string[] };

/** Adds a line about a scenario that is agreed or in effect, without changing what it says. */
async function propose(tx: Tx, event: number, actor: Actor, input: Common, kind: 'retire' | 'join' | 'leave' | 'move', check: (graph: Graph, base: Content, mine: Change[]) => Partial<Change>[]) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const { id } = graph.find(input.scenario, 'scenario');
  const base = await baseOf(tx, id, 'changed');
  if (!base) throw new LoomError(`${id} is not agreed or in effect, so there is nothing to ${kind === 'retire' ? 'retire' : 'change'}.`);
  const mine = (await changesOf(tx, proposal.id)).filter((c) => c.scenario_id === id);
  if (mine.some((c) => c.kind === 'retire') || (kind === 'retire' && mine.length)) throw new LoomError(`${id} is already in ${proposal.id}. Drop it first.`);
  const lines = check(graph, base, mine);
  const revision = await revise(tx, proposal.id);
  for (const c of lines) {
    const added = (await row<{ id: number }>(
      tx, `insert into proposal_change (proposal_id, kind, scenario_id, business_process_id, product_id, position, behavior, reason, batch_number, revised_in)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [proposal.id, kind, id, c.process ?? null, c.product ?? null, c.position ?? null, kind === 'join' || kind === 'leave' ? c.behavior ?? proposal.usual_behavior : null, input.reason, input.batch ?? null, revision],
    ))!.id;
    for (const m of c.modules ?? []) await tx.query('insert into proposal_change_module (proposal_change_id, module_id) values ($1, $2)', [added, m]);
    await linkNeeds(tx, graph, added, input.answers_needs);
  }
  await afterEdit(tx, event, proposal.id);
  return summary(tx, proposal.id);
}

/** The modules are named, because their code has to go. */
export const proposeRetiring = (tx: Tx, event: number, actor: Actor, input: Common) => propose(tx, event, actor, input, 'retire', (_graph, base) => [{ modules: base.modules }]);

type Place = Common & { process: string; products?: string[]; behavior?: Behavior };

export const proposeJoining = (tx: Tx, event: number, actor: Actor, input: Place & { position?: number }) => propose(tx, event, actor, input, 'join', (graph, base, mine) => {
  const process = graph.find(input.process, 'process').id;
  const products = input.products?.map((p) => graph.find(p, 'product').id);
  const there = base.applies.filter((a) => a.process === process).map((a) => a.product);
  const again = products ? products.find((p) => there.includes(p)) : base.processes.includes(process) ? process : undefined;
  if (again) throw new LoomError(`${base.scenario_id} applies there already. To add products, name only the new ones.`);
  if (mine.some((c) => c.process === process)) throw new LoomError(`${input.proposal} says already what happens with ${base.scenario_id} in ${process}. Drop it first.`);
  return (products ?? [null]).map((product) => ({ process, product, position: input.position, behavior: input.behavior }));
});

export const proposeLeaving = (tx: Tx, event: number, actor: Actor, input: Place) => propose(tx, event, actor, input, 'leave', (graph, base, mine) => {
  const process = graph.find(input.process, 'process').id;
  if (!base.processes.includes(process)) throw new LoomError(`${process} does not expect ${base.scenario_id}.`);
  const there = base.applies.filter((a) => a.process === process).map((a) => a.product);
  const products = input.products?.map((p) => graph.find(p, 'product').id);
  const wrong = products?.find((p) => !there.includes(p));
  if (wrong) throw new LoomError(`${base.scenario_id} does not apply to ${wrong} there.`);
  if (mine.some((c) => c.process === process)) throw new LoomError(`${input.proposal} says already what happens with ${base.scenario_id} in ${process}. Drop it first.`);
  const all = !products || there.every((p) => products.includes(p));
  if (all && base.processes.length === 1) throw new LoomError(`No process would expect ${base.scenario_id} any more. Use propose_retiring.`);
  return (all ? [null] : products!).map((product) => ({ process, product, behavior: input.behavior }));
});

export const proposeMoving = (tx: Tx, event: number, actor: Actor, input: Common & { modules: string[] }) => propose(tx, event, actor, input, 'move', (graph, base, mine) => {
  const modules = unique(input.modules.map((m) => graph.find(m, 'module').id));
  if (sameSet(modules, base.modules)) throw new LoomError(`${base.scenario_id} is delivered by these modules already.`);
  if (mine.some((c) => c.version_id)) throw new LoomError(`${input.proposal} changes what ${base.scenario_id} says. Name the modules there, with revise_statements.`);
  if (mine.some((c) => c.kind === 'move')) throw new LoomError(`${input.proposal} moves ${base.scenario_id} already. Drop that first.`);
  return [{ modules }];
});

/** Going back on something agreed takes the same product owners who agreed to it. */
export async function proposeWithdrawing(tx: Tx, event: number, actor: Actor, input: { proposal: string; withdraws: string; reason: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const other = await loadProposal(tx, graph, input.withdraws);
  if (other.state !== 'agreed' || other.kind !== 'change') throw new LoomError(`${other.id} is not an agreed change.`);
  if ((await changesOf(tx, proposal.id)).some((c) => c.kind !== 'withdraw')) throw new LoomError('Giving up a change is a proposal of its own.');
  if (!await row(tx, 'select from proposal_change where proposal_id = $1 and id in (select id from change_to_give_up)', [other.id])) {
    throw new LoomError(`Nothing in ${other.id} can be given up: everyone has got it, or a newer version took its place. Going back takes a new change.`);
  }
  await tx.query("insert into proposal_change (proposal_id, kind, withdraws_proposal_id, reason, revised_in) values ($1, 'withdraw', $2, $3, $4)", [proposal.id, other.id, input.reason, await revise(tx, proposal.id)]);
  await afterEdit(tx, event, proposal.id);
  return summary(tx, proposal.id);
}

/** A person gives up an agreed change. It is proposed, submitted, and approved by them in one step. The others still have to agree. */
export async function giveUp(tx: Tx, event: number, actor: Actor, input: { proposal: string; reason: string }) {
  refusedForAgents(actor, 'give up an agreed change');
  const graph = await Graph.load(tx);
  const { id, name } = graph.find(input.proposal, 'proposal');
  const open = await row<{ id: string }>(tx, "select p.id from proposal_change c join proposal p on p.id = c.proposal_id where c.withdraws_proposal_id = $1 and p.state = 'open'", [id]);
  if (open) throw new LoomError(`${open.id} proposes this already.`);
  const { proposal } = await startProposal(tx, event, actor, { title: `Give up: ${name}`, kind: 'change', why: input.reason });
  await proposeWithdrawing(tx, event, actor, { proposal, withdraws: id, reason: input.reason });
  await submitProposal(tx, event, actor, proposal);
  const after = await Graph.load(tx);
  const now = await loadProposal(tx, after, proposal);
  if ((await examine(tx, after, now)).approvals.some((a) => a.person.id === actor.actsFor)) {
    await answerProposal(tx, event, actor, { proposal, revision: now.revision, answer: 'approve', reason: input.reason });
  }
  const { state } = await loadProposal(tx, after, proposal);
  const missing = state === 'agreed' ? [] : (await examine(tx, after, await loadProposal(tx, after, proposal))).approvals.filter((a) => a.answer !== 'approved').map((a) => a.person);
  return { proposal, state, gives_up: id, ...(missing.length && { waiting_for: missing }) };
}

/** Takes lines out for good. A version nobody has agreed to goes with them. */
async function deleteChanges(tx: Tx, changes: Change[]) {
  const ids = changes.map((c) => c.id);
  await tx.query('delete from ticket_reference where proposal_change_id = any($1)', [ids]);
  await tx.query('delete from proposal_change where id = any($1)', [ids]);
  await tx.query('delete from scenario_version where id = any($1)', [changes.map((c) => c.version_id).filter(Boolean)]);
  await tx.query('delete from contract_version where id = any($1)', [changes.map((c) => c.contract_version_id).filter(Boolean)]);
}

export async function dropFromProposal(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenario?: string; contract?: string }) {
  if (input.contract) return dropContractChange(tx, event, actor, { proposal: input.proposal, contract: input.contract });
  if (!input.scenario) throw new LoomError('Name the scenario or the contract to take out.');
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const { id } = graph.find(input.scenario, 'scenario');
  const mine = (await changesOf(tx, proposal.id)).filter((c) => c.scenario_id === id);
  if (!mine.length) throw new LoomError(`${id} is not in ${proposal.id}.`);
  await deleteChanges(tx, mine);
  await tx.query("update finding set state = 'resolved', settled_event_id = $3 where proposal_id = $1 and scenario_id = $2 and state = 'open'", [proposal.id, id, event]);
  await revise(tx, proposal.id);
  await afterEdit(tx, event, proposal.id);
  return summary(tx, proposal.id);
}

/** A draft that nobody else has seen is deleted with everything in it. */
export async function deleteProposal(tx: Tx, actor: Actor, input: { proposal: string }) {
  const proposal = await openForEditing(tx, await Graph.load(tx), actor, input.proposal);
  if (proposal.state !== 'draft') throw new LoomError(`${proposal.id} was submitted, so it is kept. Withdraw it instead.`);
  const changes = await changesOf(tx, proposal.id);
  await deleteChanges(tx, changes);
  await deleteDraft(tx, 'delete from proposal where id = $1', [proposal.id]);
  await tx.query('delete from scenario s where id = any($1) and not exists (select from scenario_version v where v.scenario_id = s.id)', [changes.filter((c) => c.kind === 'add').map((c) => c.scenario_id)]);
  return { proposal: proposal.id, deleted: true };
}

export async function submitProposal(tx: Tx, event: number, actor: Actor, ref: string) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, ref);
  if (proposal.state === 'open') throw new LoomError(`${proposal.id} is already open.`);
  const changes = await changesOf(tx, proposal.id);
  if (!changes.length) throw new LoomError(`${proposal.id} contains no scenario and no contract change.`);
  const unchecked = await rows<{ scenario_id: string }>(
    tx, `select v.scenario_id from version_now v where v.proposal_id = $1 and v.behavior = 'existing' and not exists (select from version_check c where c.scenario_version_id = v.id)
       and exists (select from version_outcome o where o.scenario_version_id = v.id and not exists (select from version_outcome b where b.scenario_version_id = v.based_on and b.outcome_id = o.outcome_id)) order by v.id`, [proposal.id],
  );
  if (unchecked.length) {
    throw new LoomError(`Say in "checked" what you found for each kind of case in ${unchecked.map((u) => u.scenario_id).join(', ')}. Revise them with draft_scenario: missing variations are the most common mistake.`);
  }
  await tx.query("update proposal set state = 'open' where id = $1", [proposal.id]);
  await afterEdit(tx, event, proposal.id);
  const seen = await examine(tx, graph, await loadProposal(tx, graph, proposal.id));
  await notify(tx, event, seen.approvals.map((a) => a.person.id), proposal.id, 'It waits for your approval.');
  await notify(tx, event, seen.notified.map((a) => a.person.id), proposal.id, 'It was proposed, and concerns you. Your approval is not needed.');
  return { ...(await summary(tx, proposal.id)), approvals_needed: seen.approvals };
}

export async function withdrawProposal(tx: Tx, event: number, actor: Actor, input: { proposal: string; reason: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const seen = proposal.state === 'open' ? await examine(tx, graph, proposal) : undefined;
  await tx.query("update proposal set state = 'withdrawn', withdrawn_reason = $2 where id = $1", [proposal.id, input.reason]);
  await syncFindings(tx, event, proposal.id);
  await notify(tx, event, seen ? [...seen.approvals, ...seen.notified].map((a) => a.person.id) : [], proposal.id, `It was withdrawn: ${input.reason}`);
  return { proposal: proposal.id, state: 'withdrawn' };
}

export type Assessment = { scenario: string; answer: 'affected' | 'not_affected' | 'cannot_tell'; reason: string };

/** How many scenarios Loom gives for each effect. */
const CLOSEST = 8;

/** What was searched for beyond the links. For the same words, the last search counts. */
async function searchesOf(tx: Tx, graph: Graph, proposal: Proposal) {
  const list = await rowsOf(tx, 'proposal_id', [proposal.id], `select * from (select distinct on (s.proposal_id, s.effect) s.*, e.agent, e.acts_for from impact_search s join event_by e on e.id = s.event_id
    where s.proposal_id = any($1) order by s.proposal_id, s.effect, s.id desc) s order by s.id`);
  return list.map((s) => ({
    effect: s.effect as string, closest: (s.closest as string[]).map((id) => graph.brief(id)), by: who(graph, s), ...(s.proposal_revision !== proposal.revision && { outdated: true }),
  }));
}

/** An effect can reach a scenario that nothing links. Loom searches by itself and keeps what it gave, so nobody has to believe that somebody looked. */
export async function searchImpact(tx: Tx, input: { proposal: string; effects: string[] }) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.kind !== 'change') throw new LoomError('Only a change of scenarios has an impact to search for.');
  if (!['draft', 'open'].includes(proposal.state)) throw new LoomError(`${proposal.id} is ${proposal.state}.`);
  const seen = await examine(tx, graph, proposal);
  const inside = seen.parts.map((p) => p.scenario_id);
  const answers = new Map(seen.impact.map((i) => [i.scenario.id, i.answer]));
  const found = await each(unique(input.effects), async (effect) => {
    const closest = (await findScenarios(tx, { words: effect, limit: CLOSEST + inside.length })).found
      .filter((s) => !inside.includes(s.id) && [...counting, 'proposed'].includes(s.state)).slice(0, CLOSEST);
    await tx.query('insert into impact_search (proposal_id, proposal_revision, effect, closest) values ($1, $2, $3, $4)', [proposal.id, proposal.revision, effect, closest.map((s) => s.id)]);
    return { effect, closest: closest.map((s) => ({ id: s.id, title: s.title, processes: s.processes.map((p) => p.name).join(', '), answer: answers.get(s.id) ?? 'not_assessed' })) };
  });
  return { proposal: proposal.id, revision: proposal.revision, found, next: 'Read those that the change could concern, and answer for them with assess_impact. The words may not match: try others too.' };
}

export async function assessImpact(tx: Tx, input: { proposal: string; assessments: Assessment[] }) {
  const graph = await Graph.load(tx);
  const proposal = await loadProposal(tx, graph, input.proposal);
  if (proposal.kind !== 'change') throw new LoomError('Only a change of scenarios has an impact to assess.');
  if (!['draft', 'open'].includes(proposal.state)) throw new LoomError(`${proposal.id} is ${proposal.state}.`);
  const inside = (await partsOf(tx, proposal)).map((p) => p.scenario_id);
  for (const a of input.assessments) {
    const { id } = graph.find(a.scenario, 'scenario');
    if (inside.includes(id)) throw new LoomError(`${id} is part of ${proposal.id}, so there is nothing to assess.`);
    await tx.query('insert into impact (proposal_id, proposal_revision, scenario_id, result, reason) values ($1, $2, $3, $4, $5)', [proposal.id, proposal.revision, id, a.answer, a.reason]);
  }
  return { proposal: proposal.id, revision: proposal.revision, ...impactShown(graph, (await examine(tx, graph, proposal)).impact, true) };
}

// ---- Only people ----

export async function requireApprover(tx: Tx, graph: Graph, actor: Actor, proposal: Proposal) {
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
  await syncApprovers(tx, proposal.id);
  const reasons = seen.approvers.needed.get(actor.actsFor)!;
  const about = `r.proposal_id = $1 and exists (select from unnest($2::text[], $3::bigint[]) w(person, responsibility) where w.person = r.person_id and w.responsibility is not distinct from r.team_responsibility_id)
    and r.request_ended_at is null`;
  const values = [proposal.id, reasons.map((r) => r.person), reasons.map((r) => r.responsibility)];
  // A new answer takes the place of an objection.
  await tx.query(`update approval a set withdrawn_at = now() from approver r where r.id = a.approver_id and a.answer = 'objected' and a.withdrawn_at is null and (a.given_by_id = $4 and r.proposal_id = $1 or ${about})`, [...values, actor.actsFor]);
  if (input.answer !== 'withdraw_objection') {
    await tx.query(
      `insert into approval (approver_id, given_by_id, answer, proposal_revision, reason) select r.id, $4, $5, $6, nullif($7, '') from approver r where ${about}`,
      [...values, actor.actsFor, input.answer === 'approve' ? 'approved' : 'objected', proposal.revision, input.reason ?? ''],
    );
  }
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
    'insert into impact_confirmation (impact_id, person_id) select id, $3 from impact where proposal_id = $1 and scenario_id = $2 order by id desc limit 1', [proposal.id, id, actor.actsFor],
  );
  await agreeWhereReady(tx, event);
  return { proposal: proposal.id, state: (await loadProposal(tx, graph, proposal.id)).state };
}

/** Splitting gets around nobody: whoever was asked to approve is asked for both parts, and an objection holds in both, as far as its approver is needed there. */
async function keepSayIn(tx: Tx, from: string, to: string) {
  await tx.query(
    `insert into approver (proposal_id, person_id, asked_by_id) select $2, person_id, asked_by_id from approver
     where proposal_id = $1 and asked_by_id is not null and request_ended_at is null order by id`, [from, to],
  );
  await tx.query(
    `insert into approval (approver_id, given_by_id, answer, proposal_revision, reason, given_at)
     select n.id, a.given_by_id, a.answer, p.revision, a.reason, a.given_at from approval a join approver r on r.id = a.approver_id
       join approver n on n.proposal_id = $2 and n.person_id = r.person_id and n.team_responsibility_id is not distinct from r.team_responsibility_id
       join proposal p on p.id = n.proposal_id
     where r.proposal_id = $1 and r.request_ended_at is null and a.answer = 'objected' and a.withdrawn_at is null order by a.id`, [from, to],
  );
}

/** Takes some scenarios out into a proposal of their own, so they can be agreed sooner. */
export async function splitProposal(tx: Tx, event: number, actor: Actor, input: { proposal: string; scenarios: string[]; title: string }) {
  const graph = await Graph.load(tx);
  const proposal = await openForEditing(tx, graph, actor, input.proposal);
  const parts = await partsOf(tx, proposal);
  const wanted = unique(input.scenarios.map((s) => graph.find(s, 'scenario').id));
  const moving = parts.filter((p) => wanted.includes(p.scenario_id));
  const staying = parts.filter((p) => !wanted.includes(p.scenario_id));
  if (moving.length !== wanted.length) throw new LoomError(`${proposal.id} does not contain ${wanted.filter((w) => !parts.some((p) => p.scenario_id === w)).join(', ')}.`);
  if (!staying.length) throw new LoomError('Leave at least one scenario in the proposal.');
  const torn = moving.find((p) => p.batch && staying.some((s) => s.batch === p.batch));
  if (torn) throw new LoomError(`${torn.scenario_id} is in batch ${torn.batch} with others that would stay, so they stay together.`);
  const id = await newId(tx, 'proposal');
  await tx.query(
    `insert into proposal (id, title, author_id, drafted_by_agent_id, state, usual_behavior, rationale, rejected_alternatives, accepted_drawbacks, source_base)
     select $2, $3, author_id, drafted_by_agent_id, state, usual_behavior, rationale, rejected_alternatives, accepted_drawbacks, source_base from proposal where id = $1`, [proposal.id, id, input.title],
  );
  await tx.query('update proposal_change set proposal_id = $1, revised_in = 1 where id = any($2)', [id, moving.flatMap((p) => p.changes.map((c) => c.id))]);
  // What was found and said about them goes along.
  await tx.query("update finding set proposal_id = $3, dismissed_revision = case when state = 'dismissed' then 1 end where proposal_id = $1 and scenario_id = any($2)", [proposal.id, wanted, id]);
  await tx.query('update message set proposal_id = $3 where proposal_id = $1 and (scenario_id = any($2) or finding_id in (select id from finding where proposal_id = $3))', [proposal.id, wanted, id]);
  await revise(tx, proposal.id);
  await afterEdit(tx, event, proposal.id);
  await afterEdit(tx, event, id);
  await keepSayIn(tx, proposal.id, id);
  if (proposal.state === 'open') {
    const after = await Graph.load(tx);
    const seen = await examine(tx, after, await loadProposal(tx, after, id));
    const [against, others] = [seen.approvals.filter((a) => a.answer === 'objected'), seen.approvals.filter((a) => a.answer !== 'objected')];
    await notify(tx, event, others.map((a) => a.person.id), id, `It was split off from ${proposal.id}, and waits for your approval.`);
    await notify(tx, event, against.map((a) => a.person.id), id, `It was split off from ${proposal.id}. Your objection holds here too, until you take it back.`);
  }
  return { split_off: await summary(tx, id), left: await summary(tx, proposal.id) };
}

/** The last approval, or a person removing the last problem, turns an open proposal into a decision. */
export async function agreeWhereReady(tx: Tx, event: number) {
  const open = await rows<{ id: string }>(
    tx,
    `select id from proposal p where state = 'open' and exists (
       select from approval a join approver r on r.id = a.approver_id where r.proposal_id = p.id and a.proposal_revision = p.revision and a.answer = 'approved') order by event_id`,
  );
  let graph = await Graph.load(tx);
  for (const { id } of open) {
    const proposal = await loadProposal(tx, graph, id);
    if (proposal.state !== 'open') continue;
    // Most still miss an approval, which is quick to see. Only the others are examined.
    const approvers = await approversOf(tx, graph, proposal, await partsOf(tx, proposal), await changesIn(tx, graph, id));
    const answers = await answersTo(tx, id);
    if (![...approvers.needed.keys()].every((p) => stand(approvers, answers, proposal.revision, p).answer === 'approved')) continue;
    const seen = await examine(tx, graph, proposal);
    if (!seen.can_be_agreed) continue;
    await applyAgreement(tx, event, graph, proposal, seen.parts, seen.changes);
    graph = await Graph.load(tx);
    await notify(tx, event, [...seen.approvals.map((a) => a.person.id), ...seen.notified.map((n) => n.person.id), proposal.author_id], id, 'It is agreed.');
    if (proposal.kind !== 'withdraw') await tellStakeholders(tx, event, graph, id, proposal.kind === 'existing' ? `${id} answers it, and it works this way already.` : `It was agreed in ${id}, and waits to be delivered.`);
  }
}
