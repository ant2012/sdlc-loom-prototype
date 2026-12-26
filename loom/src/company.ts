import { readContract } from './contracts.ts';
import { LoomError, row, rows, type Tx } from './db.ts';
import { Editor, Graph, PAGE, unique, type Item, type ItemKind, type LinkKind, type Page } from './graph.ts';
import { moduleVersion } from './delivery.ts';
import { readNeeds } from './needs.ts';
import { delegationsAbout } from './people.ts';
import { counting, coverageOf, currentContents, scenariosLinkedTo, withTalkInside, type Conversations, type Coverage } from './scenarios.ts';
import { processFlow, processParts } from './steps.ts';
import { everythingIn } from './tree.ts';

type Named = { name: string; description?: string };
type Described = Awaited<ReturnType<Editor['describe']>>;

/** Counts what a describing call did, so the agent sees whether it repeated itself. */
class Report {
  added: { id: string; name: string }[] = [];
  already_there: { id: string; name: string }[] = [];
  note({ id, name, added }: Described) {
    (added ? this.added : this.already_there).push({ id, name });
    return id;
  }
  gaps(graph: Graph) {
    return graph.gaps([...this.added, ...this.already_there].map((i) => graph.item(i.id)));
  }
}

/** Refuses a tree in which something would be above itself. */
function placeBelow(graph: Graph, item: string, parent: string) {
  for (let at: string | undefined = parent; at; at = graph.parentOf(at)) if (at === item) throw new LoomError(`${item} cannot be a part of ${parent}, because that is a part of it.`);
}

export type TeamInput = Named & {
  type?: 'dev' | 'business_ops'; part_of?: string; lead?: string; product_owners?: string[]; members?: string[]; others?: { person: string; role: string }[];
};

export async function describeOrganization(
  tx: Tx, input: { fictional: boolean; domains?: Named[]; people?: Named[]; roles?: { name: string; approves_for?: 'owns' | 'delivers' }[]; teams?: TeamInput[] },
) {
  const edit = await Editor.open(tx);
  const report = new Report();
  const { fictional } = input;
  for (const d of input.domains ?? []) report.note(await edit.describe('domain', d.name, { ...d, fictional }));
  for (const p of input.people ?? []) report.note(await edit.describe('person', p.name, { ...p, fictional }));
  for (const r of input.roles ?? []) {
    const known = await row(tx, 'select approves_for from role where lower(name) = lower($1)', [r.name]);
    if (known && known.approves_for !== (r.approves_for ?? null)) throw new LoomError(`The role "${r.name}" is there already, and approves for ${known.approves_for ? `what a team ${known.approves_for}` : 'nothing'}.`);
    if (!known) await tx.query('insert into role (name, approves_for) values ($1, $2)', [r.name, r.approves_for ?? null]);
  }
  for (const t of input.teams ?? []) {
    const same = edit.graph.named(t.name).find((i) => i.kind === 'team');
    if (t.type && same?.team_type && same.team_type !== t.type) throw new LoomError(`${same.id} "${same.name}" is already described as a ${same.team_type} team.`);
    report.note(await edit.describe('team', t.name, { description: t.description, fictional }, { type: t.type }));
  }
  await edit.reload();
  const { graph } = edit;
  for (const t of input.teams ?? []) {
    const team = graph.find(t.name, 'team').id;
    if (t.part_of) {
      const parent = graph.find(t.part_of, 'team').id;
      placeBelow(graph, team, parent);
      await tx.query('update team set parent_team_id = $2 where id = $1', [team, parent]);
      await edit.reload();
    }
    const person = (name: string) => graph.find(name, 'person').id;
    if (t.lead) await edit.addMember(team, person(t.lead), { approves_for: 'delivers' });
    for (const p of t.product_owners ?? []) await edit.addMember(team, person(p), { approves_for: 'owns' });
    for (const p of t.members ?? []) await edit.addMember(team, person(p), { approves_for: null });
    for (const o of t.others ?? []) await edit.addMember(team, person(o.person), { name: o.role });
  }
  await edit.reload();
  return { ...report, gaps: report.gaps(edit.graph) };
}

