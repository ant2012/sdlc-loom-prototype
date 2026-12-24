import { processFlow } from './steps.ts';
import { readContract } from './contracts.ts';
import { LoomError, rows, type Tx } from './db.ts';
import { Editor, Graph, PAGE, type Page, type Item, type ItemKind, type LinkKind } from './graph.ts';
import { readNeeds } from './needs.ts';
import { delegationsAbout } from './people.ts';
import { coverageOf, currentContents, messagesAbout, scenariosLinkedTo, withTalkInside, type Conversations, type Coverage } from './scenarios.ts';
import { readDecision } from './watch.ts';

type Named = { name: string; description?: string };

/** Counts what a describing call did, so the agent sees whether it repeated itself. */
class Report {
  added: { id: string; name: string }[] = [];
  already_there: { id: string; name: string }[] = [];
  #items = new Set<Item>();
  get items() {
    return this.#items;
  }
  note({ item, added }: { item: Item; added: boolean }) {
    this.#items.add(item);
    (added ? this.added : this.already_there).push({ id: item.id, name: item.name });
    return item;
  }
}

export async function describeOrganization(
  tx: Tx, event: number,
  input: {
    fictional: boolean; domains?: Named[]; people?: Named[];
    teams?: (Named & { type: 'dev' | 'business_ops'; lead?: string; members?: string[] })[];
  },
) {
  const edit = await Editor.open(tx, event);
  const report = new Report();
  const { fictional } = input;
  for (const d of input.domains ?? []) report.note(await edit.describe('domain', d.name, d));
  for (const p of input.people ?? []) report.note(await edit.describe('person', p.name, { ...p, fictional }));
  for (const t of input.teams ?? []) {
    const team = report.note(await edit.describe('team', t.name, { description: t.description, team_type: t.type, fictional }));
    if (t.lead) await edit.link('leads', edit.graph.find(t.lead, 'person'), team);
    for (const m of t.members ?? []) await edit.link('member_of', edit.graph.find(m, 'person'), team);
  }
  return { ...report, gaps: edit.graph.gaps(report.items) };
}

export async function describeProducts(
  tx: Tx, event: number,
  input: { fictional: boolean; audiences?: Named[]; products?: (Named & { domain?: string; owners?: string[]; built_on?: string[]; sold_with?: string[] })[] },
) {
  const edit = await Editor.open(tx, event);
  const { graph } = edit;
  const report = new Report();
  const items = [];
  for (const a of input.audiences ?? []) report.note(await edit.describe('audience', a.name, { ...a, fictional: input.fictional }));
  for (const p of input.products ?? []) {
    items.push(report.note(await edit.describe('product', p.name, { description: p.description, fictional: input.fictional })));
  }
  for (const [i, p] of (input.products ?? []).entries()) {
    if (p.domain) await edit.link('parent_of', graph.find(p.domain, 'domain'), items[i]);
    for (const o of p.owners ?? []) await edit.link('approves', graph.find(o, 'person', 'team'), items[i]);
    for (const b of p.built_on ?? []) await edit.link('built_on', items[i], graph.find(b, 'product'));
    for (const s of p.sold_with ?? []) {
      const other = graph.find(s, 'product');
      if (!graph.from(other.id, 'sold_with').includes(items[i].id)) await edit.link('sold_with', items[i], other);
    }
  }
  return { ...report, gaps: graph.gaps(report.items) };
}

export type ModuleInput = Named & {
  team?: string; depends_on?: string[]; exposes?: Named[]; uses?: string[]; not_covered?: string[];
};

export async function describeSystems(tx: Tx, event: number, input: { systems: (Named & { team?: string; modules?: ModuleInput[] })[] }) {
  const edit = await Editor.open(tx, event);
  const { graph } = edit;
  const report = new Report();
  const modules: { item: Item; system: Item; input: ModuleInput }[] = [];
  for (const s of input.systems) {
    const system = report.note(await edit.describe('system', s.name, s));
    if (s.team) await edit.link('delivers', graph.find(s.team, 'team'), system);
    for (const m of s.modules ?? []) {
      const described = await edit.describe('module', m.name, m, (i) => graph.to(i.id, 'consists_of').includes(system.id));
      const item = report.note(described);
      await edit.link('consists_of', system, item);
      modules.push({ item, system, input: m });
    }
  }
  // A system without modules is treated as a single module, so scenarios can always name one.
  for (const s of input.systems) {
    const system = graph.find(s.name, 'system');
    if (graph.from(system.id, 'consists_of').length) continue;
    const item = report.note(await edit.describe('module', s.name, { description: 'The whole system' }, () => false));
    await edit.link('consists_of', system, item);
  }
  // A plain name means a module of the same system first.
  const findModule = (name: string, system: Item) => {
    const near = graph.from(system.id, 'consists_of').map((id) => graph.item(id)).find((i) => i.name.toLowerCase() === name.trim().toLowerCase());
    return near ?? graph.find(name, 'module');
  };
  for (const { item, input: m } of modules) {
    for (const c of m.exposes ?? []) await edit.link('exposes', item, report.note(await edit.describe('contract', c.name, c)));
  }
  const not_covered = [];
  for (const { item, system, input: m } of modules) {
    if (m.team) await edit.link('delivers', graph.find(m.team, 'team'), item);
    for (const d of m.depends_on ?? []) await edit.link('depends_on', item, findModule(d, system));
    for (const c of m.uses ?? []) await edit.link('uses', item, graph.find(c, 'contract'));
    const saved = await addUncovered(tx, event, item, m.not_covered);
    if (saved) not_covered.push(saved);
  }
  return { ...report, ...(not_covered.length && { not_covered }), gaps: graph.gaps(report.items) };
}

