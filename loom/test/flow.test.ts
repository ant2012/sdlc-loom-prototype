import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { approveAll, checked, describeShop, draft, inEffect, openWorld, Refused, proofs, type World } from './world.ts';
import { upgrade } from '../src/setup.ts';

let world: World;
let agent: Awaited<ReturnType<World['agent']>>;
let people: Record<string, string>;
let proposal: string;
let refund: string;
let letter: string;

const refused = (words: RegExp) => (error: unknown) => {
  assert.ok(error instanceof Refused, String(error));
  assert.match(error.message, words);
  return true;
};
const order = (change: Record<string, unknown>[]) => agent('revise_statements', { proposal, scenario: refund, change });
const read = () => world.person('PE-1')(`/scenarios/${refund}`);

before(async () => {
  world = await openWorld();
  ({ agent, people } = await describeShop(world));
  ({ proposal } = await agent('start_proposal', { title: 'Refunds today', kind: 'existing', why: 'It works like this.', source_base: 'https://example.com/v1/' }));
  ({ scenario: refund } = await agent('draft_scenario', { proposal, ...draft({ variations: [
    { when: 'The provider refuses', then: 'Staff see an error.', position: 2, ends_here: true, proofs: proofs('Look'), sources: [{ reference: 'app/a.rb#L4' }] },
    { when: 'The shop is offline', then: 'It is done the next morning.', ends_here: false, proofs: proofs('The refund of the next day'), sources: [{ reference: 'app/a.rb#L5' }], looks_wrong: 'Customers wait.' },
  ] }) }));
  ({ scenario: letter } = await agent('draft_scenario', { proposal, ...draft({
    title: 'A letter thanks the customer', situation: 'Everything is finished.', variations: [],
    outcome: { then: 'Paper arrives by post.', proofs: proofs('Look'), sources: [{ reference: 'app/b.rb#L1' }] },
  }) }));
});
after(() => world.close());

const places = async () => (await read()).statements.map((s: any) => [s.key, s.position, s.ends_here]);

test('a variation says where it leaves the normal way and if it ends there, and an outcome what comes next', async () => {
  const answer = await order([{ statement: 'outcome', leads_to: [letter] }]);
  assert.deepEqual(answer.can_happen_at_any_time, ['V2'], 'the author sees what has no place');
  await order([{ statement: 'V2', position: 2 }]);
  const shown = await read();
  assert.deepEqual(await places(), [['outcome', undefined, undefined], ['V1', 2, true], ['V2', 2, false]]);
  assert.equal(shown.statements[2].looks_wrong.length, 1, 'marks stay');
  assert.ok(shown.statements.every((s: any) => s.sources.length), 'and so do sources');
  assert.deepEqual(shown.statements[0].leads_to, [{ id: letter, name: 'A letter thanks the customer' }]);
  assert.deepEqual((await world.person('PE-1')(`/scenarios/${letter}`)).comes_after, [{ id: refund, name: shown.title }]);
});

test('a process shows what leads where, and if only a variation does', async () => {
  const process = (await agent('find_items', { kind: 'process' })).found[0].id;
  const flow = async () => (await world.person('PE-1')(`/items/${process}`)).flow;
  assert.deepEqual((await flow()).leads, [{ from: refund, to: letter }]);
  assert.deepEqual((await flow()).scenarios.map((s: any) => [s.id, s.looks_wrong, s.situation]), [[refund, 1, 'Staff accepted a returned item.'], [letter, 0, 'Everything is finished.']]);
  await order([{ statement: 'outcome', leads_to: [] }, { statement: 'V2', leads_to: [letter] }]);
  assert.deepEqual((await flow()).leads, [{ from: refund, to: letter, after: ['V2'] }]);
  await order([{ statement: 'outcome', leads_to: [letter] }, { statement: 'V2', leads_to: [] }]);
});