export async function describeProducts(
  tx: Tx,
  input: { fictional: boolean; audiences?: (Named & { product: string })[]; products?: (Named & { domain?: string; owners?: string[]; sold_with?: string[] })[] },
) {
  const edit = await Editor.open(tx);
  const report = new Report();
  const products: string[] = [];
  for (const p of input.products ?? []) {
    const domain = p.domain && edit.graph.find(p.domain, 'domain').id;
    if (!domain && !edit.graph.named(p.name).some((i) => i.kind === 'product')) throw new LoomError(`Every product is in a business domain. Say which one "${p.name}" belongs to. describe_organization adds domains.`);
    products.push(report.note(await edit.describe('product', p.name, { description: p.description, fictional: input.fictional }, { business_domain_id: domain })));
  }
  await edit.reload();
  const { graph } = edit;
  for (const [i, p] of (input.products ?? []).entries()) {
    const product = graph.item(products[i]!);
    for (const o of p.owners ?? []) await edit.makeResponsible(graph.find(o, 'person', 'team'), 'owns', product);
    for (const s of p.sold_with ?? []) {
      const parent = graph.find(s, 'product').id;
      if (parent === product.id) throw new LoomError('A product is not sold with itself.');
      if (await row(tx, 'select from product_sold_with where dependent_product_id = $1 and parent_product_id = $2', [parent, product.id])) {
        throw new LoomError(`${parent} is sold with ${product.id} already. It goes one way: the dependent product names the one it is sold with.`);
      }
      await tx.query('insert into product_sold_with (dependent_product_id, parent_product_id) values ($1, $2) on conflict do nothing', [product.id, parent]);
    }
  }
  for (const a of input.audiences ?? []) {
    const product = graph.find(a.product, 'product').id;
    const inside = new Set((await rows<{ id: string }>(tx, 'select id from audience where product_id = $1', [product])).map((x) => x.id));
    report.note(await edit.describe('audience', a.name, { description: a.description, fictional: input.fictional }, { product_id: product, ...(!graph.named(a.name).some((i) => inside.has(i.id)) && { is_everyone: false }) }, (i) => inside.has(i.id)));
  }
  await edit.reload();
  return { ...report, gaps: report.gaps(edit.graph) };
}

export type ModuleInput = Named & {
  team?: string; depends_on?: string[]; exposes?: (Named & { kind: 'api' | 'event' })[]; uses?: string[]; not_covered?: string[];
};

