// The order of things: steps of a scenario, where its variations leave them, and which scenario comes next. The diagrams are drawn from this.
import { LoomError, rows, type Tx } from './db.ts';
import type { Graph } from './graph.ts';
import { currentContents, evidenceLevels, onlyFor, scenariosLinkedTo, type Content } from './scenarios.ts';

export type Step = { who: string; does: string; receiver: string; source: string };
export type Branch = { at_step: number; goes: 'on' | 'back' | 'ends'; back_to: number | null };
export type Next = { scenario_id: string; condition: string };

export type FlowInput = {
  steps: { who: string; does: string; to?: string; source?: string }[];
  variations?: { statement: string; at_step: number; goes: Branch['goes']; back_to?: number }[];
  leads_to?: { scenario: string; when?: string }[];
};

export async function loadFlow(tx: Tx, versions: number[]) {
  const steps = Map.groupBy(await rows<Step & { version_id: number }>(tx, 'select * from version_step where version_id = any($1) order by version_id, position', [versions]), (s) => s.version_id);
  const next = Map.groupBy(await rows<Next & { version_id: number }>(tx, "select * from version_next where version_id = any($1) order by condition <> '', length(scenario_id), scenario_id", [versions]), (n) => n.version_id);
  const branches = new Map(steps.size ? (await rows<Branch & { version_id: number; statement_id: number }>(
    tx, 'select * from version_branch where version_id = any($1)', [versions],
  )).map((b) => [`${b.version_id} ${b.statement_id}`, b]) : []);
  return { steps, next, branches };
}

/** The flow as its author sent it, to take it over into the next version. Statements that are gone have no place. */
export const flowAsSent = (c: Content, keys = (key: string): string | undefined => key): FlowInput => ({
  steps: c.steps.map((s) => ({ who: s.who, does: s.does, to: s.receiver || undefined, source: s.source || undefined })),
  variations: c.statements.flatMap((s) => {
    const statement = s.branch && keys(s.key);
    return statement ? [{ statement, at_step: s.branch!.at_step, goes: s.branch!.goes, back_to: s.branch!.back_to ?? undefined }] : [];
  }),
  leads_to: c.next.map((n) => ({ scenario: n.scenario_id, when: n.condition || undefined })),
});

/** `statements` are those of the version, by key. */
export async function saveFlow(tx: Tx, graph: Graph, version: number, scenario: string, statements: Map<string, number>, input: FlowInput) {
  const count = input.steps.length;
  for (const [i, s] of input.steps.entries()) {
    if (s.to?.toLowerCase() === s.who.toLowerCase()) throw new LoomError(`In step ${i + 1}, "${s.who}" is both who acts and who receives it. Leave out "to".`);
    await tx.query('insert into version_step values ($1, $2, $3, $4, $5, $6)', [version, i + 1, s.who, s.does, s.to ?? '', s.source ?? '']);
  }
  const placed = new Set<number>();
  for (const v of input.variations ?? []) {
    const key = [...statements.keys()].find((k) => k.toLowerCase() === v.statement.toLowerCase());
    if (key === 'outcome') throw new LoomError('The outcome is where the steps lead. Only variations have a place.');
    if (!key) throw new LoomError(`${scenario} has no variation "${v.statement}". It has: ${[...statements.keys()].filter((k) => k !== 'outcome').join(', ') || 'none'}.`);
    if (placed.has(statements.get(key)!)) throw new LoomError(`${key} is placed twice. Name the step where it first differs.`);
    placed.add(statements.get(key)!);
    if (v.at_step > count) throw new LoomError(`${key} is placed at step ${v.at_step}, but there are only ${count}.`);
    if ((v.goes === 'back') !== (v.back_to !== undefined)) throw new LoomError(`${key}: "back_to" names the step it goes back to, and belongs to "back" only.`);
    if (v.back_to !== undefined && v.back_to > v.at_step) throw new LoomError(`${key} cannot go back from step ${v.at_step} to step ${v.back_to}.`);
    await tx.query('insert into version_branch values ($1, $2, $3, $4, $5)', [version, statements.get(key), v.at_step, v.goes, v.back_to ?? null]);
  }
  for (const n of input.leads_to ?? []) {
    const { id } = graph.find(n.scenario, 'scenario');
    if (id === scenario) throw new LoomError('A scenario cannot lead to itself. Use "back" for a variation that repeats a step.');
    await tx.query('insert into version_next values ($1, $2, $3) on conflict do nothing', [version, id, n.when ?? '']);
  }
}

