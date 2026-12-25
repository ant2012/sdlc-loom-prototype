import { idsIn } from '../ui/lib/copy.ts';
import { each, LoomError, once, refusedForAgents, row, rows, rowsOf, type Actor, type Tx } from './db.ts';
import { Graph, PAGE, unique, type Brief, type Item, type Page } from './graph.ts';
import { deliveryOf, unprovenAnswers } from './delivery.ts';
import { notify } from './people.ts';
import { loadFlow, type Branch, type Next, type Step } from './steps.ts';

/** Someone thinks the software should not do this. */
export type Mark = { id: number; why: string; agent: string | null; acts_for: string };

export type Statement = {
  id: number; key: string; condition: string; result: string; proof: string; manual: boolean; recheck: string; product_id: string | null; expected_by: Date | null;
  wrong: Mark[];
  /** Where a variation leaves the steps. */
  branch?: Branch;
};

export type Content = {
  id: number; scenario_id: string; proposal_id: string; based_on: number | null; title: string; situation: string;
  state: string; number: number | null;
  statements: Statement[];
  processes: string[]; modules: string[]; teams: string[]; refers_to: string[];
  steps: Step[]; next: Next[];
};

type Evidence = {
  id: number; statement_id: number; module_id: string | null; kind: string; reference: string; result: string; observed: string;
  seen_on: string; for_item: string | null; event_id: number; agent: string | null; acts_for: string; at: Date;
};

export type EvidenceLevel = 'none' | 'from_source' | 'full' | 'outdated' | 'contradicted';

/** The product that a statement is about, if it is only one. On the outcome, it holds for the whole scenario. */
export const onlyFor = (c: Content, s: Statement) => s.product_id ?? c.statements[0]?.product_id ?? null;

/** What belongs to a version, without its state. */
type Inside = Pick<Content, 'statements' | 'processes' | 'modules' | 'teams' | 'refers_to' | 'steps' | 'next'>;

export async function contents(tx: Tx, where: string, values: unknown[]): Promise<Content[]> {
  return withInside(tx, await rows(tx, where, values));
}

export async function withInside(tx: Tx, versions: any[]): Promise<Content[]> {
  if (!versions.length) return [];
  const inside = await once(tx, 'inside', versions.map((v) => v.id as number), (ids) => loadInside(tx, ids));
  return versions.map((v) => ({ ...v, ...inside.get(v.id)! }));
}

async function loadInside(tx: Tx, ids: number[]): Promise<Map<number, Inside>> {
  const links = await rows(tx, 'select * from version_link where version_id = any($1) order by kind, position, item_id', [ids]);
  const statements = await rows(
    tx,
    `select vs.version_id, vs.key, s.* from version_statement vs join statement s on s.id = vs.statement_id
     where vs.version_id = any($1) order by vs.position`,
    [ids],
  );
  const marks = Map.groupBy(await rows<Mark & { version_id: number; statement_id: number }>(
    tx,
    `select w.*, e.agent, e.acts_for from version_wrong w join event e on e.id = w.event_id where w.version_id = any($1) order by w.id`,
    [ids],
  ), (m) => `${m.version_id} ${m.statement_id}`);
  const linksOf = Map.groupBy(links, (l) => l.version_id);
  const statementsOf = Map.groupBy(statements, (s) => s.version_id);
  const flow = await loadFlow(tx, ids);
  return new Map(ids.map((id) => {
    const linked = (kind: string) => (linksOf.get(id) ?? []).filter((l) => l.kind === kind).map((l) => l.item_id);
    return [id, {
      statements: (statementsOf.get(id) ?? []).map((s) => ({ ...s, wrong: marks.get(`${id} ${s.id}`) ?? [], branch: flow.branches.get(`${id} ${s.id}`) })) as unknown as Statement[],
      processes: linked('process'), modules: linked('module'), teams: linked('team'), refers_to: linked('refers_to'),
      steps: flow.steps.get(id) ?? [], next: flow.next.get(id) ?? [],
    }];
  }));
}

/** The version of each scenario that counts now: in effect, else agreed, else proposed. */
export async function currentContents(tx: Tx, scenarios: string[]): Promise<Content[]> {
  const now = await once(tx, 'now', unique(scenarios), async (ids) => new Map(
    (await rows(tx, 'select * from scenario_now where scenario_id = any($1)', [ids])).map((v) => [v.scenario_id as string, v]),
  ));
  return withInside(tx, [...now.values()].sort((a, b) => a.scenario_id.length - b.scenario_id.length || (a.scenario_id < b.scenario_id ? -1 : 1)));
}

/** Scenarios with any version that is linked to one of these items. Some may no longer be. */
export const scenariosLinkedTo = async (tx: Tx, items: string[], kinds = ['process', 'module', 'team', 'refers_to']) =>
  unique((await rowsOf<{ scenario_id: string; kind: string }>(
    tx, 'item_id', items, 'select distinct v.scenario_id, l.item_id, l.kind from version_link l join version v on v.id = l.version_id where l.item_id = any($1)',
  )).filter((r) => kinds.includes(r.kind)).map((r) => r.scenario_id));

export const versionsOf = (tx: Tx, scenario: string) =>
  contents(tx, 'select * from version_now where scenario_id = $1 order by id', [scenario]);

