import { each, LoomError, row, rows, type Tx } from './db.ts';
import { Graph, type Brief } from './graph.ts';

export type Statement = {
  id: number; key: string; condition: string; result: string; proof: string; manual: boolean; recheck: string; product_id: string | null;
};

export type Content = {
  id: number; scenario_id: string; proposal_id: string; based_on: number | null; title: string; situation: string;
  state: string; number: number | null;
  statements: Statement[];
  processes: string[]; modules: string[]; teams: string[]; refers_to: string[];
};

type Evidence = {
  id: number; statement_id: number; module_id: string | null; kind: string; reference: string; result: string; observed: string;
  seen_on: string; agent: string | null; acts_for: string; at: Date;
};

export type EvidenceLevel = 'none' | 'from_source' | 'full' | 'contradicted';

export async function contents(tx: Tx, where: string, values: unknown[]): Promise<Content[]> {
  const versions = await rows(tx, where, values);
  const ids = versions.map((v) => v.id);
  const links = await rows(tx, 'select * from version_link where version_id = any($1) order by kind, position, item_id', [ids]);
  const statements = await rows(
    tx,
    `select vs.version_id, vs.key, s.* from version_statement vs join statement s on s.id = vs.statement_id
     where vs.version_id = any($1) order by vs.position`,
    [ids],
  );
  return versions.map((v) => {
    const linked = (kind: string) => links.filter((l) => l.version_id === v.id && l.kind === kind).map((l) => l.item_id);
    return {
      ...v,
      statements: statements.filter((s) => s.version_id === v.id),
      processes: linked('process'), modules: linked('module'), teams: linked('team'), refers_to: linked('refers_to'),
    };
  });
}

/** The version of each scenario that counts now: in effect, else agreed, else proposed. */
export const currentContents = (tx: Tx) => contents(tx, 'select * from scenario_now order by length(scenario_id), scenario_id', []);

export const versionsOf = (tx: Tx, scenario: string) =>
  contents(tx, 'select * from version_now where scenario_id = $1 order by id', [scenario]);

/** The version a proposal starts from. A change builds on what is agreed last; existing behavior is about what is in effect. */
export async function baseOf(tx: Tx, scenario: string, kind: 'existing' | 'change'): Promise<Content | undefined> {
  const [base] = await contents(
    tx,
    `select * from version_now where scenario_id = $1 and state = any($2)
     order by state = 'agreed' desc, id desc limit 1`,
    [scenario, kind === 'change' ? ['agreed', 'in_effect'] : ['in_effect']],
  );
  return base;
}

async function evidenceFor(tx: Tx, statementIds: number[]) {
  return rows<Evidence>(
    tx,
    `select e.*, v.agent, v.acts_for, v.at from evidence e join event v on v.id = e.event_id
     where statement_id = any($1) order by e.id`,
    [statementIds],
  );
}

export function levelOf(content: Content, evidence: Evidence[]): EvidenceLevel {
  // Only the latest result counts for each statement, module, and kind of proof.
  const latest = new Map<string, Evidence>();
  for (const e of evidence) {
    if (content.statements.some((s) => s.id === e.statement_id)) {
      latest.set(`${e.statement_id} ${e.module_id} ${e.kind === 'source' ? 'source' : 'seen'}`, e);
    }
  }
  const all = [...latest.values()];
  if (all.some((e) => e.result === 'differs')) return 'contradicted';
  const matching = all.filter((e) => e.result === 'matches');
  const seen = matching.filter((e) => e.kind !== 'source');
  const covers = (list: Evidence[]) => content.statements.every((s) => list.some((e) => e.statement_id === s.id));
  if (covers(seen) && content.modules.every((m) => seen.some((e) => e.module_id === m))) return 'full';
  return covers(matching) ? 'from_source' : 'none';
}

export async function evidenceLevels(tx: Tx, list: Content[]) {
  const evidence = await evidenceFor(tx, list.flatMap((c) => c.statements.map((s) => s.id)));
  return new Map(list.map((c) => [c.id, levelOf(c, evidence)]));
}

export type OpenQuestion = { id: number; about: string; body: string; asked_to: string | null; agent: string | null; acts_for: string };

export const openQuestions = (tx: Tx) =>
  rows<OpenQuestion>(
    tx,
    `select m.id, m.about, m.body, m.asked_to, e.agent, e.acts_for from message m join event e on e.id = m.event_id
     where m.kind = 'question' and not exists (select from question_closing c where c.question_id = m.id) order by m.id`,
  );

export async function messagesAbout(tx: Tx, graph: Graph, about: string) {
  const list = await rows(
    tx,
    `select m.id, m.kind, m.body, m.reply_to, m.asked_to, e.agent, e.acts_for, e.at, c.how as closed, c.note
     from message m join event e on e.id = m.event_id left join question_closing c on c.question_id = m.id
     where m.about = $1 order by m.id`,
    [about],
  );
  return list.map((m) => ({
    id: m.id, kind: m.kind, text: m.body, reply_to: m.reply_to ?? undefined, by: who(graph, m), at: m.at,
    ...(m.asked_to && { asked_to: graph.brief(m.asked_to) }),
    ...(m.kind === 'question' && { state: m.closed ?? 'open', note: m.note || undefined }),
  }));
}

/** Shows both the agent and who it acts for. */
export function who(graph: Graph, event: { agent: string | null; acts_for: string | null }) {
  if (!event.acts_for) return 'setup';
  const name = graph.item(event.acts_for).name;
  return event.agent ? `${event.agent} (agent) for ${name}` : name;
}