export async function copyFlow(tx: Tx, from: number, to: number) {
  await tx.query('insert into version_step select $2, position, who, does, receiver, source from version_step where version_id = $1', [from, to]);
  await tx.query('insert into version_branch select $2, statement_id, at_step, goes, back_to from version_branch where version_id = $1', [from, to]);
  await tx.query('insert into version_next select $2, scenario_id, condition from version_next where version_id = $1', [from, to]);
}

export const sameFlow = (a: Content, b: Content) => JSON.stringify(flowAsSent(a)) === JSON.stringify(flowAsSent(b));

/** The scenarios of a process and what leads where. One that it leads to in another process is `outside`. */
export async function processFlow(tx: Tx, graph: Graph, process: string) {
  const order = new Map((await rows(tx, "select l.item_id, n.scenario_id, l.position from version_link l join scenario_now n on n.id = l.version_id where l.kind = 'process' and l.item_id = $1", [process])).map((l) => [l.scenario_id, l.position as number]));
  const live = (c: Content) => !['withdrawn', 'retired'].includes(c.state);
  const inside = (await currentContents(tx, await scenariosLinkedTo(tx, [process], ['process']))).filter((c) => c.processes.includes(process) && live(c))
    .toSorted((a, b) => (order.get(a.scenario_id) ?? 0) - (order.get(b.scenario_id) ?? 0));
  if (!inside.some((c) => c.next.length)) return undefined;
  const ids = new Set(inside.map((c) => c.scenario_id));
  const outside = (await currentContents(tx, inside.flatMap((c) => c.next.map((n) => n.scenario_id)).filter((id) => !ids.has(id)))).filter(live);
  const all = [...inside, ...outside];
  const levels = await evidenceLevels(tx, all);
  const products = graph.from(process, 'serves').map((p) => graph.brief(p));
  const count = (c: Content, product?: string) => {
    const list = c.statements.filter((s) => !product || [null, product].includes(onlyFor(c, s)));
    return { statements: list.length, looks_wrong: list.filter((s) => s.wrong.length).length };
  };
  return {
    // Only where it makes a difference.
    ...(inside.some((c) => c.statements.some((s) => s.product_id)) && { products }),
    scenarios: all.map((c) => ({
      ...graph.brief(c.scenario_id), ...count(c), evidence_level: levels.get(c.id),
      ...(c.statements[0]?.product_id && { only_for: graph.brief(c.statements[0].product_id) }),
      ...(c.statements.some((s) => s.product_id) && { by_product: Object.fromEntries(products.map((p) => [p.id, count(c, p.id)])) }),
      ...(!ids.has(c.scenario_id) && { outside: c.processes.map((p) => graph.brief(p)) }),
    })),
    leads: inside.flatMap((c) => c.next.filter((n) => all.some((o) => o.scenario_id === n.scenario_id))
      .map((n) => ({ from: c.scenario_id, to: n.scenario_id, when: n.condition || undefined }))),
  };
}

/** Names of those who act, as used elsewhere in the same processes, so that one party does not get two names. */
export const partiesNear = async (tx: Tx, processes: string[], except: string) => (await rows<{ name: string }>(
  tx,
  `select name from version_link l join scenario_now n on n.id = l.version_id join version_step s on s.version_id = n.id
     cross join lateral (values (s.who), (s.receiver)) x(name)
   where l.kind = 'process' and l.item_id = any($1) and n.scenario_id <> $2 and name <> '' group by name order by count(*) desc, name limit 20`,
  [processes, except],
)).map((r) => r.name);