/** The version a proposal starts from. A change builds on what is agreed last; existing behavior is about what is in effect. */
export const basesOf = (tx: Tx, scenarios: string[], kind: 'existing' | 'change') => rowsOf(
  tx, 'scenario_id', scenarios,
  `select distinct on (scenario_id) * from version_now where scenario_id = any($1) and state in (${kind === 'change' ? "'agreed', 'in_effect'" : "'in_effect'"})
   order by scenario_id, state = 'agreed' desc, id desc`,
).then((versions) => withInside(tx, versions));

export const baseOf = async (tx: Tx, scenario: string, kind: 'existing' | 'change'): Promise<Content | undefined> => (await basesOf(tx, [scenario], kind))[0];

async function evidenceFor(tx: Tx, statementIds: number[]) {
  return (await rowsOf<Evidence>(
    tx, 'statement_id', statementIds,
    `select e.*, v.agent, v.acts_for, v.at from evidence e join event v on v.id = e.event_id
     where statement_id = any($1) order by e.id`,
  )).sort((a, b) => a.id - b.id);
}

/** How often a manual step is checked again, in days. Loom understands "monthly" or "every 2 weeks". */
export function daysBetweenChecks(recheck: string): number | undefined {
  const word = recheck.toLowerCase().match(/\b(daily|weekly|monthly|quarterly|yearly|annually)\b/)?.[1];
  if (word) return { daily: 1, weekly: 7, monthly: 31, quarterly: 92, yearly: 366, annually: 366 }[word];
  const [, n, unit] = recheck.toLowerCase().match(/\bevery (?:(\d+) )?(day|week|month|quarter|year)s?\b/) ?? [];
  return !unit ? undefined : Number(n ?? 1) * { day: 1, week: 7, month: 31, quarter: 92, year: 366 }[unit]!;
}

export type Judgement = {
  level: EvidenceLevel;
  /** Evidence that would count, if the software had not changed since, or the traces had been checked again. */
  outdated: boolean;
  /** Statements that nothing seen shows: missing now, promised for later, or promised and overdue. */
  missing: Statement[]; expected: Statement[]; overdue: Statement[];
  /** Modules with full evidence for everything that is due. */
  verified: Set<string>;
  /** The event of the latest thing seen. */
  last: number;
};

/** What the evidence says about each version. */
export async function judge(tx: Tx, list: Content[]): Promise<Map<number, Judgement>> {
  const ids = list.flatMap((c) => c.statements.map((s) => s.id));
  const evidence = Map.groupBy(await evidenceFor(tx, ids), (e) => e.statement_id);
  const scenarios = unique(list.map((c) => c.scenario_id));
  const modules = unique(list.flatMap((c) => c.modules));
  // The latest version of each module that may affect a scenario. No answer counts as "affected".
  const moduleVersions = Map.groupBy(await rowsOf(tx, 'module_id', modules, 'select id, module_id, name, event_id from module_version where module_id = any($1) order by id'), (m) => m.module_id);
  const spared = new Set(moduleVersions.size ? (await rowsOf(
    tx, 'scenario_id', scenarios, "select module_version_id, scenario_id from module_version_effect where scenario_id = any($1) and answer = 'not_affected'",
  )).map((e) => `${e.scenario_id} ${e.module_version_id}`) : []);
  // Evidence speaks for the processes that shared the scenario when it was recorded. Those that joined later need their own.
  const joined = new Map((await rowsOf(
    tx, 'scenario_id', evidence.size ? scenarios : [],
    `select v.scenario_id, l.item_id, min(v.event_id) as event_id from version v join version_link l on l.version_id = v.id
     where l.kind = 'process' and v.scenario_id = any($1) group by 1, 2`,
  )).map((j) => [`${j.scenario_id} ${j.item_id}`, j.event_id as number]));
  const first = new Map<string, number>();
  for (const [key, event] of joined) {
    const scenario = key.split(' ')[0]!;
    first.set(scenario, Math.min(event, first.get(scenario) ?? Infinity));
  }
  const serves = Map.groupBy(await rowsOf(
    tx, 'from_id', evidence.size ? list.flatMap((c) => c.processes) : [], "select from_id, to_id from link where kind = 'serves' and ended_event is null and from_id = any($1)",
  ), (l) => l.from_id);
  const now = Date.now();

  return new Map(list.map((c) => {
    const changed = new Map<string, { id: number; event_id: number }>();
    for (const m of c.modules) {
      const latest = moduleVersions.get(m)?.findLast((v) => !spared.has(`${c.scenario_id} ${v.id}`));
      if (latest) changed.set(m, latest as any);
    }
    const isCurrent = (e: Evidence, s: Statement) => {
      const days = s.manual && e.kind !== 'source' ? daysBetweenChecks(s.recheck) : undefined;
      if (days && now - e.at.getTime() > days * 86400000) return false;
      if (e.kind === 'trace') return true;
      return (e.module_id ? [e.module_id] : c.modules).every((m) => {
        const latest = changed.get(m);
        if (!latest) return true;
        const seenOn = moduleVersions.get(m)!.find((v) => v.name === e.seen_on);
        return seenOn ? seenOn.id >= latest.id : e.event_id > latest.event_id;
      });
    };
    // Only the latest result counts for each statement, module, place, and kind of proof.
    const latest = new Map<string, { e: Evidence; s: Statement }>();
    for (const s of c.statements) {
      for (const e of evidence.get(s.id) ?? []) latest.set(`${s.id} ${e.module_id} ${e.for_item} ${e.kind === 'source' ? 'source' : 'seen'}`, { e, s });
    }
    const all = [...latest.values()];
    const areas = c.processes.flatMap((process) => {
      const products = (serves.get(process) ?? []).map((l) => l.to_id as string);
      return products.length ? products.map((product) => ({ process, product })) : [{ process, product: '' }];
    });
    const covered = (s: Statement, found: { e: Evidence; s: Statement }[]) => {
      const mine = found.filter((f) => f.s === s).map((f) => f.e);
      const product = onlyFor(c, s);
      const own = product && areas.some((a) => a.product === product) ? areas.filter((a) => a.product === product) : areas;
      return mine.length > 0 && own.every((a) => mine.some((e) => {
        if (e.for_item) return e.for_item === a.process || e.for_item === a.product;
        // What was read in the source is the same for all of them.
        if (e.kind === 'source') return true;
        const since = joined.get(`${c.scenario_id} ${a.process}`) ?? 0;
        return since === first.get(c.scenario_id) || e.event_id >= since;
      }));
    };
    const matching = all.filter((x) => x.e.result === 'matches');
    const today = new Date().setHours(0, 0, 0, 0);
    const judgeWith = (found: typeof all) => {
      const seen = found.filter((x) => x.e.kind !== 'source');
      const unseen = c.statements.filter((s) => !covered(s, seen));
      const full = !unseen.length && c.modules.every((m) => seen.some((x) => x.e.module_id === m));
      return { seen, unseen, level: (full ? 'full' : c.statements.every((s) => covered(s, found)) ? 'from_source' : 'none') as EvidenceLevel };
    };
    const current = judgeWith(matching.filter((x) => isCurrent(x.e, x.s)));
    const ever = judgeWith(matching);
    const expected = current.unseen.filter((s) => s.expected_by && s.expected_by.getTime() >= today);
    const overdue = current.unseen.filter((s) => s.expected_by && s.expected_by.getTime() < today);
    const missing = current.unseen.filter((s) => !s.expected_by);
    const differs = all.filter((x) => x.e.result === 'differs');
    const outdated = current.level !== ever.level || current.unseen.length > ever.unseen.length;
    return [c.id, {
      level: differs.length ? 'contradicted' : outdated ? 'outdated' : current.level, outdated, missing, expected, overdue,
      verified: new Set(missing.length + overdue.length ? [] : c.modules.filter((m) => current.seen.some((x) => x.e.module_id === m) && !differs.some((x) => !x.e.module_id || x.e.module_id === m))),
      last: Math.max(0, ...all.filter((x) => x.e.kind !== 'source').map((x) => x.e.event_id)),
    } satisfies Judgement];
  }));
}

