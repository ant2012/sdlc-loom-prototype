import { idsIn } from '../ui/lib/copy.ts';
import { deleteDraft, each, LoomError, once, refusedForAgents, row, rows, rowsOf, type Actor, type Tx } from './db.ts';
import { Graph, PAGE, unique, type Brief, type Item, type Page } from './graph.ts';
import { deliveryOf, unprovenAnswers } from './delivery.ts';
import { notify } from './people.ts';

/** Someone thinks the software should not do this. */
export type Mark = { id: number; why: string; agent: string | null; acts_for: string };

/** What would show that an outcome is true. */
export type Proof = { id: number; outcome_id: number; what: string; how: string; recheck_days: number | null; due_days: number | null };

/** An outcome of a version. The main one has the key "outcome" and no condition; the variations are "V1", "V2", and so on. */
export type Statement = {
  id: number; key: string; number: number; condition: string; result: string;
  proofs: Proof[];
  /** The products a variation is limited to. */
  only_for: string[];
  wrong: Mark[];
  /** The point where a variation leaves the normal way. Null if it can happen at any time, and for the main outcome. */
  position: number | null;
  /** Whether the expected outcome no longer happens. Null for the main outcome. */
  ends_here: boolean | null;
  /** The scenarios that can come next. */
  next: string[];
};

export type Content = {
  id: number; scenario_id: string; proposal_id: string; change_id: number; behavior: Behavior; based_on: number | null; rebased: boolean;
  title: string; situation: string; state: string; number: number | null;
  statements: Statement[];
  /** The processes that expect it, and for which of their products. */
  processes: string[]; products: string[]; applies: { process: string; product: string }[];
  /** Business ops teams that have to do something for it. It follows from proofs of work done by people. */
  modules: string[]; teams: string[]; refers_to: string[];
};

/** The states of versions that people have agreed to and that nothing has replaced. */
export const counting = ['in_effect', 'partly_in_effect', 'agreed', 'switched_off'];
export const inEffect = ['in_effect', 'partly_in_effect'];

type Evidence = {
  id: number; statement_id: number; proof_id: number; process: string; audience_id: string; product: string; everyone: boolean; module_id: string | null; version: string | null; module_version_id: number | null;
  matches: boolean; with_stand_in: boolean; reference: string; observed: string; observed_at: Date; outdated_by: string | null; conflicts_with: string | null;
  event_id: number; agent: string | null; acts_for: string; at: Date;
};
type Source = {
  id: number; statement_id: number; module_id: string | null; reference: string; observed: string; seen_on: string; outdated_by: string | null; event_id: number; agent: string | null; acts_for: string; at: Date;
};

export type EvidenceLevel = 'none' | 'from_source' | 'stand_in' | 'due_later' | 'full' | 'outdated' | 'contradicted';

/** How people name an outcome of a version. */
export const nameOf = (number: number) => (number ? `V${number}` : 'outcome');

/** What belongs to a version, without its state. */
type Inside = Pick<Content, 'statements' | 'processes' | 'products' | 'applies' | 'modules' | 'teams' | 'refers_to'>;

export async function contents(tx: Tx, where: string, values: unknown[]): Promise<Content[]> {
  return withInside(tx, await rows(tx, where, values));
}

export async function withInside(tx: Tx, versions: any[]): Promise<Content[]> {
  if (!versions.length) return [];
  const inside = await once(tx, 'inside', versions.map((v) => v.id as number), (ids) => loadInside(tx, ids));
  return versions.map((v) => ({ ...v, ...inside.get(v.id)! }));
}

export const loadProofs = (tx: Tx, outcomes: number[]) => rows<Proof>(
  tx, `select id, outcome_id, what_proves_it as what, how_obtained as how, (extract(epoch from recheck_every) / 86400)::int as recheck_days, (extract(epoch from due_after_start) / 86400)::int as due_days
       from proof where outcome_id = any($1) order by id`, [outcomes],
);

