import { LoomError, once, rows, type Tx } from './db.ts';

export type ItemKind =
  | 'domain' | 'product' | 'process' | 'person' | 'team' | 'system' | 'module' | 'contract'
  | 'scenario' | 'need' | 'proposal' | 'audience';

/** How items are related. The view `link` in db/rules.sql derives them from the tables. */
export type LinkKind =
  | 'parent_of' | 'member_of' | 'leads' | 'product_owner_in' | 'owns' | 'delivers' | 'has_stake' | 'serves'
  | 'sold_with' | 'consists_of' | 'depends_on' | 'exposes' | 'uses';

export type Item = {
  id: string; kind: ItemKind; name: string; description: string; fictional: boolean; team_type: 'dev' | 'business_ops' | null; event_id: number;
};
type Link = { kind: LinkKind; from_id: string; to_id: string };
export type Responsibility = { id: number; team: string; kind: 'owns' | 'delivers'; about: string };
/** Someone whose role approves for a responsibility, and who gives the approval: themselves, or whoever they delegated it to. */
export type Accountable = { person: string; approves: string; responsibility: Responsibility; member: number };

const prefixes: Record<ItemKind, string> = {
  domain: 'DO', product: 'PD', process: 'BP', person: 'PE', team: 'TE', system: 'SY', module: 'MO', contract: 'CO',
  scenario: 'SC', need: 'UN', proposal: 'PP', audience: 'AU',
};
export const newId = async (tx: Tx, kind: ItemKind) => (await rows<{ id: string }>(tx, "select $1 || '-' || nextval('item_number') as id", [prefixes[kind]]))[0]!.id;

export type Brief = { id: string; name: string };

/** All items and how they are related, loaded at once. Content of scenarios is not part of it. */
export class Graph {
  items = new Map<string, Item>();
  /** For each item, what it is linked to and from, by kind. */
  private out = new Map<string, Map<LinkKind, string[]>>();
  private in = new Map<string, Map<LinkKind, string[]>>();
  private byName = new Map<string, Set<Item>>();
  private responsibilities = new Map<string, Responsibility[]>();
  /** Those in a team whose role approves. */
  private members = new Map<string, { id: number; person: string; approves_for: 'owns' | 'delivers' }[]>();
  /** The product of each audience. */
  private productOf = new Map<string, string>();
  /** Who approves instead, by the place in a team, and for one responsibility or for all. */
  private delegates = new Map<string, string>();

  /** While reading, nothing changes, so it is loaded once. */
  static load = async (tx: Tx) => (await once(tx, 'graph', ['all'], async () => new Map([['all', await Graph.read(tx)]]))).get('all')!;