export function showContent(graph: Graph, c: Content, evidence?: Evidence[]) {
  return {
    title: c.title,
    situation: c.situation,
    statements: c.statements.map((s) => ({
      key: s.key,
      ...(s.key !== 'outcome' && { when: s.condition }),
      then: s.result,
      ...(s.product_id && { only_for: graph.brief(s.product_id) }),
      proof: s.proof || undefined,
      ...(s.manual && { manual: true, recheck: s.recheck || undefined }),
      ...(evidence && {
        evidence: evidence.filter((e) => e.statement_id === s.id).map((e) => ({
          kind: e.kind, result: e.result, reference: e.reference, observed: e.observed || undefined, seen_on: e.seen_on,
          module: e.module_id ? graph.brief(e.module_id) : undefined, by: who(graph, e), at: e.at,
        })),
      }),
    })),
    processes: c.processes.map((id) => graph.brief(id)),
    modules: c.modules.map((id) => graph.brief(id)),
    teams: c.teams.map((id) => graph.brief(id)),
    refers_to: c.refers_to.map((id) => graph.brief(id)),
  };
}

export async function showWithEvidence(tx: Tx, graph: Graph, c: Content) {
  const evidence = await evidenceFor(tx, c.statements.map((s) => s.id));
  return { ...showContent(graph, c, evidence), evidence_level: levelOf(c, evidence) };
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
  const referring = (await currentContents(tx)).filter((c) => c.refers_to.includes(id));
  return {
    id,
    state: now.state,
    version: now.number,
    ...(await showWithEvidence(tx, graph, now)),
    referred_to_by: referring.map((c) => graph.brief(c.scenario_id)),
    open_proposals: open.map((p) => ({ ...graph.brief(p.id), action: p.action })),
    history: await each(agreed.filter((v) => v.id !== now.id), async (v) => (
      { version: v.number, state: v.state, ...(await showWithEvidence(tx, graph, v)) }
    )),
    decisions,
    messages: await messagesAbout(tx, graph, id),
  };
}

export type ScenarioRow = {
  id: string; title: string; state: string; version: number | null; processes: Brief[]; modules: Brief[];
  evidence_level: EvidenceLevel; open_questions: number;
};

export async function findScenarios(
  tx: Tx,
  filter: { words?: string; process?: string; product?: string; module?: string; state?: string },
): Promise<ScenarioRow[]> {
  const graph = await Graph.load(tx);
  let list = await currentContents(tx);
  if (filter.state) list = list.filter((c) => c.state === filter.state);
  else list = list.filter((c) => c.state !== 'withdrawn');
  if (filter.process) {
    const process = graph.find(filter.process, 'process').id;
    list = list.filter((c) => c.processes.includes(process));
    const places = await rows(tx, "select version_id, position from version_link where kind = 'process' and item_id = $1", [process]);
    const place = new Map(places.map((p) => [p.version_id, p.position]));
    list.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
  }
  if (filter.product) {
    const product = graph.find(filter.product, 'product').id;
    list = list.filter((c) => c.processes.some((p) => graph.from(p, 'serves').includes(product)));
  }
  if (filter.module) {
    const module = graph.find(filter.module, 'module').id;
    list = list.filter((c) => c.modules.includes(module));
  }
  if (filter.words) {
    // Any of the words is enough; scenarios that contain more of them come first.
    const ranked = await rows<{ id: number }>(
      tx,
      `with query as (select replace(plainto_tsquery('english', $1)::text, '&', '|')::tsquery as q),
       doc as (
         select v.id, to_tsvector('english', v.title || ' ' || v.situation || ' ' ||
           string_agg(s.condition || ' ' || s.result, ' ')) as d
         from version v join version_statement vs on vs.version_id = v.id join statement s on s.id = vs.statement_id
         where v.id = any($2) group by v.id)
       select id from doc, query where d @@ q order by ts_rank(d, q) desc, id`,
      [filter.words, list.map((c) => c.id)],
    );
    list = ranked.map((r) => list.find((c) => c.id === r.id)!);
  }
  const levels = await evidenceLevels(tx, list);
  const questions = await openQuestions(tx);
  return list.map((c) => ({
    id: c.scenario_id, title: c.title, state: c.state, version: c.number,
    processes: c.processes.map((p) => graph.brief(p)), modules: c.modules.map((m) => graph.brief(m)),
    evidence_level: levels.get(c.id)!, open_questions: questions.filter((q) => q.about === c.scenario_id).length,
  }));
}

export type EvidenceInput = {
  statement: string; module?: string; kind: 'source' | 'test' | 'run' | 'trace'; reference: string;
  result: 'matches' | 'differs' | 'cannot_tell'; observed?: string; seen_on: string;
};

export async function addEvidence(tx: Tx, event: number, graph: Graph, content: Content, list: EvidenceInput[]) {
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
    // A revision repeats its sources; the same one is stored once.
    const known = await row(
      tx,
      `select id from evidence where statement_id = $1 and kind = 'source' and $2 = 'source' and reference = $3
       and result = $4 and seen_on = $5`,
      [statement.id, e.kind, e.reference, e.result, e.seen_on],
    );
    if (known) continue;
    await tx.query(
      `insert into evidence (statement_id, module_id, kind, reference, result, observed, seen_on, event_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [statement.id, module, e.kind, e.reference, e.result, e.observed ?? '', e.seen_on, event],
    );
  }
}
