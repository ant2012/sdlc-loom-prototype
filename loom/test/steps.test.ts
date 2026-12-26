import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { approveAll, checked, describeShop, draft, openWorld, Refused, proofs, type World } from './world.ts';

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
const steps = [
  { who: 'Staff', does: 'accept the item', source: 'app/a.rb#L1' },
  { who: 'Shop', does: 'asks for the refund', to: 'Payment provider', source: 'app/a.rb#L2' },
  { who: 'Shop', does: 'notes the refund', source: 'app/a.rb#L3' },
];
const describe = (more: Record<string, unknown> = {}) => agent('describe_steps', { proposal, scenario: refund, steps, ...more });
const read = () => world.person('PE-1')(`/scenarios/${refund}`);
const problems = async () => (await agent('read_proposal', { proposal })).problems.map((p: any) => p.text).join('\n');

before(async () => {
  world = await openWorld();
  ({ agent, people } = await describeShop(world));
  ({ proposal } = await agent('start_proposal', { title: 'Refunds today', kind: 'existing', why: 'It works like this.', source_base: 'https://example.com/v1/' }));
  ({ scenario: refund } = await agent('draft_scenario', { proposal, ...draft({ variations: [
    { when: 'The provider refuses', then: 'Staff see an error.', sources: [{ reference: 'app/a.rb#L4' }] },
    { when: 'The shop is offline', then: 'It is done the next morning.', proofs: proofs('The refund of the next day'), sources: [{ reference: 'app/a.rb#L5' }], looks_wrong: 'Customers wait.' },
  ] }) }));
  ({ scenario: letter } = await agent('draft_scenario', { proposal, ...draft({
    title: 'A letter thanks the customer', situation: 'Everything is finished.', variations: [],
    outcome: { then: 'Paper arrives by post.', sources: [{ reference: 'app/b.rb#L1' }] },
  }) }));
});
after(() => world.close());

test('steps say who does what, where variations leave them, and what comes next', async () => {
  const answer = await describe({
    variations: [{ statement: 'V1', at_step: 2, goes: 'back', back_to: 1 }, { statement: 'v2', at_step: 2, goes: 'on' }], leads_to: [{ scenario: letter }],
  });
  assert.equal(answer.statements, undefined, 'the answer does not repeat what did not change');
  const shown = await read();
  assert.deepEqual(shown.steps[1], { step: 2, who: 'Shop', does: 'asks for the refund', to: 'Payment provider', source: 'https://example.com/v1/app/a.rb#L2' });
  assert.deepEqual(shown.statements.map((s: any) => s.place), [undefined, { at_step: 2, goes: 'back', back_to: 1 }, { at_step: 2, goes: 'on' }]);
  assert.equal(shown.statements[2].looks_wrong.length, 1, 'marks stay');
  assert.ok(shown.statements.every((s: any) => s.sources.length), 'and so do sources');
  assert.deepEqual(shown.leads_to, [{ id: letter, name: 'A letter thanks the customer' }]);
  assert.deepEqual((await world.person('PE-1')(`/scenarios/${letter}`)).comes_after, [{ id: refund, name: shown.title }]);
  assert.doesNotMatch(await problems(), /step/i);
});

test('a process shows what leads where', async () => {
  const process = (await agent('find_items', { kind: 'process' })).found[0].id;
  const { flow } = await world.person('PE-1')(`/items/${process}`);
  assert.deepEqual(flow.leads, [{ from: refund, to: letter }]);
  assert.deepEqual(flow.scenarios.map((s: any) => [s.id, s.looks_wrong]), [[refund, 1], [letter, 0]]);
});

test('an order that cannot be is refused, and nothing is saved', async () => {
  const before = (await read()).steps;
  await assert.rejects(describe({ variations: [{ statement: 'V9', at_step: 1, goes: 'ends' }] }), refused(/no variation "V9".*V1, V2/));
  await assert.rejects(describe({ variations: [{ statement: 'outcome', at_step: 1, goes: 'ends' }] }), refused(/Only variations/));
  await assert.rejects(describe({ variations: [{ statement: 'V1', at_step: 4, goes: 'ends' }] }), refused(/only 3/));
  await assert.rejects(describe({ variations: [{ statement: 'V1', at_step: 1, goes: 'back', back_to: 2 }] }), refused(/cannot go back/));
  await assert.rejects(describe({ variations: [{ statement: 'V1', at_step: 1, goes: 'back' }] }), refused(/back_to/));
  await assert.rejects(describe({ variations: [{ statement: 'V1', at_step: 1, goes: 'ends' }, { statement: 'V1', at_step: 2, goes: 'ends' }] }), refused(/twice/));
  await assert.rejects(describe({ leads_to: [{ scenario: refund }] }), refused(/lead to itself/));
  await assert.rejects(describe({ steps: [steps[0], { who: 'Shop', does: 'waits', to: 'shop' }] }), refused(/both who acts/));
  assert.deepEqual((await read()).steps, before);
});

test('what is missing in the order is pointed out', async () => {
  const answer = await describe({ steps: steps.map(({ source, ...s }) => s), variations: [{ statement: 'V2', at_step: 3, goes: 'on' }], leads_to: [{ scenario: letter }] });
  const text = await problems();
  assert.match(text, /Step 1 has no reference/);
  assert.deepEqual(answer.without_a_place, ['V1']);
  await describe({ variations: [{ statement: 'V1', at_step: 2, goes: 'ends' }, { statement: 'V2', at_step: 3, goes: 'on' }], leads_to: [{ scenario: letter }] });
});

