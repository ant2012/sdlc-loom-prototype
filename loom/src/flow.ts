// The order of things: where variations leave the normal way of a scenario, and which scenario comes next. The diagrams are drawn from this.
import type { Tx } from './db.ts';
import { rows } from './db.ts';
import { unique, type Graph } from './graph.ts';
import { currentContents, evidenceLevels, onlyAbout, scenariosLinkedTo, type Content } from './scenarios.ts';

/** What the statements that both versions have say about the order. The points are counted anew, so a new one between them moves none of the others. */
export function sameOrder(a: Content, b: Content) {
  const text = (s: Content['statements'][number]) => JSON.stringify([s.condition, s.result]);
  const both = new Set(a.statements.map(text).filter((t) => b.statements.some((s) => text(s) === t)));
  const order = (c: Content) => {
    const list = c.statements.filter((s) => both.has(text(s)));
    const points = unique(list.flatMap((s) => s.position ?? [])).sort((x, y) => x - y);
    return JSON.stringify(list.map((s) => [text(s), s.position === null ? null : points.indexOf(s.position), s.next]).sort());
  };
  return order(a) === order(b);
}

/**
 * What leads to what in a process: its own scenarios, and each process directly inside it as one box. What happens in such a box is worked out from the scenarios in it and below it.
 * Links to what is not in the process are left out. Without any link and any process inside, there is nothing to draw.
 */
export async function processFlow(tx: Tx, graph: Graph, process: string) {
  const order = new Map((await rows(tx, 'select n.scenario_id, l.position from version_process l join scenario_now n on n.id = l.version_id where l.business_process_id = $1', [process])).map((l) => [l.scenario_id, l.position as number]));
  const parts = graph.from(process, 'parent_of');
  const below = new Map(parts.map((p) => [p, graph.withParts(p)]));
  const all = (await currentContents(tx, await scenariosLinkedTo(tx, [process, ...[...below.values()].flat()], ['process']))).filter((c) => !['withdrawn', 'retired'].includes(c.state));
  const own = all.filter((c) => c.processes.includes(process)).toSorted((a, b) => (order.get(a.scenario_id) ?? 0) - (order.get(b.scenario_id) ?? 0));
  const within = (part: string) => all.filter((c) => c.processes.some((x) => below.get(part)!.includes(x)));

  // A scenario that the process expects itself has a box of its own, also if a process inside expects it too.
  type Box = { id: string; at: string[]; scenarios: Map<string, Content>; part: boolean };
  const boxes: Box[] = [
    ...own.map((c) => ({ id: c.scenario_id, at: [process], scenarios: new Map([[c.scenario_id, c]]), part: false })),
    ...parts.map((p) => ({ id: p, at: below.get(p)!, scenarios: new Map(within(p).filter((c) => !own.includes(c)).map((c) => [c.scenario_id, c])), part: true })),
  ];
  const products = graph.from(process, 'serves').map((p) => graph.brief(p));
  const applies = (box: Box, c: Content, product: string) => c.applies.some((a) => box.at.includes(a.process) && a.product === product);
  const leads = boxes.flatMap((from) => boxes.filter((to) => to !== from).flatMap((to) => {
    // A scenario that both have is no way from one to the other.
    const ways = [...from.scenarios.values()].filter((c) => !to.scenarios.has(c.scenario_id)).flatMap((c) => c.statements.flatMap((s) => (
      unique(s.next).filter((n) => to.scenarios.has(n) && !from.scenarios.has(n)).map((n) => ({ c, s, next: to.scenarios.get(n)! })))));
    if (!ways.length) return [];
    const for_products = products.filter((p) => ways.some((w) => applies(from, w.c, p.id) && (!w.s.only_for.length || w.s.only_for.includes(p.id)) && applies(to, w.next, p.id)));
    return [{
      from: from.id, to: to.id,
      // Without a way from an expected outcome, only variations lead there.
      ...(!ways.some((w) => w.s.key === 'outcome') && { after: from.part ? unique(ways.map((w) => `${w.c.scenario_id} ${w.s.key}`)) : unique(ways.map((w) => w.s.key)) }),
      ...(from.part && { from_scenarios: unique(ways.map((w) => w.c.scenario_id)).map((id) => graph.brief(id)) }),
      ...(to.part && { to_scenarios: unique(ways.map((w) => w.next.scenario_id)).map((id) => ({ ...graph.brief(id), situation: to.scenarios.get(id)!.situation })) }),
      ...(for_products.length < products.length && { only_for: for_products }),
    }];
  }));
  if (!leads.length && !parts.length) return undefined;

  const levels = await evidenceLevels(tx, own);
  const count = (at: string[], list: Content[], product?: string) => {
    const here = list.filter((c) => !product || c.applies.some((a) => at.includes(a.process) && a.product === product));
    const statements = here.flatMap((c) => c.statements.filter((s) => !product || !s.only_for.length || s.only_for.includes(product)));
    return { scenarios: here.length, statements: statements.length, looks_wrong: statements.filter((s) => s.wrong.length).length };
  };
  const forScenario = (c: Content, product?: string) => { const { scenarios: _, ...rest } = count([process], [c], product); return rest; };
  // A process inside can serve fewer products than the one around it.
  const partDiffers = (p: string) => within(p).some((c) => differs(c) || products.some((x) => !c.applies.some((a) => below.get(p)!.includes(a.process) && a.product === x.id)));
  const differs = (c: Content) => onlyAbout(graph, c).length > 0 || c.statements.some((s) => s.only_for.length);
  return {
    // Only where it makes a difference.
    ...((own.some(differs) || parts.some(partDiffers)) && { products }),
    scenarios: own.map((c) => ({
      ...graph.brief(c.scenario_id), situation: c.situation, ...forScenario(c), evidence_level: levels.get(c.id),
      ...(onlyAbout(graph, c).length && { only_for: onlyAbout(graph, c).map((p) => graph.brief(p)) }),
      ...(differs(c) && { by_product: Object.fromEntries(products.map((p) => [p.id, forScenario(c, p.id)])) }),
    })),
    ...(parts.length && { parts: parts.map((p) => {
      const list = within(p);
      return { ...graph.brief(p), ...count(below.get(p)!, list), ...(partDiffers(p) && { by_product: Object.fromEntries(products.map((x) => [x.id, count(below.get(p)!, list, x.id)])) }) };
    }) }),
    leads,
  };
}