test('an order that cannot be is refused, and nothing is saved', async () => {
  const before = await places();
  await assert.rejects(order([{ statement: 'V9', position: 1 }]), refused(/no statement "V9"/));
  await assert.rejects(order([{ statement: 'outcome', position: 1 }]), refused(/Only variations/));
  await assert.rejects(order([{ statement: 'outcome', ends_here: true }]), refused(/Only variations/));
  await assert.rejects(order([{ statement: 'V1', position: 0 }]), refused(/position/));
  await assert.rejects(order([{ statement: 'V1', leads_to: [refund] }]), refused(/does not lead to itself/));
  await assert.rejects(agent('revise_statements', { proposal, scenario: refund, add: [{ when: 'It rains', then: 'Nothing.' }] }), refused(/ends_here/));
  assert.deepEqual(await places(), before);
});

test('a case can be about one product, and so can the whole scenario', async () => {
  const process = (await agent('find_items', { kind: 'process' })).found[0].id;
  const flow = async () => (await world.person('PE-1')(`/items/${process}`)).flow;
  assert.equal((await flow()).products, undefined, 'nothing to choose while all are the same');
  await agent('record_evidence', { scenario: refund, evidence: [{ statement: 'V2', reference: 'a_test.rb:1', comes_from: 'production', result: 'matches', seen_on: '3.2.0', products: ['Shop tills'] }] });
  const found = async () => (await read()).statements[2].evidence.map((e: any) => [e.reference, e.by, e.at]);
  const before = await found();
  await agent('revise_statements', { proposal, scenario: refund, change: [{ statement: 'V2', only_for_products: ['Shop tills'] }] });
  assert.deepEqual(await found(), before, 'the evidence keeps who found it and when');
  const [, , tills] = (await read()).statements;
  assert.deepEqual([tills.only_for.map((p: any) => p.name), tills.position, tills.looks_wrong.length, tills.evidence.length], [['Shop tills'], 2, 1, 1]);
  const { products, scenarios } = await flow();
  const [web, till] = ['Web shop', 'Shop tills'].map((name) => products.find((p: any) => p.name === name).id);
  assert.deepEqual([web, till].map((p) => scenarios[0].by_product[p]), [{ statements: 2, looks_wrong: 0 }, { statements: 3, looks_wrong: 1 }]);

  const owners = async () => (await agent('read_proposal', { proposal })).approvals.map((a: any) => a.person.name);
  assert.ok((await owners()).includes('Webb Web'));
  for (const scenario of [refund, letter]) await agent('revise_statements', { proposal, scenario, processes: [{ process: 'Returns', products: ['Shop tills'] }] });
  assert.equal((await flow()).scenarios[0].only_for.map((p: any) => p.name).join(), 'Shop tills');
  assert.ok(!(await owners()).includes('Webb Web') && (await owners()).includes('Paul Pos'), 'owners of other products are not asked');
  await assert.rejects(agent('revise_statements', { proposal, scenario: refund, change: [{ statement: 'outcome', only_for_products: ['Shop tills'] }] }), refused(/Say in "processes"/));
  await agent('revise_statements', { proposal, scenario: refund, processes: [{ process: 'Returns' }], change: [{ statement: 'V2', only_for_products: [] }] });
  await agent('revise_statements', { proposal, scenario: letter, processes: [{ process: 'Returns' }] });
  assert.equal((await flow()).products, undefined, 'and it can be taken back');
});

test('the order stays when statements change, and numbers are not given to others', async () => {
  await order([{ statement: 'V2', then: 'It is done within a day.' }]);
  assert.deepEqual((await places())[2], ['V2', 2, false]);
  await agent('revise_statements', { proposal, scenario: refund, remove: ['V1'], checked });
  assert.deepEqual(await places(), [['outcome', undefined, undefined], ['V2', 2, false]]);
  await agent('revise_statements', { proposal, scenario: refund, seen_on: '3.2.0', add: [{ when: 'It rains', then: 'Nobody cares.', position: 1, ends_here: false, proofs: proofs('Look'), sources: [{ reference: 'app/a.rb#L7' }] }] });
  assert.deepEqual((await places())[2], ['V3', 1, false], 'the number says nothing about the order');
  // Sending the whole scenario again keeps the order too, as far as the variations are the same.
  await agent('draft_scenario', { proposal, scenario: refund, ...draft({ checked: undefined, variations: [
    { when: 'Something new', then: 'Nobody knows.', ends_here: true, proofs: proofs('Look'), sources: [{ reference: 'app/a.rb#L9' }] },
    { when: 'The shop is offline', then: 'It is done within a day.', ends_here: false, proofs: proofs('Look'), sources: [{ reference: 'app/a.rb#L5' }] },
  ] }) });
  assert.deepEqual(await places(), [['outcome', undefined, undefined], ['V1', undefined, true], ['V2', 2, false]]);
  assert.equal((await read()).statements[0].leads_to[0].id, letter);
});