export const evidenceLevels = async (tx: Tx, list: Content[]) => new Map([...await judge(tx, list)].map(([id, j]) => [id, j.level]));

/** With `proposal_id`, it is about the scenario as this proposal would change it. */
export type OpenQuestion = { id: number; about: string; proposal_id: string | null; body: string; asked_to: string | null; agent: string | null; acts_for: string };

/** A conversation belongs to a proposal, or to its version of a scenario. It ends with the proposal, so only those of open ones count. */
const live = "exists (select from proposal p where p.id = coalesce(m.proposal_id, m.about) and p.state in ('draft', 'open'))";

export async function openQuestions(tx: Tx, about?: string[]): Promise<OpenQuestion[]> {
  const sql = `select m.id, m.about, m.proposal_id, m.body, m.asked_to, e.agent, e.acts_for from message m join event e on e.id = m.event_id
     where m.kind = 'question' and ${live} and not exists (select from question_closing c where c.question_id = m.id)`;
  if (!about) return rows(tx, `${sql} order by m.id`);
  return (await rowsOf<OpenQuestion>(tx, 'about', about, `${sql} and m.about = any($1)`)).sort((a, b) => a.id - b.id);
}

export type Conversations = { all: number; open: number };
/** With what it touches: one scenario, or everything that the proposal changes. */
type Talk = Conversations & { about: string; proposal_id: string | null; touches: string[] };

/** How many conversations there are about open proposals: one for each question, and one for all opinions together. Those about one version are apart. */
export const talkedAbout = (tx: Tx) => rows<Talk>(
  tx,
  `select t.*, case when t.proposal_id is not null then array[t.about] else array(
       select i.scenario_id from proposal_item i where i.proposal_id = t.about and i.dropped_event is null
       union select c.contract_id from contract_change c where c.proposal_id = t.about) end as touches
   from (select m.about, m.proposal_id, count(*) filter (where m.kind = 'question') + max(case when m.kind = 'opinion' then 1 else 0 end) as "all",
       count(*) filter (where m.kind = 'question' and c.question_id is null) as open
     from message m left join question_closing c on c.question_id = m.id where ${live} group by 1, 2) t`,
);

/** A proposal has those about its versions too. A scenario has those about every open change to it. */
const belongs = (x: { id: string }, t: Talk) => t.about === x.id || t.proposal_id === x.id || t.touches.includes(x.id);

