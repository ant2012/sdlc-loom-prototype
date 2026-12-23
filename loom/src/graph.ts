import { LoomError, rows, type Tx } from './db.ts';

export type ItemKind =
  | 'domain' | 'product' | 'process' | 'person' | 'team' | 'system' | 'module' | 'contract'
  | 'scenario' | 'need' | 'proposal' | 'decision' | 'audience';

export type LinkKind =
  | 'parent_of' | 'member_of' | 'leads' | 'approves' | 'delivers' | 'has_stake' | 'serves'
  | 'built_on' | 'sold_with' | 'consists_of' | 'depends_on' | 'exposes' | 'uses' | 'excused_from' | 'other';

export type Item = {
  id: string; kind: ItemKind; name: string; description: string; fictional: boolean; team_type: string | null; event_id: number;
};
type Link = { kind: LinkKind; from_id: string; to_id: string; label?: string };

const anything: ItemKind[] = ['domain', 'product', 'process', 'person', 'team', 'system', 'module', 'contract', 'scenario', 'need', 'proposal', 'decision', 'audience'];

const allowed: Record<LinkKind, [ItemKind[], ItemKind[]]> = {
  parent_of: [['domain'], ['product', 'process']],
  member_of: [['person'], ['team']],
  leads: [['person'], ['team']],
  approves: [['person', 'team'], ['product', 'process', 'system', 'module', 'scenario', 'contract', 'decision']],
  delivers: [['team'], ['process', 'system', 'module', 'scenario']],
  has_stake: [['person', 'team'], ['process']],
  serves: [['process'], ['product']],
  built_on: [['product'], ['product']],
  sold_with: [['product'], ['product']],
  consists_of: [['system'], ['module']],
  depends_on: [['module'], ['module']],
  exposes: [['module'], ['contract']],
  uses: [['module'], ['contract']],
  excused_from: [['person'], ['product', 'process', 'system', 'module', 'scenario', 'contract', 'decision']],
  other: [anything, anything],
};

const prefixes: Record<ItemKind, string> = {
  domain: 'DO', product: 'PD', process: 'BP', person: 'PE', team: 'TE', system: 'SY', module: 'MO', contract: 'CO',
  scenario: 'SC', need: 'UN', proposal: 'PP', decision: 'DE', audience: 'AU',
};

export type Brief = { id: string; name: string };

/** All items and their current links, loaded at once. Content of scenarios is not part of it. */
export class Graph {
  items = new Map<string, Item>();
  /** For each item, what it is linked to and from, by kind. */
  private out = new Map<string, Map<LinkKind, string[]>>();
  private in = new Map<string, Map<LinkKind, string[]>>();
  private byName = new Map<string, Set<Item>>();
  /** Links of a company's own kind. No rule looks at them. */
  private others: Link[] = [];
  /** Who approves instead of whom, for one thing. */
  private delegates = new Map<string, string>();

  static async load(tx: Tx) {
    const graph = new Graph();
    for (const item of await rows<Item>(tx, 'select * from item order by length(id), id')) graph.addItem(item);
    for (const link of await rows<Link>(tx, 'select kind, from_id, to_id, label from link where ended_event is null order by id')) graph.addLink(link);
    for (const d of await rows(tx, 'select from_person, to_person, item_id from delegation where ended_event is null')) {
      graph.delegates.set(`${d.from_person} ${d.item_id}`, d.to_person);
    }
    return graph;
  }

  addItem(item: Item) {
    this.items.set(item.id, item);
    const name = item.name.toLowerCase();
    this.byName.set(name, (this.byName.get(name) ?? new Set()).add(item));
  }

  rename(item: Item, name: string) {
    this.byName.get(item.name.toLowerCase())?.delete(item);
    item.name = name;
    this.addItem(item);
  }

  addLink({ kind, from_id, to_id, label }: Link) {
    if (kind === 'other') return void this.others.push({ kind, from_id, to_id, label });
    for (const [side, id, other] of [[this.out, from_id, to_id], [this.in, to_id, from_id]] as const) {
      const kinds = side.get(id) ?? new Map<LinkKind, string[]>();
      side.set(id, kinds.set(kind, [...(kinds.get(kind) ?? []), other]));
    }
  }

  removeLink({ kind, from_id, to_id }: Link) {
    if (kind === 'other') this.others = this.others.filter((l) => l.from_id !== from_id || l.to_id !== to_id);
    for (const [side, id, other] of [[this.out, from_id, to_id], [this.in, to_id, from_id]] as const) {
      const kinds = side.get(id);
      kinds?.set(kind, (kinds.get(kind) ?? []).filter((x) => x !== other));
    }
  }