export async function describeProcess(
  tx: Tx, event: number,
  input: Named & {
    fictional: boolean; domain?: string; owners?: string[]; stakeholders?: string[]; carried_out_by?: string[]; serves?: string[]; not_covered?: string[];
  },
) {
  const edit = await Editor.open(tx, event);
  const { graph } = edit;
  const report = new Report();
  const process = report.note(await edit.describe('process', input.name, input));
  if (input.domain) await edit.link('parent_of', graph.find(input.domain, 'domain'), process);
  for (const o of input.owners ?? []) await edit.link('approves', graph.find(o, 'person', 'team'), process);
  for (const s of input.stakeholders ?? []) await edit.link('has_stake', graph.find(s, 'person', 'team'), process);
  for (const t of input.carried_out_by ?? []) {
    const team = graph.find(t, 'team');
    if (team.team_type !== 'business_ops') throw new LoomError(`${team.name} is a dev team. Dev teams deliver through modules.`);
    await edit.link('delivers', team, process);
  }
  for (const p of input.serves ?? []) await edit.link('serves', process, graph.find(p, 'product'));
  const not_covered = await addUncovered(tx, event, process, input.not_covered);
  return { ...report, ...(not_covered && { not_covered: [not_covered] }), gaps: graph.gaps(report.items) };
}

/** Answers what was saved, so that an agent does not have to look it up. */
async function addUncovered(tx: Tx, event: number, item: Item, parts: string[] = []) {
  if (!parts.length) return;
  let added = 0;
  for (const part of parts) {
    const saved = await tx.query('insert into uncovered_part (item_id, description, event_id) values ($1, $2, $3) on conflict do nothing', [item.id, part, event]);
    added += saved.rowCount ?? 0;
  }
  const [{ total }] = await rows<{ total: number }>(tx, 'select count(*) as total from uncovered_part where item_id = $1', [item.id]);
  return { id: item.id, added, already_there: parts.length - added, total };
}

export async function correctItem(
  tx: Tx, event: number,
  input: { item: string; name?: string; description?: string; end_links?: { kind: LinkKind; other: string }[]; now_covered?: string[] },
) {
  const edit = await Editor.open(tx, event);
  const item = edit.graph.find(input.item);
  if (['scenario', 'proposal', 'decision', 'need'].includes(item.kind)) {
    throw new LoomError(`A ${item.kind} is not corrected directly. Use a proposal, so the people responsible can approve it.`);
  }
  if (input.name || input.description !== undefined) {
    await edit.correct(item, { name: input.name ?? item.name, description: input.description ?? item.description });
  }
  for (const { kind, other } of input.end_links ?? []) {
    const end = edit.graph.find(other);
    const outgoing = edit.graph.from(item.id, kind).includes(end.id);
    await edit.endLink(kind, outgoing ? item : end, outgoing ? end : item);
  }
  for (const part of input.now_covered ?? []) {
    const { rowCount } = await tx.query('delete from uncovered_part where item_id = $1 and description = $2', [item.id, part]);
    if (!rowCount) throw new LoomError(`${item.id} has no uncovered part "${part}".`);
  }
  return readItem(tx, item.id);
}

export type ItemRow = ReturnType<typeof showItem> & { coverage?: Coverage; conversations?: Conversations };