/** Adds the conversations to the lines of a list, where there are any. */
export async function withTalk<T extends { id: string }>(tx: Tx, list: T[], has: (x: T, t: Talk) => boolean = belongs, known?: Talk[]): Promise<(T & { conversations?: Conversations })[]> {
  const talks = known ?? await talkedAbout(tx);
  return list.map((x) => {
    const mine = talks.filter((t) => has(x, t));
    return mine.length ? { ...x, conversations: { all: mine.reduce((n, t) => n + t.all, 0), open: mine.reduce((n, t) => n + t.open, 0) } } : x;
  });
}

/** What was said about a proposal and its versions, or about a scenario when the version that counts now was proposed. Also after the proposal is closed. */
export async function messagesAbout(tx: Tx, graph: Graph, about: string) {
  const list = await rows(
    tx,
    `select m.id, m.about, m.proposal_id, m.kind, m.body, m.reply_to, m.asked_to, e.agent, e.acts_for, e.at, c.how as closed, c.note, x.acts_for as closed_by, x.at as closed_at, ${live} as live
     from message m join event e on e.id = m.event_id left join question_closing c on c.question_id = m.id left join event x on x.id = c.event_id
     where m.proposal_id = $1 or (m.about = $1 and (m.proposal_id is null or m.proposal_id = (select n.proposal_id from scenario_now n where n.scenario_id = $1))) order by m.id`,
    [about],
  );
  return list.map((m) => ({
    id: m.id, kind: m.kind, text: m.body, reply_to: m.reply_to ?? undefined, by: who(graph, m), at: m.at,
    ...(m.proposal_id && { scenario: graph.brief(m.about), proposal: graph.brief(m.proposal_id) }),
    ...(m.acts_for && { person: graph.brief(m.acts_for) }), ...(m.agent && { agent: m.agent }),
    ...(m.asked_to && { asked_to: graph.brief(m.asked_to) }),
    ...(m.kind === 'question' && { state: m.closed ?? (m.live ? 'open' : 'left_open'), note: m.note || undefined }),
    ...(m.closed_by && { closed_by: graph.brief(m.closed_by), closed_at: m.closed_at }),
  }));
}

/** Shows both the agent and who it acts for. */
export function who(graph: Graph, event: { agent: string | null; acts_for: string | null }) {
  if (!event.acts_for) return 'setup';
  const name = graph.item(event.acts_for).name;
  return event.agent ? `${event.agent} (agent) for ${name}` : name;
}

/** Products that these scenarios are about, through their processes or by name. */
export const productsOf = (graph: Graph, list: Content[]) =>
  unique(list.flatMap((c) => [...c.processes.flatMap((p) => graph.from(p, 'serves')), ...c.statements.flatMap((s) => s.product_id ?? [])])).map((id) => graph.brief(id));

export function showContent(graph: Graph, c: Content, evidence?: Evidence[]) {
  return {
    title: c.title,
    situation: c.situation,
    ...(c.steps.length && { steps: c.steps.map((s, i) => ({ step: i + 1, who: s.who, does: s.does, to: s.receiver || undefined, source: s.source || undefined })) }),
    statements: c.statements.map((s) => ({
      key: s.key,
      ...(s.key !== 'outcome' && { when: s.condition }),
      then: s.result,
      ...(s.branch && { place: { at_step: s.branch.at_step, goes: s.branch.goes, back_to: s.branch.back_to ?? undefined } }),
      ...(s.product_id && { only_for: graph.brief(s.product_id) }),
      proof: s.proof || undefined,
      ...(s.wrong.length && { looks_wrong: s.wrong.map((m) => ({ mark: m.id, why: m.why, by: who(graph, m) })) }),
      ...(s.manual && { manual: true, recheck: s.recheck || undefined }),
      ...(s.expected_by && { evidence_expected_by: s.expected_by.toLocaleDateString('sv') }),
      ...(evidence && {
        evidence: evidence.filter((e) => e.statement_id === s.id).map((e) => ({
          kind: e.kind, result: e.result, reference: e.reference, observed: e.observed || undefined, seen_on: e.seen_on,
          ...(e.for_item && { seen_in: graph.brief(e.for_item) }),
          module: e.module_id ? graph.brief(e.module_id) : undefined, by: who(graph, e), at: e.at,
        })),
      }),
    })),
    processes: c.processes.map((id) => graph.brief(id)),
    ...(c.statements.some((s) => s.product_id) && { products: productsOf(graph, [c]) }),
    modules: c.modules.map((id) => graph.brief(id)),
    teams: c.teams.map((id) => graph.brief(id)),
    refers_to: c.refers_to.map((id) => graph.brief(id)),
    ...(c.next.length && { leads_to: c.next.map((n) => ({ ...graph.brief(n.scenario_id), when: n.condition || undefined })) }),
  };
}

export async function showWithEvidence(tx: Tx, graph: Graph, c: Content) {
  const evidence = await evidenceFor(tx, c.statements.map((s) => s.id));
  const checked = await rows(tx, 'select looked_for, finding from version_check where version_id = $1', [c.id]);
  return {
    ...showContent(graph, c, evidence), evidence_level: (await judge(tx, [c])).get(c.id)!.level,
    ...(checked.length && { checked: Object.fromEntries(checked.map((k) => [k.looked_for, k.finding])) }),
  };
}

