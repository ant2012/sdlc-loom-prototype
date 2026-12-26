// The company as trees. A branch is read only when someone opens it.
import { LoomError, rows, type Tx } from './db.ts';
import { Graph, PAGE, unique, type Brief, type Item, type ItemKind, type Page } from './graph.ts';
import { coverageOf, findScenarios, withTalkInside, type Conversations, type Coverage } from './scenarios.ts';

export type Branch = Brief & {
  kind: ItemKind; can_open: boolean; note?: string; coverage?: Coverage; missing?: string[]; conversations?: Conversations;
  /** For a process: the other products it serves. */
  serves?: Brief[];
  /** For a scenario that is only about some of the products its processes serve, and for a process that serves only some of those of the larger one. */
  only_for?: Brief[];
};

const views = {
  business: ['domain', 'product', 'process'],
  systems: ['system'],
  people: ['team', 'person'],
} satisfies Record<string, ItemKind[]>;

/** Items that are not below another one. */
function top(graph: Graph, view: keyof typeof views): Item[] {
  const isTop = (i: Item) => {
    if (i.kind === 'person') return !graph.teamsOf(i.id).length;
    // A process is only in the products it serves, and through them in domains.
    return !graph.to(i.id, 'parent_of').length && (i.kind !== 'process' || !graph.products(i.id).length);
  };
  return views[view].flatMap((kind) => [...graph.items.values()].filter((i) => i.kind === kind && isTop(i)));
}

/** The processes that serve a product. One inside another process is shown there. */
function servedBy(graph: Graph, product: string): string[] {
  const top = (id: string): string => {
    const parent = graph.parentOf(id);
    return parent && graph.products(parent).includes(product) ? top(parent) : id;
  };
  return unique(graph.to(product, 'serves').map(top));
}

function below(graph: Graph, item: Item): string[] {
  switch (item.kind) {
    case 'domain': case 'process': return graph.from(item.id, 'parent_of');
    // A process that serves several products is in each of them.
    case 'product': return servedBy(graph, item.id);
    case 'system': return graph.from(item.id, 'consists_of');
    // The contracts it offers. Its scenarios follow them, but they are not in the graph.
    case 'module': return graph.from(item.id, 'exposes');
    case 'team': return [...graph.from(item.id, 'parent_of'), ...graph.peopleIn(item.id)];
    case 'person': return graph.teamsOf(item.id);
    default: return [];
  }
}

/** All items in one, at any depth, in the order of the tree. */
export function everythingIn(graph: Graph, id: string): string[] {
  const found = new Set<string>();
  const open = (item: Item) => {
    for (const next of below(graph, item)) {
      if (found.has(next)) continue;
      found.add(next);
      // A person is in a team, not the other way round.
      if (graph.item(next).kind !== 'person') open(graph.item(next));
    }
  };
  open(graph.item(id));
  return [...found];
}

export async function readTree(tx: Tx, input: { view?: string; under?: string; skip?: number }): Promise<Page<Branch>> {
  const graph = await Graph.load(tx);
  const skip = input.skip ?? 0;
  const parent = input.under ? graph.find(input.under) : undefined;
  if (!parent && !(input.view! in views)) throw new LoomError(`"view" is one of: ${Object.keys(views).join(', ')}.`);
  const list = parent ? below(graph, parent).map((id) => graph.item(id)) : top(graph, input.view as keyof typeof views);
  const page = list.slice(skip, skip + PAGE);
  const coverage = await coverageOf(tx, graph, page);
  const scenarios = parent?.kind === 'process' || parent?.kind === 'module' ? await findScenarios(tx, { [parent.kind]: parent.id, own: true, skip: Math.max(skip - list.length, 0) }) : undefined;
  return {
    total: list.length + (scenarios?.total ?? 0),
    found: await withTalkInside(tx, graph, [...page.map((i) => {
      const covered = coverage.get(i.id);
      const scenarios = covered ? covered.approved + covered.waiting_for_approval : 0;
      const missing = graph.gaps([i]).map((g) => g.missing);
      return {
        id: i.id, name: i.name, kind: i.kind,
        can_open: (['process', 'module'].includes(i.kind) && scenarios > 0) || (i.kind !== 'person' && below(graph, i).length > 0),
        ...(parent?.kind === 'team' && graph.from(i.id, 'leads').includes(parent.id) && { note: 'lead' }),
        ...(parent?.kind === 'team' && graph.from(i.id, 'product_owner_in').includes(parent.id) && !graph.from(i.id, 'leads').includes(parent.id) && { note: 'product owner' }),
        // Below a process, only what it does not have in common with the others is worth saying.
        ...(i.kind === 'process' && (parent?.kind !== 'process' ? { serves: graph.products(i.id).filter((p) => p !== parent?.id).map((p) => graph.brief(p)) }
          : graph.products(i.id).length < graph.products(parent.id).length && { only_for: graph.products(i.id).map((p) => graph.brief(p)) })),
        ...(covered && { coverage: covered }),
        ...(missing.length && { missing }),
      };
    }), ...(scenarios?.found ?? []).map((s) => ({ id: s.id, name: s.title, kind: 'scenario' as const, can_open: false, only_for: s.only_for, note: s.state === 'in_effect' ? undefined : s.state }))]),
  };
}

/** What an item is in, from the top down: the way to it in the trees. With several, the first one counts. */
export async function above(tx: Tx, id: string): Promise<Brief[]> {
  const [product] = await rows<Brief>(tx, 'select p.id, p.name from audience a join product p on p.id = a.product_id where a.id = $1', [id]);
  if (product) return [...await above(tx, product.id), product];
  const path: Brief[] = [];
  for (let at = id; ;) {
    const [parent] = await rows<Brief>(
      tx,
      `select i.id, i.name from link l join item i on i.id = case when l.kind in ('member_of', 'leads', 'product_owner_in', 'serves') then l.to_id else l.from_id end
       where l.to_id = $1 and l.kind in ('parent_of', 'consists_of', 'exposes') or l.from_id = $1 and l.kind in ('member_of', 'leads', 'product_owner_in', 'serves')
       order by l.kind = 'parent_of' desc, l.kind = 'leads' desc, l.event_id, length(i.id), i.id limit 1`,
      [at],
    );
    if (!parent) return path;
    path.unshift(parent);
    at = parent.id;
  }
}

/** A scenario is in its process, or in its module if it has none. */
export async function aboveScenario(tx: Tx, scenario: { processes: Brief[]; modules: Brief[] }): Promise<Brief[]> {
  const parent = scenario.processes[0] ?? scenario.modules[0];
  if (!parent) return [];
  const [{ name }] = await rows(tx, 'select name from item where id = $1', [parent.id]);
  return [...await above(tx, parent.id), { id: parent.id, name }];
}