/** Names count more than descriptions, and the start of a name most. */
export async function findItems(tx: Tx, filter: { kind?: ItemKind; words?: string; skip?: number }): Promise<Page<ItemRow>> {
  const graph = await Graph.load(tx);
  const words = filter.words?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const text = words.join(' ');
  const rank = (i: Item) => {
    const name = graph.fullName(i.id).toLowerCase();
    if (i.id.toLowerCase() === text) return 0;
    if (i.name.toLowerCase().startsWith(text)) return 1;
    return words.every((w) => name.includes(w)) ? 2 : 3;
  };
  let list = [...graph.items.values()].filter((i) => !filter.kind || i.kind === filter.kind);
  if (words.length) {
    list = list
      .filter((i) => words.every((w) => `${i.id} ${graph.fullName(i.id)} ${i.description}`.toLowerCase().includes(w)))
      .map((item) => ({ item, rank: rank(item) })).sort((a, b) => a.rank - b.rank).map((r) => r.item);
  }
  const skip = filter.skip ?? 0;
  const page = list.slice(skip, skip + PAGE);
  const coverage = await coverageOf(tx, graph, page);
  return { total: list.length, found: await withTalkInside(tx, graph, page.map((i) => ({ ...showItem(graph, i), ...(coverage.has(i.id) && { coverage: coverage.get(i.id) }) }))) };
}

const showItem = (graph: Graph, i: Item) => ({
  id: i.id, kind: i.kind, name: graph.fullName(i.id), description: i.description || undefined,
  ...(i.team_type && { team_type: i.team_type }), ...(i.fictional && { fictional: true }),
});

export async function readItem(tx: Tx, ref: string) {
  const graph = await Graph.load(tx);
  const item = graph.find(ref);
  const need = item.kind === 'need' ? (await readNeeds(tx, graph, [item.id]))[0] : undefined;
  return {
    ...showItem(graph, item),
    ...(need && { need }),
    ...(item.kind === 'contract' && { contract: await readContract(tx, graph, item.id) }),
    ...(item.kind === 'decision' && { decision: await readDecision(tx, graph, item.id) }),
    ...(item.kind === 'process' && { products_differ: await differences(tx, graph, item.id), flow: await processFlow(tx, graph, item.id) }),
    ...(item.kind === 'system' && { what_is_left: await whatIsLeft(tx, graph, item.id) }),
    delegations: await delegationsAbout(tx, graph, item.id),
    links: graph.linksOf(item.id).map((l) => ({
      from: graph.brief(l.from_id), kind: l.label || l.kind, to: graph.brief(l.to_id),
    })),
    not_covered: (await rows(tx, 'select description from uncovered_part where item_id = $1 order by id', [item.id])).map((r) => r.description),
    messages: await messagesAbout(tx, graph, item.id),
  };
}

/** Where a process behaves differently for one of its products. */
async function differences(tx: Tx, graph: Graph, process: string) {
  const list = (await currentContents(tx, await scenariosLinkedTo(tx, [process], ['process']))).filter((c) => c.processes.includes(process) && !['withdrawn', 'retired'].includes(c.state));
  return list.flatMap((c) => c.statements.filter((s) => s.product_id).map((s) => ({
    product: graph.brief(s.product_id!), scenario: graph.brief(c.scenario_id), statement: s.key, when: s.condition, then: s.result,
  })));
}

/** A system can be switched off once other modules deliver all of this, or it is retired. */
async function whatIsLeft(tx: Tx, graph: Graph, system: string) {
  const modules = graph.from(system, 'consists_of');
  const list = (await currentContents(tx, await scenariosLinkedTo(tx, modules, ['module']))).filter((c) => c.modules.some((m) => modules.includes(m)) && ['agreed', 'in_effect'].includes(c.state));
  const only = list.filter((c) => c.modules.every((m) => modules.includes(m)));
  return {
    scenarios_it_delivers: list.length, of_these_only_here: only.length, first: only.slice(0, 20).map((c) => graph.brief(c.scenario_id)),
    contracts_others_use: modules.flatMap((m) => graph.from(m, 'exposes')).filter((c) => graph.to(c, 'uses').some((m) => !modules.includes(m))).map((c) => graph.brief(c)),
  };
}

/** Links that say who is responsible for one particular thing, or of a kind of the company's own, which Loom only shows. */
export async function linkItems(
  tx: Tx, event: number, input: { from: string; to: string; kind: 'approves' | 'delivers' | 'has_stake' | 'other'; label?: string; ends?: boolean },
) {
  const edit = await Editor.open(tx, event);
  const from = edit.graph.find(input.from);
  const to = edit.graph.find(input.to);
  if (input.ends) await edit.endLink(input.kind, from, to);
  else await edit.link(input.kind, from, to, input.label);
  return { from: edit.graph.brief(from.id), kind: input.label ?? input.kind, to: edit.graph.brief(to.id), ends: input.ends, gaps: edit.graph.gaps([to]) };
}