export async function readScenario(tx: Tx, ref: string) {
  const graph = await Graph.load(tx);
  const { id } = graph.find(ref, 'scenario');
  const versions = await versionsOf(tx, id);
  const now = (await contents(tx, 'select * from scenario_now where scenario_id = $1', [id]))[0];
  if (!now) throw new LoomError(`${id} has no content yet.`);
  const agreed = versions.filter((v) => v.number !== null);
  const decisions = await rows(
    tx,
    `select d.id, d.proposal_id, d.choice, d.why, d.alternatives, d.revisit, dv.number, e.at
     from decision d join decision_version dv on dv.decision_id = d.id join version v on v.id = dv.version_id
     join event e on e.id = d.event_id where v.scenario_id = $1 order by dv.number`,
    [id],
  );
  const open = await rows(
    tx,
    `select p.id, i.action from proposal p join proposal_item i on i.proposal_id = p.id
     where i.scenario_id = $1 and i.dropped_event is null and p.state in ('draft', 'open')`,
    [id],
  );
  const referring = (await currentContents(tx, await scenariosLinkedTo(tx, [id], ['refers_to']))).filter((c) => c.refers_to.includes(id));
  const before = (await currentContents(tx, (await rows<{ scenario_id: string }>(
    tx, 'select distinct v.scenario_id from version_next n join version v on v.id = n.version_id where n.scenario_id = $1', [id],
  )).map((r) => r.scenario_id))).flatMap((c) => c.next.filter((n) => n.scenario_id === id).map((n) => ({ ...graph.brief(c.scenario_id), when: n.condition || undefined })));
  return {
    id,
    state: now.state,
    version: now.number,
    ...(await showWithEvidence(tx, graph, now)),
    delivery: await deliveryOf(tx, graph, versions.filter((v) => ['agreed', 'overtaken', 'switched_off'].includes(v.state))),
    conflicts: (await activeConflicts(tx, graph, [id])).map(({ people, ...c }) => c),
    not_affected_without_evidence: (await unprovenAnswers(tx, [id])).map((a) => ({ change: graph.brief(a.proposal_id), reason: a.reason })),
    tickets: await rows(tx, 'select t.id, t.title, t.url, t.state from ticket t join ticket_reference r on r.ticket_id = t.id where r.item_id = $1 order by t.id', [id]),
    ...(before.length && { comes_after: before }),
    referred_to_by: referring.map((c) => graph.brief(c.scenario_id)),
    open_proposals: await withTalk(tx, open.map((p) => ({ ...graph.brief(p.id), action: p.action })), (p, t) => t.about === p.id || (t.about === id && t.proposal_id === p.id)),
    history: await each(agreed.filter((v) => v.id !== now.id), async (v) => (
      { version: v.number, state: v.state, ...(await showWithEvidence(tx, graph, v)) }
    )),
    decisions,
    messages: await messagesAbout(tx, graph, id),
  };
}

export type ScenarioRow = {
  id: string; title: string; state: string; version: number | null; processes: Brief[]; modules: Brief[];
  evidence_level: EvidenceLevel; open_questions: number; looks_wrong?: { statement: string; why: string }[]; conversations?: Conversations;
  /** The open proposal that this version belongs to, if it does not count yet. */
  only_for?: Brief; proposal?: Brief;
};

export type ScenarioFilter = {
  words?: string; process?: string; product?: string; module?: string; team?: string; concerns?: string; state?: string; looks_wrong?: boolean; skip?: number; limit?: number;
};