test('the order moves with a proposal that is split, and is approved with it', async () => {
  const { split_off } = await agent('split_proposal', { proposal, scenarios: [refund], title: 'Only the refund' });
  await agent('submit_proposal', { proposal: split_off.proposal });
  assert.equal(await approveAll(world, split_off.proposal), 'agreed');
  const { proposal: change } = await agent('start_proposal', { title: 'Another order', kind: 'change', why: 'It is faster.' });
  await agent('revise_statements', { proposal: change, scenario: refund, change: [{ statement: 'V1', position: 3 }] });
  const { approvals, problems } = await agent('read_proposal', { proposal: change });
  assert.ok(approvals.some((a: any) => a.person.id === people.Olga), 'a new order needs the product owner');
  assert.doesNotMatch(JSON.stringify(problems), /how it will be proven/, 'but no new proof');
  assert.deepEqual((await places())[1], ['V1', undefined, true], 'until then the old order counts');
  await agent('delete_draft', { proposal: change });
});

test('steps of an earlier Loom become points, and nobody guesses what they do not say', async () => {
  const old = await openWorld();
  try {
    const { agent } = await describeShop(old);
    const b = await inEffect(old, agent, draft({ title: 'A letter thanks the customer', situation: 'Everything is finished.', variations: [], outcome: { then: 'Paper arrives by post.', proofs: proofs('Look'), sources: [{ reference: 'b.rb:1' }] } }));
    const variation = (n: number) => ({ when: `Case number ${n}`, then: `Result number ${n}.`, ends_here: false, proofs: proofs('Look'), sources: [{ reference: `a.rb:${n}` }] });
    const a = await inEffect(old, agent, draft({ variations: [1, 2, 3].map(variation) }));
    const { rows: [{ id: version }] } = await old.pool.query('select id from scenario_version where scenario_id = $1', [a]);
    const { rows: outcomes } = await old.pool.query('select outcome_id as id from version_outcome where scenario_version_id = $1 order by number', [version]);
    // As the tables were before.
    await old.pool.query(`drop table outcome_next; alter table version_outcome disable trigger agreed; drop view version_text;
      alter table version_outcome drop column position, drop column ends_here; alter table version_outcome rename column number to position; alter table version_outcome enable trigger agreed;
      create table version_step (scenario_version_id bigint, position int, who text, does text, receiver text, source text);
      create table version_branch (scenario_version_id bigint, outcome_id bigint, at_step int, goes text, back_to int);
      create table version_next (scenario_version_id bigint, scenario_id text, condition text);
      insert into version_step values (${version}, 1, 'Shop', 'waits', '', ''), (${version}, 2, 'Shop', 'pays', '', '');
      insert into version_branch values (${version}, ${outcomes[1].id}, 2, 'ends', null), (${version}, ${outcomes[2].id}, 1, 'back', 1);
      insert into version_next values (${version}, '${b}', 'it is late')`);
    await assert.rejects(upgrade(old.pool), new RegExp(`Nothing was changed.*${outcomes[2].id} \\(${a} V2\\), ${outcomes[3].id} \\(${a} V3\\)`));
    const { moved } = await upgrade(old.pool, { ends_here: { [outcomes[2].id]: true, [outcomes[3].id]: false }, leads_to: { [`${a} ${b}`]: ['V3'] } });
    assert.deepEqual([moved!.steps_dropped, moved!.linked, moved!.at_any_time], [2, 1, 1]);
    const { statements } = await old.person('PE-1')(`/scenarios/${a}`);
    assert.deepEqual(statements.map((s: any) => [s.position, s.ends_here, s.leads_to?.[0].id]), [[undefined, undefined, undefined], [2, true, undefined], [1, true, undefined], [undefined, false, b]]);
    assert.equal((await upgrade(old.pool)).moved, undefined, 'and only once');
  } finally {
    await old.close();
  }
});