  linksOf(id: string): Link[] {
    return [
      ...[...(this.out.get(id) ?? [])].flatMap(([kind, ids]) => ids.map((to_id) => ({ kind, from_id: id, to_id }))),
      ...[...(this.in.get(id) ?? [])].flatMap(([kind, ids]) => ids.map((from_id) => ({ kind, from_id, to_id: id }))),
      ...this.others.filter((l) => l.from_id === id || l.to_id === id),
    ];
  }

  to(id: string, kind: LinkKind): string[] {
    return this.in.get(id)?.get(kind) ?? [];
  }

  from(id: string, kind: LinkKind): string[] {
    return this.out.get(id)?.get(kind) ?? [];
  }

  /** Items with exactly this name. A module is also found as "System / Module". */
  named(name: string): Item[] {
    const wanted = name.trim().toLowerCase();
    const plain = [...(this.byName.get(wanted) ?? [])];
    const cut = wanted.indexOf(' / ');
    const modules = cut < 0 ? [] : [...(this.byName.get(wanted.slice(cut + 3)) ?? [])].filter((i) => this.fullName(i.id).toLowerCase() === wanted);
    return unique([...plain, ...modules]);
  }

  item(id: string): Item {
    const item = this.items.get(id);
    if (!item) throw new LoomError(`There is no ${id} in Loom.`);
    return item;
  }

  brief(id: string): Brief {
    return { id, name: this.fullName(id) };
  }

  /** Modules of different systems can have the same name, so theirs starts with the system. */
  fullName(id: string) {
    const item = this.item(id);
    const system = item.kind === 'module' && this.to(id, 'consists_of')[0];
    return system ? `${this.item(system).name} / ${item.name}` : item.name;
  }

  /** Finds an item by its ID or its exact name. */
  find(ref: string, ...kinds: ItemKind[]): Item {
    const what = kinds.join(' or ') || 'item';
    const byId = this.items.get(ref.trim().toUpperCase());
    if (byId) {
      if (kinds.length && !kinds.includes(byId.kind)) throw new LoomError(`${byId.id} is a ${byId.kind}, not a ${what}.`);
      return byId;
    }
    const found = this.named(ref).filter((i) => !kinds.length || kinds.includes(i.kind));
    if (found.length > 1) {
      throw new LoomError(`"${ref}" can mean ${found.map((i) => `${i.id} (${this.fullName(i.id)})`).join(', ')}. Use the ID.`);
    }
    if (!found[0]) throw new LoomError(`There is no ${what} called "${ref}".`);
    return found[0];
  }

  /** Teams give their approval through their lead. */
  private asPeople(ids: string[]) {
    return ids.flatMap((id) => (this.item(id).kind === 'team' ? this.to(id, 'leads') : [id]));
  }

  /** The person who approves for this person about one of these things: themselves, or somebody they delegated it to. */
  standsFor(person: string, ...things: string[]) {
    for (const thing of things) {
      const delegate = this.delegates.get(`${person} ${thing}`);
      if (delegate) return delegate;
    }
    return person;
  }

  /** Those who are accountable, with the person who approves for each. */
  accountable(id: string) {
    return unique(this.asPeople(this.to(id, 'approves'))).map((person) => ({ person, approves: this.standsFor(person, id) }));
  }

  leadsOf(team: string, about: string = team) {
    return unique(this.to(team, 'leads')).map((person) => ({ person, approves: this.standsFor(person, about, team) }));
  }

  owners(id: string) {
    return unique(this.accountable(id).map((a) => a.approves));
  }

  /** A module without a team belongs to the team of its system. */
  teamsBehind(id: string): string[] {
    const teams = this.to(id, 'delivers');
    if (teams.length || this.item(id).kind !== 'module') return teams;
    return this.to(id, 'consists_of').flatMap((system) => this.to(system, 'delivers'));
  }

  /** The people an agent or a person speaks for: a person, or the leads of a team. */
  peopleOf(id: string) {
    return this.asPeople([id]);
  }

  teamsOf(person: string) {
    return unique([...this.from(person, 'member_of'), ...this.from(person, 'leads')]);
  }

  /** Everything a person or team has to do with. Wider than what they approve. */
  concerns(id: string): string[] {
    const teams = this.item(id).kind === 'team' ? [id] : this.teamsOf(id);
    const who = [id, ...teams, ...(this.item(id).kind === 'team' ? this.peopleOf(id) : [])];
    const all = who.flatMap((w) => [...this.from(w, 'approves'), ...this.from(w, 'has_stake'), ...this.from(w, 'delivers')]);
    const excused = this.from(id, 'excused_from');
    const lent = [...this.delegates].filter(([, to]) => to === id).map(([key]) => key.split(' ')[1]!);
    return unique([
      ...lent, ...lent.flatMap((i) => [...this.to(i, 'serves'), ...this.from(i, 'delivers'), ...this.from(i, 'consists_of')]),
      ...teams, ...all,
      ...all.flatMap((i) => this.to(i, 'serves')),
      ...all.flatMap((i) => this.from(i, 'consists_of')).filter((m) => this.teamsBehind(m).some((t) => teams.includes(t))),
    ]).filter((i) => !excused.includes(i));
  }