/** One line for each scenario, as it counts now. With the state "proposed", one for each version in an open proposal, also of scenarios that are in effect. */
export async function findScenarios(tx: Tx, filter: ScenarioFilter): Promise<Page<ScenarioRow>> {
  const graph = await Graph.load(tx);
  const values: unknown[] = [];
  const value = (v: unknown) => `$${values.push(v)}`;
  const where = [filter.state ? `n.state = ${value(filter.state)}` : "n.state <> 'withdrawn'"];
  const linked = (items: string[]) =>
    where.push(`exists (select from version_link l where l.version_id = n.id and l.kind <> 'refers_to' and l.item_id = any(${value(items)}))`);
  let order = 'length(n.scenario_id), n.scenario_id, n.id';
  if (filter.process) {
    const process = graph.find(filter.process, 'process').id;
    linked([process]);
    // With words, the best match comes first instead.
    if (!filter.words) order = `(select position from version_link l where l.version_id = n.id and l.kind = 'process' and l.item_id = ${value(process)}), ${order}`;
  }
  if (filter.product) linked(graph.to(graph.find(filter.product, 'product').id, 'serves'));
  if (filter.module) linked([graph.find(filter.module, 'module').id]);
  if (filter.team) linked(graph.concerns(graph.find(filter.team, 'team').id));
  if (filter.concerns) linked(graph.concerns(graph.find(filter.concerns, 'person', 'team').id));
  if (filter.looks_wrong) where.push('exists (select from version_wrong w where w.version_id = n.id)');
  const proposed = filter.state === 'proposed';
  let from = `${proposed ? 'version_now' : 'scenario_now'} n`;
  if (filter.words) {
    // Any of the words is enough; scenarios that contain more of them come first.
    from += ` join version_search t on t.version_id = n.id
      cross join (select replace(plainto_tsquery('english', ${value(filter.words)})::text, '&', '|')::tsquery as q) query`;
    const ids = idsIn(filter.words);
    if (ids.length) {
      // An ID comes first, then those that start like it, then texts with the number, unless "SC" was typed.
      const [exact, start] = [value(ids), value(ids.map((id) => `${id}%`))];
      where.push(`(n.scenario_id like any(${start})${/sc/i.test(filter.words) ? '' : ' or t.words @@ q'})`);
      order = `n.scenario_id = any(${exact}) desc, n.scenario_id like any(${start}) desc, length(n.scenario_id), n.scenario_id, n.id`;
    } else {
      where.push('t.words @@ q');
      order = 'ts_rank(t.words, q) desc, n.id';
    }
  }
  const page = await rows<{ id: number; scenario_id: string; total: number }>(
    tx,
    `select n.id, n.scenario_id, count(*) over () as total from ${from} where ${where.join(' and ')} order by ${order}
     limit ${value(filter.limit ?? PAGE)} offset ${value(filter.skip ?? 0)}`,
    values,
  );
  const read = proposed ? await contents(tx, 'select * from version_now where id = any($1)', [page.map((p) => p.id)]) : await currentContents(tx, page.map((p) => p.scenario_id));
  const content = new Map(read.map((c) => [c.id, c]));
  const list = page.map((p) => content.get(p.id)!);
  const levels = await evidenceLevels(tx, list);
  const questions = await openQuestions(tx, page.map((p) => p.scenario_id));
  return {
    total: page[0]?.total ?? 0,
    found: await withTalk(tx, list.map((c) => ({
      id: c.scenario_id, title: c.title, state: c.state, version: c.number,
      processes: c.processes.map((p) => graph.brief(p)), modules: c.modules.map((m) => graph.brief(m)),
      evidence_level: levels.get(c.id)!, open_questions: questions.filter((q) => q.about === c.scenario_id && q.proposal_id === c.proposal_id).length,
      ...(c.statements.some((s) => s.wrong.length) && {
        looks_wrong: c.statements.flatMap((s) => s.wrong.map((m) => ({ statement: s.key, why: m.why }))),
      }),
      ...(c.statements[0]?.product_id && { only_for: graph.brief(c.statements[0].product_id) }),
      ...(c.state === 'proposed' && { proposal: graph.brief(c.proposal_id) }),
    })), proposed ? (s, t) => t.about === s.id && t.proposal_id === s.proposal?.id : undefined),
  };
}

/** The processes and modules in an item. Their scenarios are its scenarios. */
function partsIn(graph: Graph, { id, kind }: Item): string[] {
  switch (kind) {
    case 'process': case 'module': return [id];
    case 'product': return graph.to(id, 'serves');
    case 'system': return graph.from(id, 'consists_of');
    case 'domain': return unique(graph.from(id, 'parent_of').flatMap((i) => partsIn(graph, graph.item(i))));
    default: return [];
  }
}

/** Adds the conversations about open changes to each item or to anything in it: scenarios of its processes or modules, and contracts. Each counts once. */
export async function withTalkInside<T extends { id: string }>(tx: Tx, graph: Graph, list: T[]) {
  const talks = await talkedAbout(tx);
  const linked = await rows<{ item_id: string; scenario_id: string }>(
    tx,
    `select l.item_id, n.scenario_id from scenario_now n join version_link l on l.version_id = n.id and l.kind in ('process', 'module')
     where n.scenario_id = any($1) and n.state not in ('withdrawn', 'retired')`, [unique(talks.flatMap((t) => t.touches))],
  );
  const inside = new Map(list.map(({ id }) => {
    const parts = new Set(partsIn(graph, graph.item(id)));
    return [id, new Set([id, ...[...parts].flatMap((p) => graph.from(p, 'exposes')), ...linked.filter((l) => parts.has(l.item_id)).map((l) => l.scenario_id)])];
  }));
  return withTalk(tx, list, (x, t) => t.about === x.id || t.proposal_id === x.id || t.touches.some((i) => inside.get(x.id)!.has(i)), talks);
}

export type Coverage = { approved: number; waiting_for_approval: number; not_covered: number; looks_wrong: number };

/** How many scenarios describe each process, product, system, or module. */
export async function coverageOf(tx: Tx, graph: Graph, items: Item[]) {
  const parts = new Map(items.filter((i) => ['process', 'module', 'product', 'system'].includes(i.kind)).map((i) => [i.id, partsIn(graph, i)]));
  const result = new Map<string, Coverage>();
  if (!parts.size) return result;
  const linked = await rows<{ item_id: string; scenario_id: string; state: string; wrong: number }>(
    tx,
    `select l.item_id, n.scenario_id, n.state, (select count(*) from version_wrong w where w.version_id = n.id) as wrong from version_link l join scenario_now n on n.id = l.version_id
     where l.item_id = any($1) and l.kind in ('process', 'module') and n.state not in ('withdrawn', 'retired')`,
    [unique([...parts.values()].flat())],
  );
  const byPart = Map.groupBy(linked, (l) => l.item_id);
  const gaps = await rows<{ item_id: string; n: number }>(
    tx, 'select item_id, count(*) as n from uncovered_part where item_id = any($1) group by 1', [unique([...parts.entries()].flat(2))],
  );
  for (const [id, own] of parts) {
    const mine = [...new Map(own.flatMap((p) => byPart.get(p) ?? []).map((l) => [l.scenario_id, l])).values()];
    const waiting = mine.filter((l) => l.state === 'proposed').length;
    result.set(id, { approved: mine.length - waiting, waiting_for_approval: waiting,
      // Gaps noted on a module or process count for its system or products too.
      not_covered: gaps.filter((g) => g.item_id === id || own.includes(g.item_id)).reduce((n, g) => n + g.n, 0), looks_wrong: mine.reduce((n, l) => n + l.wrong, 0),
    });
  }
  return result;
}