test('a process with processes inside shows each as one box among its own scenarios', async () => {
  const returns = (await agent('find_items', { kind: 'process', words: 'Returns' })).found[0].id;
  const add = async (name: string, more = {}) => (await agent('describe_process', { fictional: true, name, serves: ['Web shop', 'Shop tills'], ...more })).added[0].id;
  const whole = await add('After the sale');
  await agent('describe_process', { fictional: true, name: 'Returns', part_of: whole, position: 2 });
  const flow = async () => (await world.person('PE-1')(`/items/${whole}`)).flow;
  const short = (f: any) => [f.scenarios.map((s: any) => s.id), f.parts.map((p: any) => [p.id, p.scenarios]), f.leads.map((l: any) => [l.from, l.to])];
  assert.deepEqual(short(await flow()), [[], [[returns, 2]], []], 'it is drawn without any arrow. What leads somewhere inside it is on its own map');
  const thanks = await add('Say thanks', { part_of: whole, position: 1 });
  await agent('revise_statements', { proposal, scenario: letter, processes: [{ process: thanks }] });
  assert.deepEqual(short(await flow()), [[], [[thanks, 1], [returns, 1]], [[returns, thanks]]], 'in the order of their positions');
  const [lead] = (await flow()).leads;
  assert.deepEqual([lead.from_scenarios.map((s: any) => s.id), lead.to_scenarios.map((s: any) => s.id), lead.after], [[refund], [letter], undefined]);
  assert.ok(lead.to_scenarios[0].situation, 'which says when it applies');

  // The process itself expects one of them: that is a box of its own, and the arrow goes there.
  await agent('revise_statements', { proposal, scenario: letter, processes: [{ process: whole }] });
  assert.deepEqual(short(await flow()), [[letter], [[thanks, 0], [returns, 1]], [[returns, letter]]]);
  await agent('revise_statements', { proposal, scenario: letter, processes: [{ process: thanks, products: ['Shop tills'] }] });
  const { products, parts, leads: [only] } = await flow();
  const web = products.find((p: any) => p.name === 'Web shop').id;
  assert.deepEqual([only.only_for.map((p: any) => p.name), parts[0].by_product[web].scenarios], [['Shop tills'], 0], 'for the web shop there is no way');
  await agent('revise_statements', { proposal, scenario: letter, processes: [{ process: thanks }] });
  const tills = await add('Close the till', { part_of: whole, serves: ['Shop tills'] });
  await agent('revise_statements', { proposal, scenario: letter, processes: [{ process: tills }] });
  const served = (await flow()).parts.find((p: any) => p.id === tills);
  assert.deepEqual([served.scenarios, served.by_product[web].scenarios], [1, 0], 'a part can serve fewer products');
  await agent('revise_statements', { proposal, scenario: letter, processes: [{ process: thanks }] });
  assert.equal((await world.person('PE-1')(`/items/${thanks}`)).flow, undefined);
});