test('a case can be about one product, and so can the whole scenario', async () => {
  const process = (await agent('find_items', { kind: 'process' })).found[0].id;
  const flow = async () => (await world.person('PE-1')(`/items/${process}`)).flow;
  assert.equal((await flow()).products, undefined, 'nothing to choose while all are the same');
  await agent('record_evidence', { scenario: refund, evidence: [{ statement: 'V2', reference: 'a_test.rb:1', result: 'matches', seen_on: '3.2.0', products: ['Shop tills'] }] });
  const found = async () => (await read()).statements[2].evidence.map((e: any) => [e.reference, e.by, e.at]);
  const before = await found();
  await agent('revise_statements', { proposal, scenario: refund, change: [{ statement: 'V2', only_for_products: ['Shop tills'] }] });
  assert.deepEqual(await found(), before, 'the evidence keeps who found it and when');
  const [, , tills] = (await read()).statements;
  assert.deepEqual([tills.only_for.map((p: any) => p.name), tills.place.at_step, tills.looks_wrong.length, tills.evidence.length], [['Shop tills'], 3, 1, 1]);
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

test('steps stay when statements change, and follow them to new numbers', async () => {
  await agent('revise_statements', { proposal, scenario: refund, change: [{ statement: 'V2', then: 'It is done within a day.' }] });
  assert.deepEqual((await read()).statements[2].place, { at_step: 3, goes: 'on' });
  await agent('revise_statements', { proposal, scenario: refund, remove: ['V1'], checked });
  const shown = await read();
  assert.deepEqual(shown.statements.map((s: any) => [s.key, s.place?.at_step]), [['outcome', undefined], ['V1', 3]]);
  assert.equal(shown.steps.length, 3);
  // Sending the whole scenario again keeps them too, as far as the variations are the same.
  await agent('draft_scenario', { proposal, scenario: refund, ...draft({ checked: undefined, variations: [
    { when: 'Something new', then: 'Nobody knows.', sources: [{ reference: 'app/a.rb#L9' }] },
    { when: 'The shop is offline', then: 'It is done within a day.', sources: [{ reference: 'app/a.rb#L5' }] },
  ] }) });
  assert.deepEqual((await read()).statements.map((s: any) => s.place?.at_step), [undefined, undefined, 3]);
});

test('steps move with a proposal that is split, and are approved with it', async () => {
  const { split_off } = await agent('split_proposal', { proposal, scenarios: [refund], title: 'Only the refund' });
  assert.equal((await read()).steps.length, 3);
  await agent('submit_proposal', { proposal: split_off.proposal });
  assert.equal(await approveAll(world, split_off.proposal), 'agreed');
  const { proposal: change } = await agent('start_proposal', { title: 'Another order', kind: 'change', why: 'It is faster.' });
  await agent('describe_steps', { proposal: change, scenario: refund, steps: [steps[1], steps[0]].map(({ source, ...s }) => s) });
  const { approvals } = await agent('read_proposal', { proposal: change });
  assert.ok(approvals.some((a: any) => a.person.id === people.Olga), 'a new order needs the product owner');
  assert.equal((await read()).steps.length, 3, 'until then the old order counts');
});

test('a process with processes inside shows which of them leads to which', async () => {
  const returns = (await agent('find_items', { kind: 'process', words: 'Returns' })).found[0].id;
  const add = async (name: string, more = {}) => (await agent('describe_process', { fictional: true, name, serves: ['Web shop', 'Shop tills'], ...more })).added[0].id;
  const whole = await add('After the sale');
  await agent('describe_process', { fictional: true, name: 'Returns', part_of: whole, position: 2 });
  const { flow, parts: alone } = await world.person('PE-1')(`/items/${whole}`);
  assert.deepEqual([flow, alone.parts.map((p: any) => p.id), alone.leads], [undefined, [returns], []]);
  const thanks = await add('Say thanks', { part_of: whole, position: 1 });
  await agent('revise_statements', { proposal, scenario: letter, processes: [{ process: thanks }] });
  const { parts } = await world.person('PE-1')(`/items/${whole}`);
  assert.deepEqual(parts.parts.map((p: any) => [p.id, p.scenarios]), [[thanks, 1], [returns, 1]], 'in the order of their positions');
  assert.deepEqual(parts.leads, [{ from: returns, to: thanks }]);
  assert.equal((await world.person('PE-1')(`/items/${thanks}`)).parts, undefined);
});

test('what contains something can be searched, at any depth', async () => {
  const get = world.person('PE-1');
  const id = async (kind: string, words: string) => (await agent('find_items', { kind, words })).found[0].id;
  const names = async (path: string) => (await get(path)).found.map((x: any) => x.name ?? x.title);
  const whole = await id('process', 'After the sale');
  assert.deepEqual(await names(`/items?inside=${whole}`), ['Say thanks', 'Returns'], 'in the order of the tree');
  assert.deepEqual(await names(`/items?inside=${whole}&words=thank`), ['Say thanks']);
  const [thanks, returns] = [await id('process', 'Say thanks'), await id('process', 'Returns')];
  const both = await get(`/scenarios?process=${whole}`);
  assert.deepEqual(both.found.map((s: any) => s.processes[0].id), [thanks, returns], 'a process has the scenarios of those inside it');
  assert.deepEqual((await get(`/tree?under=${whole}`)).found.map((b: any) => b.kind), ['process', 'process'], 'but in the tree each is in its own');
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