export async function markAsWrong(tx: Tx, event: number, content: Content, key: string, why: string) {
  const statement = content.statements.find((s) => s.key.toLowerCase() === key.toLowerCase());
  if (!statement) {
    throw new LoomError(`${content.scenario_id} has no statement "${key}". It has: ${content.statements.map((s) => s.key).join(', ')}.`);
  }
  // A revision repeats its marks. One is enough, and one that a person has closed does not come back with the same words. One that its author took back does.
  const known = await row(
    tx,
    `select m.id from looks_wrong m join statement s on s.id = m.statement_id
     where m.scenario_id = $1 and s.condition = $2 and s.result = $3 and m.why = $4
       and not exists (select from looks_wrong_closing c join event e on e.id = c.event_id where c.mark_id = m.id and e.agent is not null)`,
    [content.scenario_id, statement.condition, statement.result, why],
  );
  if (!known) {
    await tx.query('insert into looks_wrong (scenario_id, statement_id, why, event_id) values ($1, $2, $3, $4)', [content.scenario_id, statement.id, why, event]);
  }
}

/** The version proposed there, or the one that counts now. */
export async function contentOf(tx: Tx, graph: Graph, scenario: string, proposal?: string) {
  const { id } = graph.find(scenario, 'scenario');
  const [content] = proposal
    ? await contents(tx, 'select * from version_now where scenario_id = $1 and proposal_id = $2 order by id desc limit 1', [id, graph.find(proposal, 'proposal').id])
    : await contents(tx, 'select * from scenario_now where scenario_id = $1', [id]);
  if (!content) throw new LoomError(`${id} has no version there.`);
  return content;
}

/** An author can reword or take back a mark as long as nobody has agreed to the statement. After that, only a person decides. */
export async function takeBackMarks(tx: Tx, event: number, actor: Actor, content: Content, statement: Statement, keep: string) {
  const agreed = (await versionsOf(tx, content.scenario_id)).filter((v) => v.number !== null)
    .some((v) => v.statements.some((s) => s.condition === statement.condition && s.result === statement.result));
  const old = statement.wrong.filter((m) => m.why !== keep);
  const others = old.filter((m) => agreed || m.acts_for !== actor.actsFor);
  if (!keep && others.length) {
    throw new LoomError(`The mark on "${statement.key}" stays: ${agreed ? 'the statement was agreed with it' : 'someone else made it'}. A person can say that it is meant to be so.`);
  }
  for (const m of old.filter((o) => !others.includes(o))) {
    await tx.query('insert into looks_wrong_closing values ($1, $2, $3)', [m.id, keep ? 'Reworded by its author' : 'Taken back by its author', event]);
  }
}

export async function closeMark(tx: Tx, event: number, actor: Actor, input: { mark: number; note: string }) {
  refusedForAgents(actor, 'decide that something only looks wrong');
  const open = await row(tx, 'select id from looks_wrong m where id = $1 and not exists (select from looks_wrong_closing c where c.mark_id = m.id)', [input.mark]);
  if (!open) throw new LoomError(`There is no open mark ${input.mark}.`);
  await tx.query('insert into looks_wrong_closing values ($1, $2, $3)', [input.mark, input.note, event]);
  return { mark: input.mark, closed: true };
}

export type EvidenceInput = {
  statement: string; module?: string; kind: 'source' | 'test' | 'run' | 'trace'; reference: string;
  result: 'matches' | 'differs' | 'cannot_tell'; observed?: string; seen_on: string; seen_in?: string;
  /** Taken over from before. It keeps who found it and when. */
  found_by?: number;
};