  private static async read(tx: Tx) {
    const graph = new Graph();
    for (const item of await rows<Item>(tx, 'select * from item order by length(id), id')) graph.addItem(item);
    for (const link of await rows<Link>(tx, `select l.kind, l.from_id, l.to_id from link l left join business_process p on l.kind = 'parent_of' and p.id = l.to_id
      order by p.position, l.event_id, length(l.from_id), l.from_id, length(l.to_id), l.to_id`)) graph.addLink(link);
    for (const r of await rows<Responsibility>(
      tx, 'select id, team_id as team, kind, coalesce(product_id, business_process_id, module_id) as about from team_responsibility where ended_at is null order by id',
    )) graph.responsibilities.set(r.about, [...(graph.responsibilities.get(r.about) ?? []), r]);
    for (const m of await rows(tx, 'select m.id, m.team_id, m.person_id as person, r.approves_for from team_member m join role r on r.id = m.role_id where r.approves_for is not null order by m.id')) {
      graph.members.set(m.team_id, [...(graph.members.get(m.team_id) ?? []), m]);
    }
    for (const d of await rows(tx, 'select from_team_member_id as member, team_responsibility_id as about, to_person_id as to from approval_delegation where ended_at is null')) {
      graph.delegates.set(`${d.member} ${d.about ?? ''}`, d.to);
    }
    for (const a of await rows(tx, 'select id, product_id from audience')) graph.productOf.set(a.id, a.product_id);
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

  addLink({ kind, from_id, to_id }: Link) {
    for (const [side, id, other] of [[this.out, from_id, to_id], [this.in, to_id, from_id]] as const) {
      const kinds = side.get(id) ?? new Map<LinkKind, string[]>();
      side.set(id, kinds.set(kind, [...(kinds.get(kind) ?? []), other]));
    }
  }

  linksOf(id: string): Link[] {
    return [
      ...[...(this.out.get(id) ?? [])].flatMap(([kind, ids]) => ids.map((to_id) => ({ kind, from_id: id, to_id }))),
      ...[...(this.in.get(id) ?? [])].flatMap(([kind, ids]) => ids.map((from_id) => ({ kind, from_id, to_id: id }))),
    ];
  }

  to(id: string, kind: LinkKind): string[] {
    return this.in.get(id)?.get(kind) ?? [];
  }

  from(id: string, kind: LinkKind): string[] {
    return this.out.get(id)?.get(kind) ?? [];
  }

  /** Items with exactly this name. A module or audience is also found as "System / Module". */
  named(name: string): Item[] {
    const wanted = name.trim().toLowerCase();
    const plain = [...(this.byName.get(wanted) ?? [])];
    const cut = wanted.indexOf(' / ');
    const modules = cut < 0 ? [] : [...(this.byName.get(wanted.slice(wanted.lastIndexOf(' / ') + 3)) ?? [])].filter((i) => this.fullName(i.id).toLowerCase() === wanted);
    return unique([...plain, ...modules]);
  }

  item(id: string): Item {
    const item = this.items.get(id);
    if (!item) throw new LoomError(`There is no ${id} in Loom.`);
    return item;
  }

  /** What was said about a scenario can outlast its only draft. Then the ID is all that is left. */
  brief(id: string): Brief {
    return { id, name: this.items.has(id) ? this.fullName(id) : id };
  }

  /** Modules of different systems can have the same name, so theirs starts with the system. An audience belongs to its product. */
  fullName(id: string) {
    const item = this.item(id);
    const inside = item.kind === 'module' ? this.to(id, 'consists_of')[0] : item.kind === 'audience' ? this.productOf.get(id) : undefined;
    return inside ? `${this.item(inside).name} / ${item.name}` : item.name;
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

  /** The process or team this one is a part of. */
  parentOf(id: string) {
    return this.to(id, 'parent_of')[0];
  }

  /** The teams that own or deliver something. A subprocess without a team of its own for that has the one of the nearest process above. */
  responsible(id: string, kind: Responsibility['kind']): Responsibility[] {
    for (let at: string | undefined = id; at; at = this.item(at).kind === 'process' ? this.parentOf(at) : undefined) {
      const found = (this.responsibilities.get(at) ?? []).filter((r) => r.kind === kind);
      if (found.length) return found;
    }
    return [];
  }

  /** Those whose role in the team approves for it. */
  approversFor(responsibility: Responsibility): Accountable[] {
    return (this.members.get(responsibility.team) ?? []).filter((m) => m.approves_for === responsibility.kind).map((m) => ({
      person: m.person, approves: this.delegates.get(`${m.id} ${responsibility.id}`) ?? this.delegates.get(`${m.id} `) ?? m.person, responsibility, member: m.id,
    }));
  }

  /** The product owners of a product or process. */
  accountable = (id: string) => this.responsible(id, 'owns').flatMap((r) => this.approversFor(r));

  /** The leads of the teams that deliver a module or process. */
  leadsFor = (id: string) => this.responsible(id, 'delivers').flatMap((r) => this.approversFor(r));

  owners(id: string) {
    return unique(this.accountable(id).map((a) => a.approves));
  }

  /** The lead of a team, or whoever approves everything instead. */
  leadsOf(team: string) {
    return unique((this.members.get(team) ?? []).filter((m) => m.approves_for === 'delivers').map((m) => this.delegates.get(`${m.id} `) ?? m.person));
  }

  /** The teams that deliver a module or process. Nobody is responsible for a system but those who deliver its modules. */
  teamsBehind(id: string): string[] {
    if (this.item(id).kind === 'system') return unique(this.from(id, 'consists_of').flatMap((m) => this.teamsBehind(m)));
    return unique(this.responsible(id, 'delivers').map((r) => r.team));
  }

  /** The people an agent or a person speaks for: a person, or those in a team whose role approves. */
  peopleOf(id: string) {
    return this.item(id).kind === 'team' ? unique((this.members.get(id) ?? []).map((m) => m.person)) : [id];
  }

  teamsOf(person: string) {
    return unique([...this.from(person, 'leads'), ...this.from(person, 'product_owner_in'), ...this.from(person, 'member_of')]);
  }

  peopleIn(team: string) {
    return unique([...this.to(team, 'leads'), ...this.to(team, 'product_owner_in'), ...this.to(team, 'member_of')]);
  }

  /** The process, team, or domain, and all below it. */
  withParts(id: string): string[] {
    return [id, ...this.from(id, 'parent_of').flatMap((p) => this.withParts(p))];
  }

  /** The products a process serves, also through the processes below it. */
  products(process: string) {
    return unique(this.withParts(process).flatMap((p) => this.from(p, 'serves')));
  }

  /** Stakes also hold for the processes below. A business ops team has one in what it delivers. */
  stakeholders(process: string): string[] {
    const teams: string[] = [];
    for (let at: string | undefined = process; at; at = this.parentOf(at)) teams.push(...this.to(at, 'has_stake'));
    return unique([...teams, ...this.teamsBehind(process)]);
  }

  /** Everything a person or team has to do with. Wider than what they approve. */
  concerns(id: string): string[] {
    const teams = this.item(id).kind === 'team' ? [id] : this.teamsOf(id);
    const own = teams.flatMap((t) => [...this.from(t, 'owns'), ...this.from(t, 'delivers'), ...this.from(t, 'has_stake')]);
    const all = [...own, ...[...this.responsibilities.values()].flat().filter((r) => this.approversFor(r).some((a) => a.approves === id)).map((r) => r.about)];
    return unique([...teams, ...all, ...all.flatMap((i) => (this.item(i).kind === 'process' ? this.withParts(i) : this.to(i, 'serves')))]);
  }

  /** What nobody is responsible for, among these items or all. */
  gaps(among: Iterable<Item> = this.items.values()) {
    const gaps: { item: Brief; missing: string }[] = [];
    for (const { id, kind } of among) {
      const add = (missing: string) => gaps.push({ item: this.brief(id), missing });
      if ((kind === 'product' || kind === 'process') && !this.owners(id).length) add('Nobody can approve changes to it');
      if (kind === 'process' && !this.products(id).length) add('It serves no product');
      if (kind === 'module' && !this.teamsBehind(id).length) add('No team is responsible for it');
      if (kind === 'team') {
        const roles = (this.members.get(id) ?? []).map((m) => m.approves_for);
        if (!roles.includes('delivers')) add('It has no lead');
        if (this.from(id, 'owns').length && !roles.includes('owns')) add('It owns something, but has no product owner');
      }
    }
    return gaps;
  }

  /** Who can close a gap. In a team without a lead, that is the lead of the nearest team above it that has one. */
  whoCanName(id: string): string[] {
    if (this.item(id).kind !== 'team') return this.teamsBehind(id).flatMap((t) => this.peopleOf(t));
    for (let at: string | undefined = id; at; at = this.parentOf(at)) if (this.leadsOf(at).length) return this.leadsOf(at);
    return [];
  }
}

/** One page of a list. Every list that can grow long is given in pages, with the total. */
export type Page<T> = { total: number; found: T[] };
export const PAGE = 50;

export const unique = <T>(list: T[]) => [...new Set(list)];

type More = { description?: string; fictional?: boolean };
const tables = {
  domain: 'business_domain', product: 'product', process: 'business_process', person: 'person', team: 'team', system: 'system', module: 'module', contract: 'contract', audience: 'audience',
} as const;
export type Described = keyof typeof tables;

/** Describes the company, within one action. The graph is loaded again after what changes it. */
export class Editor {
  tx: Tx;
  graph: Graph;

  constructor(tx: Tx, graph: Graph) {
    this.tx = tx;
    this.graph = graph;
  }

  static async open(tx: Tx) {
    return new Editor(tx, await Graph.load(tx));
  }

  async reload() {
    this.graph = await Graph.load(this.tx);
  }

  /** Adds an item, or updates the one that already has this name. `columns` are those that only this kind has. */
  async describe(kind: Described, name: string, more: More, columns: Record<string, unknown> = {}, among: (item: Item) => boolean = () => true) {
    const wanted = name.trim();
    const same = this.graph.named(wanted).find((i) => i.kind === kind && i.name.toLowerCase() === wanted.toLowerCase() && among(i));
    const given = Object.entries({ ...columns, ...(more.description && { description: more.description }) }).filter(([, v]) => v !== undefined);
    if (same) {
      if (given.length) {
        await this.tx.query(`update ${tables[kind]} set ${given.map(([c], i) => `${c} = $${i + 2}`).join(', ')} where id = $1`, [same.id, ...given.map(([, v]) => v)]);
      }
      return { id: same.id, name: same.name, added: false };
    }
    const id = await newId(this.tx, kind);
    // A contract is as real as its module.
    const all: [string, unknown][] = [['id', id], [kind === 'audience' ? 'users' : 'name', wanted], ...given, ...(more.fictional !== undefined && kind !== 'contract' ? [['fictional', more.fictional] as [string, unknown]] : [])];
    await this.tx.query(`insert into ${tables[kind]} (${all.map(([c]) => c).join(', ')}) values (${all.map((_, i) => `$${i + 1}`).join(', ')})`, all.map(([, v]) => v));
    if (kind === 'product') await this.tx.query("insert into audience (id, product_id, users, is_everyone, fictional) values ($1, $2, 'Everyone', true, $3)", [await newId(this.tx, 'audience'), id, more.fictional ?? false]);
    return { id, name: wanted, added: true };
  }

  async correct(item: Item, change: { name?: string; description?: string }) {
    if (!(item.kind in tables)) throw new LoomError(`A ${item.kind} is not corrected directly. Use a proposal, so the people responsible can approve it.`);
    const kind = item.kind as Described;
    await this.tx.query(`update ${tables[kind]} set ${kind === 'audience' ? 'users' : 'name'} = coalesce($2, ${kind === 'audience' ? 'users' : 'name'}), description = coalesce($3, description) where id = $1`,
      [item.id, change.name ?? null, change.description ?? null]);
    await this.reload();
  }

  /** A team owns or delivers something from now on. */
  async makeResponsible(team: Item, kind: Responsibility['kind'], what: Item) {
    if (team.kind !== 'team') throw new LoomError(`Only a team can own or deliver something, and ${team.id} is a ${team.kind}. Describe its team, with this person as product owner or lead.`);
    if (!(kind === 'owns' ? ['product', 'process'] : ['process', 'module']).includes(what.kind)) throw new LoomError(`A team cannot ${kind === 'owns' ? 'own' : 'deliver'} a ${what.kind}.`);
    if (kind === 'delivers') {
      const needs = what.kind === 'module' ? 'dev' : 'business_ops';
      if (team.team_type !== needs) throw new LoomError(`${team.name} is ${team.team_type ? `a ${team.team_type} team` : 'of no type yet'}. ${needs === 'dev' ? 'Dev teams deliver modules' : 'Business ops teams carry out processes. Dev teams deliver through modules'}.`);
    }
    await this.tx.query(`insert into team_responsibility (team_id, kind, ${what.kind === 'process' ? 'business_process_id' : `${what.kind}_id`}) values ($1, $2, $3) on conflict do nothing`, [team.id, kind, what.id]);
  }

  async addMember(team: string, person: string, role: { name?: string; approves_for?: Responsibility['kind'] | null }) {
    const [found] = await rows(this.tx, role.name ? 'select id, approves_for from role where lower(name) = lower($1)' : 'select id, approves_for from role where approves_for is not distinct from $1::responsibility_kind order by id limit 1', [role.name ?? role.approves_for ?? null]);
    if (!found) throw new LoomError(`There is no role "${role.name}". Name it in "roles" first.`);
    if (found.approves_for === 'delivers') {
      const [other] = await rows(this.tx, "select m.person_id from team_member m join role r on r.id = m.role_id where m.team_id = $1 and r.approves_for = 'delivers' and m.person_id <> $2", [team, person]);
      if (other) throw new LoomError(`${team} has a lead already: ${this.graph.brief(other.person_id).name}. A team has one at most.`);
    }
    await this.tx.query('insert into team_member (team_id, person_id, role_id) values ($1, $2, $3) on conflict do nothing', [team, person, found.id]);
  }

  /** Ends a relationship that was described wrongly, or no longer holds. */
  async endLink(kind: LinkKind, from: Item, to: Item) {
    const pair = [from.id, to.id];
    const sql: Partial<Record<LinkKind, string>> = {
      sold_with: 'delete from product_sold_with where dependent_product_id = $1 and parent_product_id = $2',
      serves: 'delete from process_product where business_process_id = $1 and product_id = $2',
      has_stake: 'delete from stake where team_id = $1 and business_process_id = $2',
      owns: "update team_responsibility set ended_at = now() where kind = 'owns' and team_id = $1 and $2 in (product_id, business_process_id) and ended_at is null",
      delivers: "update team_responsibility set ended_at = now() where kind = 'delivers' and team_id = $1 and $2 in (module_id, business_process_id) and ended_at is null",
      depends_on: 'delete from module_dependency where depends_on_module_id = $2 and module_version_id = (select max(id) from module_version where module_id = $1)',
      uses: 'delete from contract_use where contract_version_id in (select id from contract_version where contract_id = $2) and module_version_id = (select max(id) from module_version where module_id = $1)',
      ...(from.kind !== 'domain' && { parent_of: `update ${from.kind === 'team' ? 'team set parent_team_id' : 'business_process set parent_process_id'} = null where id = $2 and ${from.kind === 'team' ? 'parent_team_id' : 'parent_process_id'} = $1` }),
      ...Object.fromEntries([['leads', "= 'delivers'"], ['product_owner_in', "= 'owns'"], ['member_of', 'is null']].map(([k, is]) => [
        k, `delete from team_member where person_id = $1 and team_id = $2 and role_id in (select id from role where approves_for ${is})`])),
    };
    if (!sql[kind]) throw new LoomError(`"${kind}" cannot end: everything of this kind belongs somewhere. Describe where it belongs instead.`);
    if (kind === 'serves' && (await rows(this.tx, 'select from process_scenario_product where business_process_id = $1 and product_id = $2 limit 1', pair)).length) {
      throw new LoomError(`${from.id} expects scenarios for ${to.id}. Propose that it leaves them first.`);
    }
    if (['leads', 'product_owner_in', 'member_of'].includes(kind)) await this.endDelegations(from.id, to.id);
    if (['owns', 'delivers'].includes(kind)) {
      await this.tx.query(`update approval_delegation set ended_at = now() where ended_at is null and team_responsibility_id in (
        select id from team_responsibility where team_id = $1 and kind = $3 and $2 in (product_id, business_process_id, module_id) and ended_at is null)`, [...pair, kind]);
    }
    const { rowCount } = await this.tx.query(sql[kind]!, pair);
    if (!rowCount) throw new LoomError(`${from.id} has no link "${kind}" to ${to.id}.`);
    await this.reload();
  }

  /** Whoever gives up a role can no longer lend it. */
  endDelegations = (person: string, team: string) => this.tx.query(
    'update approval_delegation set ended_at = now() where ended_at is null and from_team_member_id in (select id from team_member where person_id = $1 and team_id = $2)', [person, team],
  );
}