export async function describeSystems(tx: Tx, input: { systems: (Named & { version?: string; in_production?: boolean; team?: string; modules?: ModuleInput[] })[] }) {
  const edit = await Editor.open(tx);
  const report = new Report();
  const modules: { id: string; system: string; version?: string; in_production?: boolean; input: ModuleInput }[] = [];
  for (const s of input.systems) {
    const system = report.note(await edit.describe('system', s.name, s));
    const there = edit.graph.items.has(system) ? edit.graph.from(system, 'consists_of') : [];
    // A small system is a single module, so that scenarios can always name one.
    const list = s.modules?.length ? s.modules : there.length ? [] : [{ name: s.name, description: 'The whole system' }];
    for (const m of list as ModuleInput[]) {
      const id = report.note(await edit.describe('module', m.name, { description: m.description }, { system_id: system }, (i) => there.includes(i.id)));
      modules.push({ id, system, version: s.version, in_production: s.in_production, input: m });
    }
    await edit.reload();
    // A team named for the system delivers those of its modules that have none.
    if (s.team) for (const id of edit.graph.from(system, 'consists_of')) {
      const own = modules.find((m) => m.id === id)?.input.team;
      if (!own && !edit.graph.teamsBehind(id).length) await edit.makeResponsible(edit.graph.find(s.team, 'team'), 'delivers', edit.graph.item(id));
    }
  }
  const { graph } = edit;
  // A plain name means a module of the same system first.
  const findModule = (name: string, system: string) => {
    const near = graph.from(system, 'consists_of').map((id) => graph.item(id)).find((i) => i.name.toLowerCase() === name.trim().toLowerCase());
    return near ?? graph.find(name, 'module');
  };
  for (const { id, input: m } of modules) {
    for (const c of m.exposes ?? []) {
      const contract = report.note(await edit.describe('contract', c.name, c, { module_id: id, kind: c.kind }));
      if (c.description) await tx.query('insert into contract_version (contract_id, number, promise) select $1, 1, $2 where not exists (select from contract_version where contract_id = $1)', [contract, c.description]);
    }
  }
  await edit.reload();
  const not_covered = [];
  for (const { id, system, version, in_production, input: m } of modules) {
    if (m.team) await edit.makeResponsible(graph.find(m.team, 'team'), 'delivers', graph.item(id));
    const known = version ? await moduleVersion(tx, id, version, { released: in_production })
      : (await row<{ id: number }>(tx, 'select max(id) as id from module_version where module_id = $1', [id]))!.id;
    if (!known && (m.depends_on?.length || m.uses?.length)) throw new LoomError(`What a module needs is recorded for a version of it. Say in "version" which version of ${graph.item(system).name} you describe.`);
    for (const d of m.depends_on ?? []) {
      const other = findModule(d, system).id;
      if (other === id) throw new LoomError(`${id} cannot depend on itself.`);
      await tx.query('insert into module_dependency (module_version_id, depends_on_module_id) values ($1, $2) on conflict do nothing', [known, other]);
    }
    for (const c of m.uses ?? []) {
      const contract = edit.graph.find(c, 'contract').id;
      const added = await tx.query(
        `insert into contract_use (module_version_id, contract_version_id) select $1, v.id from contract_version_now v where v.contract_id = $2 and v.counts order by v.number desc limit 1 on conflict do nothing`, [known, contract],
      );
      if (!added.rowCount && !await row(tx, 'select from contract_version_now where contract_id = $1 and counts', [contract])) throw new LoomError(`Nothing says yet what ${contract} promises. Use describe_contract first.`);
    }
    const saved = await addUncovered(tx, graph.item(id), m.not_covered);
    if (saved) not_covered.push(saved);
  }
  await edit.reload();
  return { ...report, ...(not_covered.length && { not_covered }), gaps: report.gaps(edit.graph) };
}

export async function describeProcess(
  tx: Tx,
  input: Named & {
    fictional: boolean; part_of?: string; position?: number; owners?: string[]; stakeholders?: string[]; carried_out_by?: string[]; serves?: string[]; not_covered?: string[];
  },
) {
  const edit = await Editor.open(tx);
  const report = new Report();
  const id = report.note(await edit.describe('process', input.name, input, { position: input.position }));
  await edit.reload();
  const { graph } = edit;
  const process = graph.item(id);
  if (input.part_of) {
    const parent = graph.find(input.part_of, 'process').id;
    placeBelow(graph, id, parent);
    await tx.query('update business_process set parent_process_id = $2 where id = $1', [id, parent]);
  }
  for (const o of input.owners ?? []) await edit.makeResponsible(graph.find(o, 'person', 'team'), 'owns', process);
  for (const s of input.stakeholders ?? []) await tx.query('insert into stake (team_id, business_process_id) values ($1, $2) on conflict do nothing', [graph.find(s, 'team').id, id]);
  for (const t of input.carried_out_by ?? []) await edit.makeResponsible(graph.find(t, 'team'), 'delivers', process);
  for (const p of input.serves ?? []) await tx.query('insert into process_product (business_process_id, product_id) values ($1, $2) on conflict do nothing', [id, graph.find(p, 'product').id]);
  const not_covered = await addUncovered(tx, process, input.not_covered);
  await edit.reload();
  return { ...report, ...(not_covered && { not_covered: [not_covered] }), gaps: report.gaps(edit.graph) };
}

