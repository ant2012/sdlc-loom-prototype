import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { approveAll, checked, describeShop, draft, openWorld, Refused, type World } from './world.ts';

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
    { when: 'The shop is offline', then: 'It is done the next morning.', sources: [{ reference: 'app/a.rb#L5' }], looks_wrong: 'Customers wait.' },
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
  assert.ok(shown.statements.every((s: any) => s.evidence.length), 'and so do sources');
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
  await agent('record_evidence', { scenario: refund, evidence: [{ statement: 'V2', kind: 'test', reference: 'a_test.rb:1', result: 'matches', seen_on: '3.2.0' }] });
  const found = async () => (await read()).statements[2].evidence.map((e: any) => [e.reference, e.by, e.at]);
  const before = await found();
  await agent('revise_statements', { proposal, scenario: refund, change: [{ statement: 'V2', only_for_product: 'Shop tills' }] });
  assert.deepEqual(await found(), before, 'the evidence keeps who found it and when');
  const [, , tills] = (await read()).statements;
  assert.deepEqual([tills.only_for.name, tills.place.at_step, tills.looks_wrong.length, tills.evidence.some((e: any) => e.kind === 'test')], ['Shop tills', 3, 1, true]);
  const { products, scenarios } = await flow();
  const [web, till] = ['Web shop', 'Shop tills'].map((name) => products.find((p: any) => p.name === name).id);
  assert.deepEqual([web, till].map((p) => scenarios[0].by_product[p]), [{ statements: 2, looks_wrong: 0 }, { statements: 3, looks_wrong: 1 }]);

  const owners = async () => (await agent('read_proposal', { proposal })).approvals.map((a: any) => a.person.name);
  assert.ok((await owners()).includes('Webb Web'));
  for (const scenario of [refund, letter]) await agent('revise_statements', { proposal, scenario, change: [{ statement: 'outcome', only_for_product: 'Shop tills' }] });
  assert.equal((await flow()).scenarios[0].only_for.name, 'Shop tills');
  assert.ok(!(await owners()).includes('Webb Web') && (await owners()).includes('Paul Pos'), 'owners of other products are not asked');
  await agent('revise_statements', { proposal, scenario: refund, change: ['outcome', 'V2'].map((statement) => ({ statement, only_for_product: '' })) });
  await agent('revise_statements', { proposal, scenario: letter, change: [{ statement: 'outcome', only_for_product: '' }] });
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