  /** What nobody is responsible for, among these items or all. */
  gaps(among: Iterable<Item> = this.items.values()) {
    const gaps: { item: Brief; missing: string }[] = [];
    for (const { id, kind } of among) {
      const add = (missing: string) => gaps.push({ item: this.brief(id), missing });
      if ((kind === 'product' || kind === 'process') && !this.owners(id).length) add('Nobody can approve changes to it');
      if ((kind === 'system' || kind === 'module') && !this.teamsBehind(id).length) add('No team is responsible for it');
      if (kind === 'team' && !this.to(id, 'leads').length) add('It has no lead');
      // Inside a team this holds up nothing: the lead can still approve.
      const team = this.to(id, 'delivers')[0];
      const members = team ? unique([...this.to(team, 'member_of'), ...this.to(team, 'leads')]) : [];
      const excused = this.to(id, 'excused_from');
      if (members.length && members.every((m) => excused.includes(m))) add(`Nobody in ${this.item(team!).name} is left for it`);
    }
    return gaps;
  }
}

/** One page of a list. Every list that can grow long is given in pages, with the total. */
export type Page<T> = { total: number; found: T[] };
export const PAGE = 50;

export const unique = <T>(list: T[]) => [...new Set(list)];

/** Changes to items and links, within one action. Keeps the graph in step with the database. */
export class Editor {
  tx: Tx;
  event: number;
  graph: Graph;

  constructor(tx: Tx, event: number, graph: Graph) {
    this.tx = tx;
    this.event = event;
    this.graph = graph;
  }

  static async open(tx: Tx, event: number) {
    return new Editor(tx, event, await Graph.load(tx));
  }

  async add(kind: ItemKind, name: string, more: { description?: string; fictional?: boolean; team_type?: string } = {}) {
    const [added] = await rows<Item>(
      this.tx,
      `insert into item (id, kind, name, description, fictional, team_type, event_id)
       values ($1 || '-' || nextval('item_number'), $2, $3, $4, $5, $6, $7) returning *`,
      [prefixes[kind], kind, name.trim(), more.description ?? '', more.fictional ?? false, more.team_type ?? null, this.event],
    );
    this.graph.addItem(added);
    return added;
  }

  /** Adds an item, or updates the one that already has this name. */
  async describe(
    kind: ItemKind,
    name: string,
    more: { description?: string; fictional?: boolean; team_type?: string },
    among: (item: Item) => boolean = () => true,
  ) {
    const same = this.graph.named(name).find((i) => i.kind === kind && i.name.toLowerCase() === name.trim().toLowerCase() && among(i));
    if (!same) return { item: await this.add(kind, name, more), added: true };
    if (more.team_type && more.team_type !== same.team_type) {
      throw new LoomError(`${same.id} "${same.name}" is already described as a ${same.team_type} team.`);
    }
    if (more.description && more.description !== same.description) await this.correct(same, { description: more.description });
    return { item: same, added: false };
  }

  async correct(item: Item, change: { name?: string; description?: string }) {
    if (change.name) this.graph.rename(item, change.name);
    if (change.description !== undefined) item.description = change.description;
    await this.tx.query('update item set name = $2, description = $3 where id = $1', [item.id, item.name, item.description]);
  }

  async link(kind: LinkKind, from: Item, to: Item, label = '') {
    const [fromKinds, toKinds] = allowed[kind];
    if (!fromKinds.includes(from.kind) || !toKinds.includes(to.kind)) {
      throw new LoomError(`A ${from.kind} cannot be linked to a ${to.kind} as "${kind}".`);
    }
    if (from.id === to.id) throw new LoomError(`${from.id} cannot be linked to itself.`);
    if (!label && this.graph.from(from.id, kind).includes(to.id)) return;
    if ((kind === 'other') !== !!label) throw new LoomError('A link of the kind "other" needs a label, and only that kind has one.');
    await this.tx.query(
      'insert into link (kind, from_id, to_id, event_id, label) values ($1, $2, $3, $4, $5) on conflict do nothing', [kind, from.id, to.id, this.event, label],
    );
    this.graph.addLink({ kind, from_id: from.id, to_id: to.id, label });
  }

  async endLink(kind: LinkKind, from: Item, to: Item) {
    const { rowCount } = await this.tx.query(
      'update link set ended_event = $4 where kind = $1 and from_id = $2 and to_id = $3 and ended_event is null',
      [kind, from.id, to.id, this.event],
    );
    if (!rowCount) throw new LoomError(`${from.id} has no link "${kind}" to ${to.id}.`);
    this.graph.removeLink({ kind, from_id: from.id, to_id: to.id });
  }
}