async function loadInside(tx: Tx, ids: number[]): Promise<Map<number, Inside>> {
  const links = await rows(tx, 'select * from version_link where version_id = any($1) order by kind, position nulls last, length(item_id), item_id', [ids]);
  const applies = Map.groupBy(await rows<{ version_id: number; process: string; product: string }>(
    tx, 'select version_id, business_process_id as process, product_id as product from version_product where version_id = any($1) order by length(product_id), product_id', [ids],
  ), (a) => a.version_id);
  const statements = await rows(
    tx,
    `select o.scenario_version_id as version_id, o.number, o.position, o.ends_here, s.id, coalesce(s.situation, '') as condition, s.expected_outcome as result,
       array(select p.product_id from outcome_product p where p.outcome_id = s.id order by p.product_id) as only_for,
       array(select n.next_scenario_id from outcome_next n where n.scenario_version_id = o.scenario_version_id and n.outcome_id = o.outcome_id order by length(n.next_scenario_id), n.next_scenario_id) as next
     from version_outcome o join outcome s on s.id = o.outcome_id where o.scenario_version_id = any($1) order by o.number`,
    [ids],
  );
  const proofs = Map.groupBy(await loadProofs(tx, unique(statements.map((s) => s.id))), (p) => p.outcome_id);
  const marks = Map.groupBy(await rows<Mark & { version_id: number; outcome_id: number }>(
    tx, `select w.*, e.agent, e.acts_for from version_wrong w join event_by e on e.id = w.event_id where w.version_id = any($1) order by w.id`, [ids],
  ), (m) => `${m.version_id} ${m.outcome_id}`);
  const linksOf = Map.groupBy(links, (l) => l.version_id);
  const statementsOf = Map.groupBy(statements, (s) => s.version_id);
  return new Map(ids.map((id) => {
    const linked = (kind: string) => (linksOf.get(id) ?? []).filter((l) => l.kind === kind).map((l) => l.item_id as string);
    const mine = applies.get(id) ?? [];
    return [id, {
      statements: (statementsOf.get(id) ?? []).map(({ version_id: _, ...s }) => ({
        ...s, key: nameOf(s.number), proofs: proofs.get(s.id) ?? [], wrong: marks.get(`${id} ${s.id}`) ?? [],
      })) as unknown as Statement[],
      processes: linked('process'), products: unique(mine.map((a) => a.product)), applies: mine.map(({ process, product }) => ({ process, product })),
      modules: linked('module'), teams: linked('team'), refers_to: linked('refers_to'),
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
export const scenariosLinkedTo = async (tx: Tx, items: string[], kinds = ['process', 'module', 'team', 'refers_to']) => {
  const found = await rowsOf<{ scenario_id: string; item_id: string; kind: string }>(tx, 'item_id', items, `
    select scenario_id, business_process_id as item_id, 'process' as kind from process_scenario where business_process_id = any($1)
    union select scenario_id, business_process_id, 'process' from proposal_change where kind = 'join' and business_process_id = any($1)
    union select coalesce(v.scenario_id, c.scenario_id), m.module_id, 'module' from proposal_change_module m join proposal_change c on c.id = m.proposal_change_id
      left join scenario_version v on v.id = c.scenario_version_id where m.module_id = any($1)
    union select v.scenario_id, d.depends_on_scenario_id, 'refers_to' from scenario_dependency d join scenario_version v on v.id = d.scenario_version_id where d.depends_on_scenario_id = any($1)
    union select s.scenario_id, r.team_id, 'team' from process_responsibility r join process_scenario s on s.business_process_id = r.business_process_id where r.kind = 'delivers' and r.team_id = any($1)`);
  return unique(found.filter((r) => kinds.includes(r.kind)).map((r) => r.scenario_id));
};

export const versionsOf = (tx: Tx, scenario: string) =>
  contents(tx, 'select * from version_now where scenario_id = $1 order by id', [scenario]);

export type Behavior = 'existing' | 'changed';

/** The version a new one starts from. A change builds on what is agreed last; existing behavior is about what is in effect. */
export const basesOf = (tx: Tx, scenarios: string[], behavior: Behavior) => rowsOf(
  tx, 'scenario_id', scenarios,
  `select distinct on (scenario_id) * from version_now where scenario_id = any($1) and state in (${(behavior === 'changed' ? counting : inEffect).map((s) => `'${s}'`)})
   order by scenario_id, ${behavior === 'changed' ? '' : "state = 'in_effect' desc, "}number desc`,
).then((versions) => withInside(tx, versions));

export const baseOf = async (tx: Tx, scenario: string, behavior: Behavior): Promise<Content | undefined> => (await basesOf(tx, [scenario], behavior))[0];

const evidenceFor = async (tx: Tx, outcomes: number[]) => (await rowsOf<Evidence>(
  tx, 'statement_id', outcomes,
  `select f.outcome_id as statement_id, e.id, e.proof_id, e.business_process_id as process, e.audience_id, a.product_id as product, a.is_everyone as everyone,
     m.module_id, m.name as version, m.id as module_version_id, e.matches, e.with_stand_in, e.where_observed as reference, e.observed, e.observed_at, o.name as outdated_by, e.conflicts_with_scenario_id as conflicts_with,
     e.event_id, v.agent, v.acts_for, v.at
   from evidence e join proof f on f.id = e.proof_id join audience a on a.id = e.audience_id join event_by v on v.id = e.event_id
   left join module_version m on m.id = e.module_version_id left join module_version o on o.id = e.outdated_by_id
   where f.outcome_id = any($1) order by e.id`,
)).sort((a, b) => a.id - b.id);

const sourcesFor = async (tx: Tx, outcomes: number[]) => (await rowsOf<Source>(
  tx, 'statement_id', outcomes,
  `select s.outcome_id as statement_id, s.id, coalesce(m.module_id, s.other_module_id) as module_id, s.where_read as reference, s.note as observed, coalesce(m.name, s.other_version) as seen_on,
     (select n.name from module_version n where n.module_id = m.module_id and n.id > m.id and n.released_at is not null order by n.id limit 1) as outdated_by, s.event_id, v.agent, v.acts_for, v.at
   from outcome_source s join event_by v on v.id = s.event_id left join module_version m on m.id = s.module_version_id where s.outcome_id = any($1) order by s.id`,
)).sort((a, b) => a.id - b.id);

const DAY = 86400000;
const units = { day: 1, week: 7, month: 30, quarter: 91, year: 365 };

/** Days in "daily", "monthly", "every 2 weeks", or "30 days". */
export function daysIn(text: string): number {
  const word = text.toLowerCase().match(/\b(daily|weekly|monthly|quarterly|yearly|annually)\b/)?.[1];
  if (word) return { daily: 1, weekly: 7, monthly: 30, quarterly: 91, yearly: 365, annually: 365 }[word]!;
  const [, n, unit] = text.toLowerCase().match(/\b(?:every )?(?:(\d+) )?(day|week|month|quarter|year)s?\b/) ?? [];
  if (!unit || n === '0') throw new LoomError(`"${text}" is not a length of time. Say "monthly", "every 2 weeks", or "30 days".`);
  return Number(n ?? 1) * units[unit as keyof typeof units];
}

export type Judgement = {
  level: EvidenceLevel;
  /** Evidence that would count, if the software had not changed since, or the traces had been checked again. */
  outdated: boolean;
  /** Outcomes that no evidence shows: missing now, expected after the start, or expected and overdue. */
  missing: Statement[]; expected: (Statement & { by?: Date })[]; overdue: (Statement & { by?: Date })[];
  /** Outcomes with no proof, that the version before had already. They hold up no delivery. */
  without_proof: Statement[];
  /** Outcomes that are missing on the real systems, and were seen only with a stand-in. */
  stand_in: Statement[];
  /** Processes, products, and modules in which nothing was seen. */
  not_seen_in: string[];
  verified: Set<string>;
  /** The latest evidence does not match, and names no other scenario. */
  drift: boolean;
  /** It names scenarios that ask for something else. */
  conflicts: { with: string; why: string; id: number }[];
  /** The event of the latest thing seen. */
  last: number;
};

/** What the evidence says about each version. What was only read in the source is no evidence. */
export async function judge(tx: Tx, list: Content[]): Promise<Map<number, Judgement>> {
  const ids = list.flatMap((c) => c.statements.map((s) => s.id));
  const evidence = Map.groupBy(await evidenceFor(tx, ids), (e) => e.proof_id);
  const sources = Map.groupBy(await sourcesFor(tx, ids), (s) => s.statement_id);
  const started = new Map((await rowsOf<{ id: number; at: Date }>(
    tx, 'id', list.map((c) => c.id), 'select scenario_version_id as id, min(started_at) as at from in_effect where scenario_version_id = any($1) group by 1',
  )).map((s) => [s.id, s.at.getTime()]));
  const kept = new Set((await rowsOf<{ version: number; outcome: number }>(
    tx, 'version', list.map((c) => c.id),
    `select v.id as version, o.outcome_id as outcome from scenario_version v join version_outcome o on o.scenario_version_id = v.previous_version_id where v.id = any($1)`,
  )).map((k) => `${k.version} ${k.outcome}`));
  const now = Date.now();

  return new Map(list.map((c) => {
    const all = c.statements.flatMap((s) => s.proofs.flatMap((p) => {
      // The latest one counts for each proof, process, audience, and module. A stand-in never replaces what was seen on the real systems.
      const latest = new Map<string, Evidence>();
      for (const e of evidence.get(p.id) ?? []) latest.set(`${e.process} ${e.audience_id} ${e.module_id}${e.with_stand_in ? ' stand-in' : ''}`, e);
      return [...latest].map(([key, e]) => ({ s, p, e, real: latest.get(key.replace(' stand-in', '')) }));
    }));
    const isCurrent = ({ p, e }: (typeof all)[number]) => !e.outdated_by && !(p.recheck_days && now - e.observed_at.getTime() > p.recheck_days * DAY);
    const judgeWith = (found: typeof all) => {
      const unseen = c.statements.filter((s) => !s.proofs.length || s.proofs.some((p) => !found.some((x) => x.p.id === p.id)));
      const not_seen_in = [
        ...c.processes.filter((x) => !found.some((f) => f.e.process === x)), ...c.products.filter((x) => !found.some((f) => f.e.product === x)),
        ...c.modules.filter((x) => !found.some((f) => f.e.module_id === x)),
      ];
      return { found, unseen, not_seen_in, full: !unseen.length && !not_seen_in.length };
    };
    const matching = all.filter((x) => x.e.matches && !x.e.with_stand_in);
    const current = judgeWith(matching.filter(isCurrent));
    const ever = judgeWith(matching);
    const withStandIns = judgeWith(all.filter((x) => x.e.matches && isCurrent(x)));
    const start = started.get(c.id);
    const expected: Judgement['expected'] = [], overdue: Judgement['overdue'] = [], missing: Statement[] = [], without_proof: Statement[] = [];
    for (const s of current.unseen) {
      const open = s.proofs.filter((p) => !current.found.some((x) => x.p.id === p.id));
      if (!s.proofs.length && kept.has(`${c.id} ${s.id}`)) without_proof.push(s);
      else if (!open.length || open.some((p) => !p.due_days)) missing.push(s);
      else {
        const by = start === undefined ? undefined : new Date(start + Math.min(...open.map((p) => p.due_days!)) * DAY);
        (by && by.getTime() < now ? overdue : expected).push({ ...s, by });
      }
    }
    const differs = all.filter((x) => !x.e.matches && isCurrent(x) && !(x.e.with_stand_in && x.real && isCurrent({ ...x, e: x.real })));
    const outdated = !current.full && (ever.full || current.unseen.length > ever.unseen.length || current.not_seen_in.length > ever.not_seen_in.length);
    // All that can be seen right away was seen, and what is left has to be waited for.
    const waits = expected.length + overdue.length > 0 && current.found.length > 0 && !missing.length && !without_proof.length && !current.not_seen_in.length;
    return [c.id, {
      level: differs.length ? 'contradicted' : current.full ? 'full' : outdated ? 'outdated' : waits ? 'due_later' : withStandIns.full ? 'stand_in' : c.statements.every((s) => sources.has(s.id)) ? 'from_source' : 'none',
      outdated, missing, expected, overdue, without_proof, not_seen_in: current.not_seen_in,
      stand_in: current.unseen.filter((s) => !withStandIns.unseen.includes(s)),
      verified: new Set(missing.length + overdue.length ? [] : c.modules.filter((m) => current.found.some((x) => x.e.module_id === m) && !differs.some((x) => !x.e.module_id || x.e.module_id === m))),
      drift: differs.some((x) => !x.e.conflicts_with),
      conflicts: [...new Map(differs.filter((x) => x.e.conflicts_with).map((x) => [x.e.conflicts_with!, { with: x.e.conflicts_with!, why: x.e.observed || x.e.reference, id: x.e.id }])).values()],
      last: Math.max(0, ...all.filter((x) => !x.e.with_stand_in).map((x) => x.e.event_id)),
    } satisfies Judgement];
  }));
}

export const evidenceLevels = async (tx: Tx, list: Content[]) => new Map([...await judge(tx, list)].map(([id, j]) => [id, j.level]));

/** A question that has to be settled before its proposal is agreed. It is a finding, and the message that asks it. */
export type OpenQuestion = { id: number; finding_id: number; scenario_id: string | null; proposal_id: string; body: string; asked_to: string[]; agent: string | null; acts_for: string };

export async function openQuestions(tx: Tx, proposals?: string[]): Promise<OpenQuestion[]> {
  const sql = `select m.id, f.id as finding_id, f.scenario_id, f.proposal_id, m.text as body, e.agent, e.acts_for,
       array(select person_id from message_recipient r where r.message_id = m.id) as asked_to
     from finding f join message m on m.finding_id = f.id and m.kind = 'question' join event_by e on e.id = m.event_id join proposal p on p.id = f.proposal_id
     where f.kind = 'question' and f.state = 'open' and (p.state = 'open' or p.state = 'draft' and sees(p.author_id))`;
  if (!proposals) return rows(tx, `${sql} order by m.id`);
  return (await rowsOf<OpenQuestion>(tx, 'proposal_id', proposals, `${sql} and f.proposal_id = any($1)`)).sort((a, b) => a.id - b.id);
}

export type Conversations = { all: number; open: number };
/** With what it touches: one scenario, or everything that the proposal changes. */
type Talk = Conversations & { scenario_id: string | null; proposal_id: string; touches: string[] };

/** The scenarios and contracts that a proposal changes. */
const touched = `select coalesce(v.scenario_id, c.scenario_id, k.contract_id) from proposal_change c left join scenario_version v on v.id = c.scenario_version_id
  left join contract_version k on k.id = c.contract_version_id where c.withdraws_proposal_id is null and c.proposal_id =`;

/** How many conversations there are about open proposals: one for each question, and one for all opinions together. Those about one scenario are apart. */
export const talkedAbout = (tx: Tx) => rows<Talk>(
  tx,
  `select t.*, case when t.scenario_id is not null then array[t.scenario_id] else array(${touched} t.proposal_id) end as touches
   from (select coalesce(f.scenario_id, m.scenario_id) as scenario_id, m.proposal_id, count(*) filter (where m.kind = 'question') + max(case when m.kind = 'opinion' then 1 else 0 end) as "all",
       count(*) filter (where m.kind = 'question' and f.state = 'open') as open
     from message m join proposal p on p.id = m.proposal_id left join finding f on f.id = m.finding_id
     where p.state = 'open' or p.state = 'draft' and sees(p.author_id) group by 1, 2) t`,
);

/** A proposal has those about its scenarios too. A scenario has those about every open change to it. */
const belongs = (x: { id: string }, t: Talk) => t.proposal_id === x.id || t.touches.includes(x.id);

/** Adds the conversations to the lines of a list, where there are any. */
export async function withTalk<T extends { id: string }>(tx: Tx, list: T[], has: (x: T, t: Talk) => boolean = belongs, known?: Talk[]): Promise<(T & { conversations?: Conversations })[]> {
  const talks = known ?? await talkedAbout(tx);
  return list.map((x) => {
    const mine = talks.filter((t) => has(x, t));
    return mine.length ? { ...x, conversations: { all: mine.reduce((n, t) => n + t.all, 0), open: mine.reduce((n, t) => n + t.open, 0) } } : x;
  });
}

/** What was said about a proposal and its scenarios, or about a scenario in the proposal that made the version that counts now. Also after the proposal is closed. */
export async function messagesAbout(tx: Tx, graph: Graph, about: string) {
  const list = await rows(
    tx,
    `select m.id, coalesce(f.scenario_id, m.scenario_id) as scenario_id, m.proposal_id, m.kind, m.text, m.replies_to_id, e.agent, e.acts_for, m.sent_at, p.state as proposal_state,
       array(select person_id from message_recipient r where r.message_id = m.id) as asked_to,
       f.kind as finding, f.state, f.dismissed_reason, x.acts_for as closed_by, x.at as closed_at, exists (select from message a where a.replies_to_id = m.id) as answered
     from message m join event_by e on e.id = m.event_id join proposal p on p.id = m.proposal_id left join finding f on f.id = m.finding_id left join event_by x on x.id = f.settled_event_id
     where m.proposal_id = $1 or (coalesce(f.scenario_id, m.scenario_id) = $1 and m.proposal_id = (select n.proposal_id from scenario_now n where n.scenario_id = $1)) order by m.id`,
    [about],
  );
  return list.map((m) => ({
    id: m.id, kind: m.kind, text: m.text, reply_to: m.replies_to_id ?? undefined, by: who(graph, m), at: m.sent_at,
    ...(m.scenario_id && { scenario: graph.brief(m.scenario_id), proposal: graph.brief(m.proposal_id) }),
    ...(m.acts_for && { person: graph.brief(m.acts_for) }), ...(m.agent && { agent: m.agent }),
    ...(m.asked_to.length && { asked_to: { id: m.asked_to[0], name: m.asked_to.map((p: string) => graph.brief(p).name).join(', ') } }),
    ...(m.kind === 'question' && (m.finding === 'question' ? {
      holds_up_the_proposal: m.state === 'open',
      state: m.state !== 'open' ? m.state : ['draft', 'open'].includes(m.proposal_state) ? 'open' : 'left_open', note: m.dismissed_reason || undefined,
    } : { state: m.answered ? 'answered' : 'asked' })),
    ...(m.kind === 'question' && m.closed_by && { closed_by: graph.brief(m.closed_by), closed_at: m.closed_at }),
  }));
}

/** Shows both the agent and who it acts for. */
export function who(graph: Graph, event: { agent: string | null; acts_for: string | null }) {
  if (!event.acts_for) return 'setup';
  const name = graph.item(event.acts_for).name;
  return event.agent ? `${event.agent} (agent) for ${name}` : name;
}

/** Products that these scenarios are about. */
export const productsOf = (graph: Graph, list: Content[]) => unique(list.flatMap((c) => c.products)).map((id) => graph.brief(id));

/** The products a scenario is about, if its processes serve others as well. */
export const onlyAbout = (graph: Graph, c: Content): string[] => (c.processes.some((p) => graph.from(p, 'serves').some((x) => !c.applies.some((a) => a.process === p && a.product === x))) ? c.products : []);

const inDays = (days: number) => {
  const [unit, n] = Object.entries(units).toReversed().map(([u, d]) => [u, days / d] as const).find(([, x]) => Number.isInteger(x))!;
  return n === 1 ? `1 ${unit}` : `${n} ${unit}s`;
};

export function showContent(graph: Graph, c: Content, found?: { evidence: Evidence[]; sources: Source[] }) {
  const about = onlyAbout(graph, c);
  return {
    title: c.title,
    situation: c.situation,
    statements: c.statements.map((s) => ({
      key: s.key,
      ...(s.key !== 'outcome' && { when: s.condition }),
      then: s.result,
      ...(s.key !== 'outcome' && { position: s.position ?? undefined, ends_here: s.ends_here }),
      ...(s.next.length && { leads_to: s.next.map((id) => graph.brief(id)) }),
      ...(s.only_for.length && { only_for: s.only_for.map((p) => graph.brief(p)) }),
      ...(s.proofs.length && { proofs: s.proofs.map((p) => ({
        what: p.what, how: p.how, ...(p.recheck_days && { recheck_every: inDays(p.recheck_days) }), ...(p.due_days && { due_after_start: inDays(p.due_days) }),
      })) }),
      ...(s.wrong.length && { looks_wrong: s.wrong.map((m) => ({ mark: m.id, why: m.why, by: who(graph, m) })) }),
      ...(found && {
        sources: found.sources.filter((x) => x.statement_id === s.id).map((x) => ({
          reference: x.reference, observed: x.observed || undefined, seen_on: x.seen_on || undefined, outdated_by: x.outdated_by ?? undefined, module: x.module_id ? graph.brief(x.module_id) : undefined, by: who(graph, x), at: x.at,
        })),
        evidence: found.evidence.filter((e) => e.statement_id === s.id).map((e) => ({
          ...(s.proofs.length > 1 && { proof: s.proofs.findIndex((p) => p.id === e.proof_id) + 1 }),
          result: e.matches ? 'matches' : 'differs', with_stand_in: e.with_stand_in || undefined, reference: e.reference, observed: e.observed || undefined, seen_on: e.version ?? undefined, outdated_by: e.outdated_by ?? undefined,
          seen_in: { process: graph.brief(e.process), audience: graph.brief(e.audience_id) }, ...(e.conflicts_with && { conflicts_with: graph.brief(e.conflicts_with) }),
          module: e.module_id ? graph.brief(e.module_id) : undefined, by: who(graph, e), at: e.observed_at,
        })),
      }),
    })),
    processes: c.processes.map((id) => graph.brief(id)),
    products: productsOf(graph, [c]),
    ...(about.length && { only_for: about.map((id) => graph.brief(id)) }),
    modules: c.modules.map((id) => graph.brief(id)),
    teams: c.teams.map((id) => graph.brief(id)),
    refers_to: c.refers_to.map((id) => graph.brief(id)),
  };
}

export async function showWithEvidence(tx: Tx, graph: Graph, c: Content) {
  const ids = c.statements.map((s) => s.id);
  const found = { evidence: await evidenceFor(tx, ids), sources: await sourcesFor(tx, ids) };
  const checked = await rows(tx, 'select looked_for, found from version_check where scenario_version_id = $1', [c.id]);
  const { level, stand_in, expected, overdue } = (await judge(tx, [c])).get(c.id)!;
  return {
    behavior: c.behavior, ...showContent(graph, c, found), evidence_level: level, ...(level === 'due_later' && { still_due: [...expected, ...overdue].map((s) => s.key) }), ...(stand_in.length && { seen_only_with_stand_ins: stand_in.map((s) => s.key) }),
    ...(checked.length && { checked: Object.fromEntries(checked.map((k) => [k.looked_for, k.found])) }),
  };
}

/** Which statements a proposed version words differently or drops, and those it adds. */
function wouldTouch(now: Content, proposed?: Content) {
  if (!proposed) return {};
  const says = (s: Statement) => JSON.stringify([s.condition, s.result, s.only_for, s.ends_here]);
  const changes = now.statements.filter((s) => !proposed.statements.some((x) => x.key === s.key && says(x) === says(s))).map((s) => s.key);
  const adds = proposed.statements.filter((s) => !now.statements.some((x) => x.key === s.key)).map((s) => ({ key: s.key, when: s.condition, then: s.result, position: s.position ?? undefined, ends_here: s.ends_here }));
  return { ...(changes.length && { changes }), ...(adds.length && { adds }) };
}

export async function readScenario(tx: Tx, ref: string) {
  const graph = await Graph.load(tx);
  const { id } = graph.find(ref, 'scenario');
  const versions = await versionsOf(tx, id);
  const now = (await contents(tx, 'select * from scenario_now where scenario_id = $1', [id]))[0];
  if (!now) throw new LoomError(`${id} has no content yet.`);
  const agreed = versions.filter((v) => v.number !== null);
  // An agreed proposal is the decision.
  const decisions = await rows(
    tx,
    // A new scenario also joins its processes. That is part of adding it.
    `select * from (select distinct on (p.id) p.id, p.title as name, p.rationale as why, coalesce(p.rejected_alternatives, '') as alternatives, coalesce(p.accepted_drawbacks, '') as drawbacks, p.agreed_at as at, c.kind as action, v.number, c.id as change
     from proposal_change c join proposal p on p.id = c.proposal_id left join scenario_version v on v.id = c.scenario_version_id
     where coalesce(v.scenario_id, c.scenario_id) = $1 and p.agreed_at is not null and p.state in ('agreed', 'withdrawn') order by p.id, v.number, c.id) x order by at, change`,
    [id],
  );
  const open = await rows(
    tx,
    `select p.id, min(c.kind) as action from proposal p join proposal_change c on c.proposal_id = p.id left join scenario_version v on v.id = c.scenario_version_id
     where coalesce(v.scenario_id, c.scenario_id) = $1 and (p.state = 'open' or p.state = 'draft' and sees(p.author_id)) group by p.id, p.event_id order by p.event_id`,
    [id],
  );
  const referring = (await currentContents(tx, await scenariosLinkedTo(tx, [id], ['refers_to']))).filter((c) => c.refers_to.includes(id));
  const before = (await currentContents(tx, (await rows<{ scenario_id: string }>(
    tx, 'select distinct v.scenario_id from outcome_next n join scenario_version v on v.id = n.scenario_version_id where n.next_scenario_id = $1', [id],
  )).map((r) => r.scenario_id))).filter((c) => c.statements.some((s) => s.next.includes(id))).map((c) => graph.brief(c.scenario_id));
  return {
    id,
    state: now.state,
    version: now.number,
    ...(await showWithEvidence(tx, graph, now)),
    delivery: await deliveryOf(tx, graph, versions.filter((v) => ['agreed', 'partly_in_effect', 'switched_off'].includes(v.state))),
    conflicts: (await activeConflicts(tx, graph, [id])).map(({ people, ...c }) => c),
    not_affected_without_evidence: (await unprovenAnswers(tx, [id])).map((a) => ({ change: graph.brief(a.proposal_id), reason: a.reason })),
    tickets: await ticketsOf(tx, `r.scenario_id = $1 or r.proposal_change_id in (
      select c.id from proposal_change c left join scenario_version v on v.id = c.scenario_version_id where coalesce(v.scenario_id, c.scenario_id) = $1)`, id),
    ...(before.length && { comes_after: before }),
    referred_to_by: referring.map((c) => graph.brief(c.scenario_id)),
    open_proposals: await withTalk(tx, open.map((p) => ({ ...graph.brief(p.id), action: p.action, ...wouldTouch(now, versions.find((v) => v.proposal_id === p.id && v.id !== now.id)) })), (p, t) => t.proposal_id === p.id && (!t.scenario_id || t.scenario_id === id)),
    history: await each(agreed.filter((v) => v.id !== now.id), async (v) => (
      { version: v.number, state: v.state, ...(await showWithEvidence(tx, graph, v)) }
    )),
    decisions: decisions.map(({ change, ...d }) => d),
    messages: await messagesAbout(tx, graph, id),
  };
}

export const ticketsOf = (tx: Tx, where: string, id: string) => rows<{ id: string; title: string; url: string; state: string }>(
  tx, `select distinct t.tracker_reference as id, t.title, t.url, case when t.is_closed then 'closed' else 'open' end as state
       from ticket t join ticket_reference r on r.ticket_id = t.id where ${where} order by 1`, [id],
);

export type ScenarioRow = {
  id: string; title: string; state: string; version: number | null; processes: Brief[]; modules: Brief[];
  evidence_level: EvidenceLevel; open_questions: number; looks_wrong?: { statement: string; why: string }[]; conversations?: Conversations;
  /** The products it is about, if its processes serve others as well. */
  only_for?: Brief[];
  /** The open proposal that this version belongs to, if it does not count yet. */
  proposal?: Brief;
};

export type ScenarioFilter = {
  words?: string; process?: string; product?: string; module?: string; team?: string; domain?: string; system?: string; audience?: string; concerns?: string; state?: string; looks_wrong?: boolean; skip?: number; limit?: number;
  /** Only those of the process itself, without the processes inside it. */
  own?: boolean;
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
    const parts = filter.own ? [process] : graph.withParts(process);
    linked(parts);
    // With words, the best match comes first instead.
    if (!filter.words) order = `(select min(array[array_position(${value(parts)}::text[], l.item_id), l.position]) from version_link l where l.version_id = n.id and l.kind = 'process' and l.item_id = any(${value(parts)})), ${order}`;
  }
  const about = (products: string[]) => where.push(`exists (select from version_product x where x.version_id = n.id and x.product_id = any(${value(products)}))`);
  if (filter.product) about([graph.find(filter.product, 'product').id]);
  if (filter.domain) about(graph.withParts(graph.find(filter.domain, 'domain').id));
  if (filter.system) linked(graph.from(graph.find(filter.system, 'system').id, 'consists_of'));
  // Everyone in the product gets what is on for everyone.
  if (filter.audience) where.push(`exists (select from in_effect i join audience a on a.id = i.audience_id join audience mine on mine.product_id = a.product_id
    where i.scenario_version_id = n.id and i.ended_at is null and mine.id = ${value(graph.find(filter.audience, 'audience').id)} and (a.id = mine.id or a.is_everyone))`);
  if (filter.module) linked([graph.find(filter.module, 'module').id]);
  if (filter.team) linked(unique(graph.withParts(graph.find(filter.team, 'team').id).flatMap((t) => graph.concerns(t))));
  if (filter.concerns) linked(graph.concerns(graph.find(filter.concerns, 'person', 'team').id));
  if (filter.looks_wrong) where.push('exists (select from version_wrong w where w.version_id = n.id)');
  const proposed = filter.state === 'proposed';
  let from = `${proposed ? 'version_now' : 'scenario_now'} n`;
  if (filter.words) {
    // Any of the words is enough; scenarios that contain more of them come first.
    from += ` join version_search t on t.scenario_version_id = n.id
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
  const questions = await openQuestions(tx, unique(list.map((c) => c.proposal_id)));
  return {
    total: page[0]?.total ?? 0,
    found: await withTalk(tx, list.map((c) => ({
      id: c.scenario_id, title: c.title, state: c.state, version: c.number,
      processes: c.processes.map((p) => graph.brief(p)), modules: c.modules.map((m) => graph.brief(m)),
      evidence_level: levels.get(c.id)!, open_questions: questions.filter((q) => q.scenario_id === c.scenario_id && q.proposal_id === c.proposal_id).length,
      ...(c.statements.some((s) => s.wrong.length) && {
        looks_wrong: c.statements.flatMap((s) => s.wrong.map((m) => ({ statement: s.key, why: m.why }))),
      }),
      ...(onlyAbout(graph, c).length && { only_for: onlyAbout(graph, c).map((p) => graph.brief(p)) }),
      ...(c.state === 'proposed' && { proposal: graph.brief(c.proposal_id) }),
    })), proposed ? (s, t) => t.scenario_id === s.id && t.proposal_id === s.proposal?.id : undefined),
  };
}

/** The processes and modules in an item. Their scenarios are its scenarios. */
function partsIn(graph: Graph, { id, kind }: Item): string[] {
  switch (kind) {
    case 'module': return [id];
    case 'process': return graph.withParts(id);
    case 'product': return unique(graph.to(id, 'serves').flatMap((p) => graph.withParts(p)));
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
  return withTalk(tx, list, (x, t) => t.proposal_id === x.id || t.touches.some((i) => inside.get(x.id)!.has(i)), talks);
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
    tx, 'select coalesce(business_process_id, module_id) as item_id, count(*) as n from uncovered_part where coalesce(business_process_id, module_id) = any($1) group by 1', [unique([...parts.entries()].flat(2))],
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

export async function markAsWrong(tx: Tx, content: Content, key: string, why: string) {
  const statement = statementOf(content, key);
  // A revision repeats its marks. One is enough, and one that a person has closed does not come back with the same words.
  const known = await row(
    tx,
    `select d.id from outcome_doubt d join outcome s on s.id = d.outcome_id
     where s.situation is not distinct from nullif($2, '') and s.expected_outcome = $3 and d.why = $4
       and exists (select from version_outcome o join scenario_version v on v.id = o.scenario_version_id where o.outcome_id = d.outcome_id and v.scenario_id = $1)`,
    [content.scenario_id, statement.condition, statement.result, why],
  );
  if (!known) await tx.query('insert into outcome_doubt (outcome_id, why) values ($1, $2)', [statement.id, why]);
}

export function statementOf(content: Content, key: string): Statement {
  const statement = content.statements.find((s) => s.key.toLowerCase() === key.toLowerCase());
  if (!statement) throw new LoomError(`${content.scenario_id} has no statement "${key}". It has: ${content.statements.map((s) => s.key).join(', ')}.`);
  return statement;
}

/** The version proposed there, or the one that counts now. */
export async function contentOf(tx: Tx, graph: Graph, scenario: string, proposal?: string) {
  const { id } = graph.find(scenario, 'scenario');
  const [content] = proposal
    ? await contents(tx, 'select * from version_now where scenario_id = $1 and proposal_id = $2', [id, graph.find(proposal, 'proposal').id])
    : await contents(tx, 'select * from scenario_now where scenario_id = $1', [id]);
  if (!content) throw new LoomError(`${id} has no version there.`);
  return content;
}

/** An author can reword or take back a mark as long as nobody has agreed to the statement. After that, only a person decides. */
export async function takeBackMarks(tx: Tx, actor: Actor, content: Content, statement: Statement, keep: string) {
  const agreed = (await versionsOf(tx, content.scenario_id)).filter((v) => v.number !== null)
    .some((v) => v.statements.some((s) => s.condition === statement.condition && s.result === statement.result));
  const old = statement.wrong.filter((m) => m.why !== keep);
  const others = old.filter((m) => agreed || m.acts_for !== actor.actsFor);
  if (!keep && others.length) {
    throw new LoomError(`The mark on "${statement.key}" stays: ${agreed ? 'the statement was agreed with it' : 'someone else made it'}. A person can say that it is meant to be so.`);
  }
  for (const m of old.filter((o) => !others.includes(o))) await deleteDraft(tx, 'delete from outcome_doubt where id = $1', [m.id]);
}

export async function closeMark(tx: Tx, _event: number, actor: Actor, input: { mark: number; note: string }) {
  refusedForAgents(actor, 'decide that something only looks wrong');
  const { rowCount } = await tx.query('update outcome_doubt set closed_by_id = $2, closed_reason = $3 where id = $1 and closed_by_id is null', [input.mark, actor.actsFor, input.note]);
  if (!rowCount) throw new LoomError(`There is no open mark ${input.mark}.`);
  return { mark: input.mark, closed: true };
}

export type SourceInput = { statement: string; module?: string; reference: string; observed?: string; seen_on?: string };

/** What was read is a version of a module that Loom knows. Anything else keeps the name of its version as text. */
export async function addSources(tx: Tx, graph: Graph, content: Content, list: SourceInput[]) {
  for (const e of list) {
    const statement = statementOf(content, e.statement);
    const module = e.module ? graph.find(e.module, 'module').id : content.modules.length === 1 ? content.modules[0] : null;
    const version = module && e.seen_on ? (await row<{ id: number }>(tx, 'select id from module_version where module_id = $1 and name = $2', [module, e.seen_on]))?.id : undefined;
    const other = version ? '' : e.seen_on ?? '';
    // A revision repeats its sources; the same one is stored once.
    const known = await row(
      tx, 'select id from outcome_source where outcome_id = $1 and where_read = $2 and module_version_id is not distinct from $3 and other_version = $4', [statement.id, e.reference, version ?? null, other],
    );
    if (!known) {
      await tx.query('insert into outcome_source (outcome_id, where_read, module_version_id, other_module_id, other_version, note) values ($1, $2, $3, $4, $5, $6)',
        [statement.id, e.reference, version ?? null, version ? null : module ?? null, other, e.observed ?? '']);
    }
  }
}

export type EvidenceInput = {
  statement: string; proof?: number; new_proof?: { what: string; how: string }; module?: string; seen_on?: string; seen_with: 'real' | 'stand_in'; result: 'matches' | 'differs'; reference: string; observed?: string;
  processes?: string[]; products?: string[]; audience?: string; conflicts_with?: string;
};

/** Says how a statement without a proof is proven. What people agreed to stays the same, so nobody has to approve it. A proof that is there already is part of what they agreed to. */
async function describeProof(tx: Tx, scenario: string, statement: Statement, { what, how }: { what: string; how: string }) {
  if (statement.proofs.some((p) => p.what === what && p.how === how)) return;
  if (statement.proofs.length) {
    throw new LoomError(`"${statement.key}" of ${scenario} says already what proves it: ${statement.proofs.map((p) => p.what).join('; ')}. Record the evidence for that, or propose another proof with revise_statements.`);
  }
  const added = await row<{ id: number }>(tx, 'insert into proof (outcome_id, what_proves_it, how_obtained) values ($1, $2, $3) returning id', [statement.id, what, how]);
  statement.proofs.push({ id: added!.id, outcome_id: statement.id, what, how, recheck_days: null, due_days: null });
}

/** What was seen in the running software or the work. It is recorded for each process and product it was seen in. */
export async function recordEvidence(tx: Tx, event: number, input: { scenario: string; proposal?: string; evidence: EvidenceInput[] }) {
  const graph = await Graph.load(tx);
  const content = await contentOf(tx, graph, input.scenario, input.proposal);
  const id = content.scenario_id;
  const names = (list: string[]) => list.map((x) => `${x} "${graph.brief(x).name}"`).join(', ');
  for (const e of input.evidence) {
    const statement = statementOf(content, e.statement);
    if (e.new_proof) await describeProof(tx, id, statement, e.new_proof);
    if (!statement.proofs.length) throw new LoomError(`"${statement.key}" of ${id} does not say yet what would prove it. Say it in "new_proof". That needs no approval.`);
    if (statement.proofs.length > 1 && !e.proof) throw new LoomError(`"${statement.key}" has ${statement.proofs.length} proofs. Say in "proof" which one this is: ${statement.proofs.map((p, i) => `${i + 1}: ${p.what}`).join('; ')}.`);
    const proof = statement.proofs[(e.proof ?? 1) - 1];
    if (!proof) throw new LoomError(`"${statement.key}" has no proof ${e.proof}.`);

    const module = e.module ? graph.find(e.module, 'module').id : proof.recheck_days ? null : content.modules.length === 1 ? content.modules[0]! : undefined;
    if (module === undefined) throw new LoomError(`Say which module the evidence for "${e.statement}" comes from: ${names(content.modules)}.`);
    if (module && !content.modules.includes(module)) throw new LoomError(`${id} is not delivered by ${module}. Propose to move it first.`);
    if (module && !e.seen_on) throw new LoomError('Say in "seen_on" which version of the module this was seen in.');
    const version = module && await row<{ id: number; next: number | null }>(
      tx, 'select id, (select min(id) from module_version n where n.module_id = m.module_id and n.id > m.id) as next from module_version m where module_id = $1 and name = $2', [module, e.seen_on],
    );
    if (module && !version) throw new LoomError(`${graph.fullName(module)} has no version ${e.seen_on} in Loom. Record it with record_module_version first.`);

    const audience = e.audience && e.audience.toLowerCase() !== 'everyone' ? graph.find(e.audience, 'audience').id : undefined;
    const its = audience && (await row<{ product_id: string }>(tx, 'select product_id from audience where id = $1', [audience]))!.product_id;
    const processes = e.processes?.map((p) => graph.find(p, 'process').id) ?? content.processes;
    const products = its ? [its] : e.products?.map((p) => graph.find(p, 'product').id) ?? content.products;
    if (!e.processes && processes.length > 1) throw new LoomError(`${id} belongs to several processes. Say in "processes" in which of them this was seen: ${names(processes)}.`);
    if (!its && !e.products && products.length > 1) throw new LoomError(`${id} applies to several products. Say in "products" for which of them this was seen: ${names(products)}.`);
    const places = content.applies.filter((a) => processes.includes(a.process) && products.includes(a.product));
    if (!places.length) throw new LoomError(`${id} does not apply to ${names(products)} in ${names(processes)}.`);
    if (e.result === 'differs' && !e.observed) throw new LoomError('Say in "observed" what happened instead.');
    if (e.seen_with === 'stand_in' && !e.observed) throw new LoomError('Say in "observed" what stood in, and for which system or module.');
    const other = e.conflicts_with && graph.find(e.conflicts_with, 'scenario').id;
    if (other && e.result === 'matches') throw new LoomError('Only what differs can be in conflict with another scenario.');
    if (other === id) throw new LoomError('A conflict is between two scenarios.');
    for (const { process, product } of places) {
      await tx.query(
        `insert into evidence (proof_id, business_process_id, audience_id, module_version_id, matches, where_observed, observed, outdated_by_id, conflicts_with_scenario_id, with_stand_in)
         values ($1, $2, coalesce($3, (select id from audience where product_id = $4 and is_everyone)), $5, $6, $7, $8, $9, $10, $11)`,
        [proof.id, process, audience ?? null, product, version ? version.id : null, e.result === 'matches', e.reference, e.observed ?? '', version ? version.next : null, other || null, e.seen_with === 'stand_in'],
      );
    }
    if (!other || !counting.includes(content.state)) continue;
    const [against] = await currentContents(tx, [other]);
    await notify(tx, event, unique([...peopleBehind(graph, content), ...(against ? peopleBehind(graph, against) : [])]), id, `It is in conflict with ${other} "${graph.brief(other).name}": ${e.observed || e.reference}`);
  }
  if (input.evidence.some((e) => e.result === 'differs' && !e.conflicts_with) && counting.includes(content.state)) {
    await notify(tx, event, peopleBehind(graph, content), id, 'What the software or the work does no longer matches it. Correct that, or propose to change the scenario.');
  }
  const judged = (await judge(tx, [content])).get(content.id)!;
  return {
    scenario: id, evidence_level: judged.level, not_seen_yet: [...judged.missing, ...judged.expected, ...judged.overdue].map((s) => s.key),
    ...(judged.stand_in.length && { seen_only_with_stand_ins: judged.stand_in.map((s) => s.key) }),
    ...(judged.not_seen_in.length && { not_seen_in: judged.not_seen_in.map((x) => graph.brief(x)) }),
  };
}

/** Everyone who approves a scenario: its product owners, and the leads of the teams that deliver it. */
export const peopleBehind = (graph: Graph, c: Content) => unique([
  ...[...c.processes, ...c.products].flatMap((i) => graph.owners(i)),
  ...c.modules.flatMap((m) => graph.leadsFor(m)).map((a) => a.approves), ...c.teams.flatMap((t) => graph.leadsOf(t)),
]);

/** Two scenarios of which the software cannot do both. It ends when newer evidence matches, or either of them changes. */
export async function activeConflicts(tx: Tx, graph: Graph, scenarios?: string[]) {
  const list = await contents(
    tx, `select n.* from version_now n where n.state = any($1) and exists (
           select from evidence e join proof f on f.id = e.proof_id join version_outcome o on o.outcome_id = f.outcome_id
           where o.scenario_version_id = n.id and e.conflicts_with_scenario_id is not null and ($2::text[] is null or n.scenario_id = any($2) or e.conflicts_with_scenario_id = any($2))) order by n.id`,
    [counting, scenarios ?? null],
  );
  const judged = await judge(tx, list);
  const others = await currentContents(tx, list.flatMap((c) => judged.get(c.id)!.conflicts.map((x) => x.with)));
  return list.flatMap((c) => judged.get(c.id)!.conflicts.flatMap((x) => {
    const other = others.find((o) => o.scenario_id === x.with);
    if (!other || !counting.includes(other.state)) return [];
    return [{ id: x.id, between: [graph.brief(c.scenario_id), graph.brief(x.with)], why: x.why, people: unique([...peopleBehind(graph, c), ...peopleBehind(graph, other)]) }];
  }));
}