/** With `again`, someone looked a second time, so a note of their own counts even if the link is known. */
export async function addEvidence(tx: Tx, event: number, graph: Graph, content: Content, list: EvidenceInput[], again = false) {
  for (const e of list) {
    const statement = content.statements.find((s) => s.key.toLowerCase() === e.statement.toLowerCase());
    if (!statement) {
      throw new LoomError(`${content.scenario_id} has no statement "${e.statement}". It has: ${content.statements.map((s) => s.key).join(', ')}.`);
    }
    const module = e.module ? graph.find(e.module, 'module').id : content.modules.length === 1 ? content.modules[0] : null;
    if (module && !content.modules.includes(module)) {
      throw new LoomError(`${content.scenario_id} is not delivered by ${module}. Add the module to the scenario first.`);
    }
    if (!module && e.kind !== 'source' && !statement.manual && content.modules.length) {
      throw new LoomError(`Say which module the evidence for "${e.statement}" comes from.`);
    }
    const seenIn = e.seen_in ? graph.find(e.seen_in, 'process', 'product').id : null;
    // A revision repeats its sources; the same one is stored once.
    const known = await row(
      tx,
      `select id from evidence where statement_id = $1 and kind = 'source' and $2 = 'source' and reference = $3
       and result = $4 and seen_on = $5 and for_item is not distinct from $6 and ($7 = '' or observed = $7)`,
      [statement.id, e.kind, e.reference, e.result, e.seen_on, seenIn, again ? e.observed ?? '' : ''],
    );
    if (known) continue;
    await tx.query(
      `insert into evidence (statement_id, module_id, kind, reference, result, observed, seen_on, event_id, for_item)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [statement.id, module, e.kind, e.reference, e.result, e.observed ?? '', e.seen_on, e.found_by ?? event, seenIn],
    );
  }
  if (!list.some((e) => e.result === 'differs') || !['agreed', 'in_effect', 'overtaken'].includes(content.state)) return;
  // A scenario that was said not to be affected by a change, and now is not true any more: the two contradict each other.
  const answers = (await unprovenAnswers(tx, [content.scenario_id])).filter((a) => a.built);
  const changed = (await contents(tx, "select * from version_now where proposal_id = any($1) and state in ('agreed', 'in_effect', 'overtaken')", [answers.map((a) => a.proposal_id)]))
    .filter((c) => content.refers_to.includes(c.scenario_id) || c.modules.some((m) => content.modules.includes(m)));
  for (const other of changed) await addConflict(tx, event, graph, content, other, `${content.scenario_id} was said not to be affected by ${other.proposal_id}, but the evidence now differs.`);
  if (!changed.length) {
    await notify(tx, event, peopleBehind(graph, content), content.scenario_id, 'What the software or the work does no longer matches it. Correct that, or propose to change the scenario.');
  }
}

/** Everyone who approves a scenario: its product owners, and the leads of the teams that deliver it. */
export const peopleBehind = (graph: Graph, c: Content) => unique([
  ...graph.owners(c.scenario_id), ...c.processes.flatMap((p) => [p, ...graph.from(p, 'serves')]).flatMap((i) => graph.owners(i)),
  ...unique([...c.modules.flatMap((m) => graph.teamsBehind(m)), ...c.teams]).flatMap((t) => graph.leadsOf(t).map((l) => l.approves)),
]);

async function addConflict(tx: Tx, event: number, graph: Graph, one: Content, other: Content, why: string) {
  const pair = [one.id, other.id].sort((a, b) => a - b);
  if (await row(tx, 'select from conflict where version_a = $1 and version_b = $2', pair)) return;
  await tx.query('insert into conflict (version_a, version_b, why, event_id) values ($1, $2, $3, $4)', [...pair, why, event]);
  await notify(tx, event, unique([...peopleBehind(graph, one), ...peopleBehind(graph, other)]), one.scenario_id, `It is in conflict with ${other.scenario_id} "${other.title}": ${why}`);
}

export async function reportConflict(tx: Tx, event: number, input: { scenario: string; other: string; why: string }) {
  const graph = await Graph.load(tx);
  const one = await contentOf(tx, graph, input.scenario);
  const other = await contentOf(tx, graph, input.other);
  if (one.scenario_id === other.scenario_id) throw new LoomError('A conflict is between two scenarios.');
  await addConflict(tx, event, graph, one, other, input.why);
  return { conflict_between: [graph.brief(one.scenario_id), graph.brief(other.scenario_id)] };
}

/** Conflicts end when either scenario changes, or a person finds that there is none. */
export async function activeConflicts(tx: Tx, graph: Graph, scenarios?: string[]) {
  const open = await rows(
    tx,
    `select c.id, c.why, a.id as a, b.id as b from conflict c join version_now a on a.id = c.version_a join version_now b on b.id = c.version_b
     where c.ended_event is null and a.state in ('agreed', 'in_effect', 'overtaken') and b.state in ('agreed', 'in_effect', 'overtaken')
       and ($1::text[] is null or a.scenario_id = any($1) or b.scenario_id = any($1)) order by c.id`, [scenarios ?? null],
  );
  const versions = await contents(tx, 'select * from version_now where id = any($1)', [open.flatMap((c) => [c.a, c.b])]);
  return open.map((c) => {
    const pair = [c.a, c.b].map((id) => versions.find((v) => v.id === id)!);
    return { id: c.id as number, between: pair.map((v) => graph.brief(v.scenario_id)), why: c.why as string, people: unique(pair.flatMap((v) => peopleBehind(graph, v))) };
  });
}

export async function closeConflict(tx: Tx, event: number, actor: Actor, input: { conflict: number; note: string }) {
  refusedForAgents(actor, 'decide that two scenarios are not in conflict');
  const conflict = (await activeConflicts(tx, await Graph.load(tx))).find((c) => c.id === input.conflict);
  if (!conflict) throw new LoomError(`There is no open conflict ${input.conflict}.`);
  if (!conflict.people.includes(actor.actsFor)) throw new LoomError('Only the product owners and team leads of the two scenarios can decide this.');
  await tx.query('update conflict set ended_event = $2, note = $3 where id = $1', [input.conflict, event, input.note]);
  return { conflict: input.conflict, closed: true };
}