const uncoveredIn = (item: Item) => (item.kind === 'module' ? 'module_id' : 'business_process_id');

/** Answers what was saved, so that an agent does not have to look it up. */
async function addUncovered(tx: Tx, item: Item, parts: string[] = []) {
  if (!parts.length) return;
  let added = 0;
  for (const part of parts) {
    const saved = await tx.query(`insert into uncovered_part (${uncoveredIn(item)}, description) values ($1, $2) on conflict do nothing`, [item.id, part]);
    added += saved.rowCount ?? 0;
  }
  const [{ total }] = await rows<{ total: number }>(tx, `select count(*) as total from uncovered_part where ${uncoveredIn(item)} = $1`, [item.id]);
  return { id: item.id, added, already_there: parts.length - added, total };
}

export async function correctItem(
  tx: Tx, input: { item: string; name?: string; description?: string; end_links?: { kind: LinkKind; other: string }[]; now_covered?: string[] },
) {
  const edit = await Editor.open(tx);
  const item = edit.graph.find(input.item);
  if (['scenario', 'proposal', 'need'].includes(item.kind)) {
    throw new LoomError(`A ${item.kind} is not corrected directly. Use a proposal, so the people responsible can approve it.`);
  }
  if (input.name || input.description !== undefined) await edit.correct(item, input);
  for (const { kind, other } of input.end_links ?? []) {
    const end = edit.graph.find(other);
    const outgoing = edit.graph.from(item.id, kind).includes(end.id);
    await edit.endLink(kind, outgoing ? item : end, outgoing ? end : item);
  }
  for (const part of input.now_covered ?? []) {
    const { rowCount } = await tx.query(`delete from uncovered_part where ${uncoveredIn(item)} = $1 and description = $2`, [item.id, part]);
    if (!rowCount) throw new LoomError(`${item.id} has no uncovered part "${part}".`);
  }
  return readItem(tx, item.id);
}

export type ItemRow = ReturnType<typeof showItem> & { coverage?: Coverage; conversations?: Conversations };

/** Names count more than descriptions, and the start of a name most. */
export async function findItems(tx: Tx, filter: { kind?: ItemKind; words?: string; inside?: string; skip?: number }): Promise<Page<ItemRow>> {
  const graph = await Graph.load(tx);
  const words = filter.words?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const text = words.join(' ');
  const rank = (i: Item) => {
    const name = graph.fullName(i.id).toLowerCase();
    if (i.id.toLowerCase() === text) return 0;
    if (i.name.toLowerCase().startsWith(text)) return 1;
    return words.every((w) => name.includes(w)) ? 2 : 3;
  };
  let list = (filter.inside ? everythingIn(graph, graph.find(filter.inside).id).map((id) => graph.item(id)) : [...graph.items.values()]).filter((i) => !filter.kind || i.kind === filter.kind);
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
    ...(item.kind === 'process' && { products_differ: await differences(tx, graph, item.id), flow: await processFlow(tx, graph, item.id), parts: await processParts(tx, graph, item.id) }),
    ...(item.kind === 'system' && { what_is_left: await whatIsLeft(tx, graph, item.id) }),
    ...(item.kind === 'product' && {
      built_on: await builtOn(tx, graph, item.id),
      audiences: (await rows(tx, 'select id, users from audience where product_id = $1 order by is_everyone desc, users', [item.id])).map((a) => ({ id: a.id, name: a.users })),
    }),
    ...(item.kind === 'module' && {
      versions: await rows(tx, 'select name as version, changes, released_at, out_of_production_at from module_version where module_id = $1 order by id desc', [item.id]),
    }),
    ...(['product', 'process', 'module', 'team'].includes(item.kind) && { approvers: approversOf(graph, item).map((p) => graph.brief(p)) }),
    delegations: await delegationsAbout(tx, graph, item.id),
    links: graph.linksOf(item.id).map((l) => ({ from: graph.brief(l.from_id), kind: l.kind, to: graph.brief(l.to_id) })),
    // Who is responsible for a subprocess can be said further up.
    ...(item.kind === 'process' && graph.parentOf(item.id) && {
      responsible: (['owns', 'delivers'] as const).flatMap((kind) => graph.responsible(item.id, kind).map((r) => ({ team: graph.brief(r.team), kind, ...(r.about !== item.id && { from: graph.brief(r.about) }) }))),
    }),
    not_covered: (await rows(tx, 'select description from uncovered_part where $1 in (business_process_id, module_id) order by id', [item.id])).map((r) => r.description),
  };
}