test('what contains something can be searched, at any depth', async () => {
  const get = world.person('PE-1');
  const id = async (kind: string, words: string) => (await agent('find_items', { kind, words })).found[0].id;
  const names = async (path: string) => (await get(path)).found.map((x: any) => x.name ?? x.title);
  const whole = await id('process', 'After the sale');
  assert.deepEqual(await names(`/items?inside=${whole}`), ['Say thanks', 'Returns', 'Close the till'], 'in the order of the tree');
  assert.deepEqual(await names(`/items?inside=${whole}&words=thank`), ['Say thanks']);
  const [thanks, returns] = [await id('process', 'Say thanks'), await id('process', 'Returns')];
  const both = await get(`/scenarios?process=${whole}`);
  assert.deepEqual(both.found.map((s: any) => s.processes[0].id), [thanks, returns], 'a process has the scenarios of those inside it');
  assert.deepEqual((await get(`/tree?under=${whole}`)).found.map((b: any) => b.kind), ['process', 'process', 'process'], 'but in the tree each is in its own');
  assert.equal((await get(`/scenarios?process=${whole}&words=${both.found[0].id}`)).found[0].id, both.found[0].id);

  const product = await id('product', 'Web shop');
  const all = await get(`/scenarios?product=${product}`);
  assert.ok(all.total > 0);
  const [domain] = (await get(`/items/${product}`)).above;
  if (domain) {
    assert.ok((await names(`/items?inside=${domain.id}`)).includes('Say thanks'), 'through its products');
    assert.ok((await get(`/scenarios?domain=${domain.id}`)).total >= all.total);
  }
  const everyone = (await get(`/items/${product}`)).audiences[0].id;
  assert.equal((await get(`/items/${everyone}`)).above.at(-1).id, product, 'an audience is in its product');
  const theirs = (await get(`/scenarios?audience=${everyone}`)).found;
  assert.ok(theirs.length > 0 && theirs.every((s: any) => all.found.some((x: any) => x.id === s.id)));
  const [system] = (await get('/tree?view=systems')).found;
  assert.ok((await get(`/scenarios?system=${system.id}`)).total > 0);

  const delivering = (await get('/items?kind=team')).found;
  const counts = await Promise.all(delivering.map(async (t: any) => (await get(`/scenarios?team=${t.id}`)).total));
  const busy = delivering[counts.findIndex((n) => n > 0)];
  await agent('describe_organization', { fictional: true, teams: [{ name: 'Everybody' }] });
  await agent('describe_organization', { fictional: true, teams: [{ name: busy.name, part_of: 'Everybody' }] });
  const above = await id('team', 'Everybody');
  assert.equal((await get(`/scenarios?team=${above}`)).total, counts[delivering.indexOf(busy)], 'a team has those of the teams inside it');
  assert.equal((await names(`/items?inside=${above}`))[0], busy.name);
});

test('in another situation, or if it ends there now, an outcome has to be seen again', async () => {
  const text = { title: 'A bell rings', situation: 'Somebody pulls the rope.', outcome: { then: 'The village hears it.', proofs: proofs('The sound of the bell'), sources: [{ reference: 'bell.rb:1' }] },
    variations: [{ when: 'The rope is wet', then: 'It rings softly.', position: 1, ends_here: false, proofs: proofs('A soft sound'), sources: [{ reference: 'bell.rb:2' }] }] };
  const bell = await inEffect(world, agent, draft(text));
  await agent('record_evidence', { scenario: bell, evidence: ['outcome', 'V1'].map((statement) => ({ statement, reference: 'bell_test.rb:1', comes_from: 'production', result: 'matches', seen_on: '3.2.0', products: ['Web shop'] })) });
  const { proposal: fix } = await agent('start_proposal', { title: 'Say it exactly', kind: 'existing', why: 'It was not exact.' });
  const seen = async () => (await agent('read_proposal', { proposal: fix, scenario: bell })).scenarios[0].proposed.statements.map((s: any) => [s.evidence?.length ?? 0, s.sources?.length ?? 0]);
  await agent('revise_statements', { proposal: fix, scenario: bell, change: [{ statement: 'V1', position: 2 }] });
  assert.deepEqual((await seen()).map(([e]: number[]) => e > 0), [true, true], 'another place changes nothing that was seen');
  await agent('revise_statements', { proposal: fix, scenario: bell, change: [{ statement: 'V1', ends_here: true }] });
  assert.deepEqual((await seen()).map(([e]: number[]) => e > 0), [true, false]);
  const { open_proposals } = await world.person('PE-1')(`/scenarios/${bell}`);
  assert.deepEqual(open_proposals[0].changes, ['V1'], 'the scenario names what a proposal would change');
  await agent('revise_statements', { proposal: fix, scenario: bell, situation: 'Somebody pulls the rope at noon.' });
  assert.deepEqual(await seen(), [[0, 1], [0, 1]], 'what was read in the source stays');
  await agent('delete_draft', { proposal: fix });
});
