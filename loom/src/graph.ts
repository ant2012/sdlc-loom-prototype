import { LoomError, rows, type Tx } from './db.ts';

export type ItemKind =
  | 'domain' | 'product' | 'process' | 'person' | 'team' | 'system' | 'module' | 'contract'
  | 'scenario' | 'need' | 'proposal' | 'decision';

export type LinkKind =
  | 'parent_of' | 'member_of' | 'leads' | 'approves' | 'delivers' | 'has_stake' | 'serves'
  | 'built_on' | 'sold_with' | 'consists_of' | 'depends_on' | 'exposes' | 'uses';

export type Item = {
  id: string; kind: ItemKind; name: string; description: string; fictional: boolean; team_type: string | null; event_id: number;
};
type Link = { kind: LinkKind; from_id: string; to_id: string };

const allowed: Record<LinkKind, [ItemKind[], ItemKind[]]> = {
  parent_of: [['domain'], ['product', 'process']],
  member_of: [['person'], ['team']],
  leads: [['person'], ['team']],
  approves: [['person', 'team'], ['product', 'process', 'system', 'module', 'scenario']],
  delivers: [['team'], ['process', 'system', 'module', 'scenario']],
  has_stake: [['person', 'team'], ['process']],
  serves: [['process'], ['product']],
  built_on: [['product'], ['product']],
  sold_with: [['product'], ['product']],
  consists_of: [['system'], ['module']],
  depends_on: [['module'], ['module']],
  exposes: [['module'], ['contract']],
  uses: [['module'], ['contract']],
};

const prefixes: Record<ItemKind, string> = {
  domain: 'DO', product: 'PD', process: 'BP', person: 'PE', team: 'TE', system: 'SY', module: 'MO', contract: 'CO',
  scenario: 'SC', need: 'UN', proposal: 'PP', decision: 'DE',
};

export type Brief = { id: string; name: string };

/** All items and their current links, loaded at once. Loom is small enough for that. */
export class Graph {
  items = new Map<string, Item>();
  links: Link[] = [];

  static async load(tx: Tx) {
    const graph = new Graph();
    for (const item of await rows<Item>(tx, 'select * from item order by length(id), id')) graph.items.set(item.id, item);
    graph.links = await rows<Link>(tx, 'select kind, from_id, to_id from link where ended_event is null order by id');
    return graph;
  }

  to(id: string, kind: LinkKind) {
    return this.links.filter((l) => l.to_id === id && l.kind === kind).map((l) => l.from_id);
  }

  from(id: string, kind: LinkKind) {
    return this.links.filter((l) => l.from_id === id && l.kind === kind).map((l) => l.to_id);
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
    const name = ref.trim().toLowerCase();
    const found = [...this.items.values()].filter(
      (i) => (!kinds.length || kinds.includes(i.kind)) && (i.name.toLowerCase() === name || this.fullName(i.id).toLowerCase() === name),
    );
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

  owners(id: string) {
    return unique(this.asPeople(this.to(id, 'approves')));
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

  /** Everything that nobody is responsible for. */
  gaps() {
    const gaps: { item: Brief; missing: string }[] = [];
    for (const { id, kind } of this.items.values()) {
      const add = (missing: string) => gaps.push({ item: this.brief(id), missing });
      if ((kind === 'product' || kind === 'process') && !this.owners(id).length) add('Nobody can approve changes to it');
      if ((kind === 'system' || kind === 'module') && !this.teamsBehind(id).length) add('No team is responsible for it');
      if (kind === 'team' && !this.to(id, 'leads').length) add('It has no lead');
    }
    return gaps;
  }
}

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
    this.graph.items.set(added.id, added);
    return added;
  }

  /** Adds an item, or updates the one that already has this name. */
  async describe(
    kind: ItemKind,
    name: string,
    more: { description?: string; fictional?: boolean; team_type?: string },
    among: (item: Item) => boolean = () => true,
  ) {
    const same = [...this.graph.items.values()].find(
      (i) => i.kind === kind && i.name.toLowerCase() === name.trim().toLowerCase() && among(i),
    );
    if (!same) return { item: await this.add(kind, name, more), added: true };
    if (more.team_type && more.team_type !== same.team_type) {
      throw new LoomError(`${same.id} "${same.name}" is already described as a ${same.team_type} team.`);
    }
    if (more.description && more.description !== same.description) await this.correct(same, { description: more.description });
    return { item: same, added: false };
  }

  async correct(item: Item, change: { name?: string; description?: string }) {
    Object.assign(item, change);
    await this.tx.query('update item set name = $2, description = $3 where id = $1', [item.id, item.name, item.description]);
  }

  async link(kind: LinkKind, from: Item, to: Item) {
    const [fromKinds, toKinds] = allowed[kind];
    if (!fromKinds.includes(from.kind) || !toKinds.includes(to.kind)) {
      throw new LoomError(`A ${from.kind} cannot be linked to a ${to.kind} as "${kind}".`);
    }
    if (from.id === to.id) throw new LoomError(`${from.id} cannot be linked to itself.`);
    if (this.graph.from(from.id, kind).includes(to.id)) return;
    await this.tx.query('insert into link (kind, from_id, to_id, event_id) values ($1, $2, $3, $4)', [kind, from.id, to.id, this.event]);
    this.graph.links.push({ kind, from_id: from.id, to_id: to.id });
  }

  async endLink(kind: LinkKind, from: Item, to: Item) {
    const { rowCount } = await this.tx.query(
      'update link set ended_event = $4 where kind = $1 and from_id = $2 and to_id = $3 and ended_event is null',
      [kind, from.id, to.id, this.event],
    );
    if (!rowCount) throw new LoomError(`${from.id} has no link "${kind}" to ${to.id}.`);
    this.graph.links = this.graph.links.filter((l) => !(l.kind === kind && l.from_id === from.id && l.to_id === to.id));
  }
}