/** Who is accountable for it. For a team, those in it who approve. */
const approversOf = (graph: Graph, item: Item) => (item.kind === 'team' ? unique([...graph.to(item.id, 'leads'), ...graph.to(item.id, 'product_owner_in')])
  : unique((['owns', 'delivers'] as const).flatMap((kind) => graph.responsible(item.id, kind)).flatMap((r) => graph.approversFor(r)).map((a) => a.person)));

/** Where a process behaves differently for one of its products. */
async function differences(tx: Tx, graph: Graph, process: string) {
  const list = (await currentContents(tx, await scenariosLinkedTo(tx, [process], ['process']))).filter((c) => c.processes.includes(process) && !['withdrawn', 'retired'].includes(c.state));
  return list.flatMap((c) => c.statements.flatMap((s) => s.only_for.map((product) => ({
    product: graph.brief(product), scenario: graph.brief(c.scenario_id), statement: s.key, when: s.condition, then: s.result,
  }))));
}

/** A product is built on another one if one of its scenarios depends on a scenario that only applies to the other. */
async function builtOn(tx: Tx, graph: Graph, product: string) {
  const mine = (await currentContents(tx, await scenariosLinkedTo(tx, graph.to(product, 'serves'), ['process']))).filter((c) => c.products.includes(product) && counting.includes(c.state));
  const needed = await currentContents(tx, mine.flatMap((c) => c.refers_to));
  return unique(needed.filter((c) => counting.includes(c.state) && !c.products.includes(product)).flatMap((c) => c.products)).map((p) => graph.brief(p));
}

/** A system can be switched off once other modules deliver all of this, or it is retired. */
async function whatIsLeft(tx: Tx, graph: Graph, system: string) {
  const modules = graph.from(system, 'consists_of');
  const list = (await currentContents(tx, await scenariosLinkedTo(tx, modules, ['module']))).filter((c) => c.modules.some((m) => modules.includes(m)) && counting.includes(c.state));
  const only = list.filter((c) => c.modules.every((m) => modules.includes(m)));
  return {
    scenarios_it_delivers: list.length, of_these_only_here: only.length, first: only.slice(0, 20).map((c) => graph.brief(c.scenario_id)),
    contracts_others_use: modules.flatMap((m) => graph.from(m, 'exposes')).filter((c) => graph.to(c, 'uses').some((m) => !modules.includes(m))).map((c) => graph.brief(c)),
  };
}

/** Says that a team is responsible for one particular thing, or has a stake in a process. */
export async function linkItems(tx: Tx, input: { from: string; to: string; kind: 'owns' | 'delivers' | 'has_stake'; ends?: boolean }) {
  const edit = await Editor.open(tx);
  const from = edit.graph.find(input.from, 'person', 'team');
  const to = edit.graph.find(input.to);
  if (input.ends) await edit.endLink(input.kind, from, to);
  else if (input.kind !== 'has_stake') await edit.makeResponsible(from, input.kind, to);
  else if (from.kind !== 'team' || to.kind !== 'process') throw new LoomError('A team has a stake in a business process.');
  else await tx.query('insert into stake (team_id, business_process_id) values ($1, $2) on conflict do nothing', [from.id, to.id]);
  await edit.reload();
  return { from: edit.graph.brief(from.id), kind: input.kind, to: edit.graph.brief(to.id), ends: input.ends, gaps: edit.graph.gaps([edit.graph.item(to.id)]) };
}
