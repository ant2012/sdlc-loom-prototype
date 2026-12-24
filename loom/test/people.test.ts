// People, user needs, contracts, and how proposals find who has to approve.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { approveAll, describeShop, draft, inEffect, openWorld, Refused, type World } from './world.ts';

let world: World;
let agent: Awaited<ReturnType<World['agent']>>;
let people: Record<string, string>;
let refund: string;

const refused = (words: RegExp) => (error: unknown) => {
  assert.ok(error instanceof Refused, String(error));
  assert.match(error.message, words);
  return true;
};
const as = (name: string) => world.person(people[name]!);
const read = (proposal: string) => as('Olga')(`/proposals/${proposal}`);
const names = (list: { person: { name: string } }[]) => list.map((a) => a.person.name.split(' ')[0]).sort();
const item = async (name: string, kind: string) => (await agent('find_items', { kind, words: name })).found[0].id as string;
/** An open change of the refund, with a new text each time. */
const change = async (then: string, more: Record<string, unknown> = {}) => {
  const { proposal } = await agent('start_proposal', { title: then, kind: 'change', why: 'Customers asked.' });
  await agent('draft_scenario', { proposal, scenario: refund, ...draft(), outcome: { then, proof: 'Refund against a test provider' }, ...more });
  await agent('submit_proposal', { proposal });
  return proposal as string;
};

before(async () => {
  world = await openWorld();
  ({ agent, people } = await describeShop(world));
  refund = await inEffect(world, agent, draft());
});
after(() => world.close());

test('approval can be delegated, counts for the one who delegated, and returns', async () => {
  const returns = await item('Returns', 'process');
  await assert.rejects(as('Paul')(`/items/${returns}/delegate`, { to: people.Dirk }), refused(/does not approve/));
  await as('Olga')(`/items/${returns}/delegate`, { to: people.Dirk });
  const proposal = await change('The customer gets the price and a note.');
  assert.deepEqual(names((await read(proposal)).approvals), ['Dina', 'Dirk', 'Paul', 'Webb']);
  assert.ok(names((await read(proposal)).notified).includes('Olga'));
  await as('Dirk')(`/proposals/${proposal}/answer`, { revision: (await read(proposal)).revision, answer: 'approve' });

  await as('Olga')(`/items/${returns}/take-back`, {});
  const olga = (await read(proposal)).approvals.find((a: any) => a.person.id === people.Olga);
  assert.equal(olga.answer, 'approved');
  assert.match(olga.reason, /Dirk Stock/);
  await agent('withdraw_proposal', { proposal, reason: 'Test' });
});

test('others can be asked to approve or for an opinion, and the request can be taken back', async () => {
  const proposal = await change('The customer gets the price within a day.');
  await assert.rejects(as('Wanda')(`/proposals/${proposal}/stop-asking`, { person: people.Wanda, what: 'approval' }), refused(/whoever asked/));
  await as('Olga')(`/proposals/${proposal}/ask`, { person: people.Wanda, what: 'approval' });
  await as('Olga')(`/proposals/${proposal}/ask`, { person: people.Dirk, what: 'opinion' });
  assert.ok(names((await read(proposal)).approvals).includes('Wanda'));
  assert.deepEqual((await as('Dirk')(`/attention/${people.Dirk}`)).asked_for_an_opinion.map((p: any) => p.id), [proposal]);

  const { revision } = await read(proposal);
  await as('Wanda')(`/proposals/${proposal}/answer`, { revision, answer: 'object', reason: 'Too much work.' });
  await as('Olga')(`/proposals/${proposal}/remind`, {});
  assert.ok((await as('Webb')(`/attention/${people.Webb}`)).notifications.some((n: any) => /Reminder/.test(n.text)));
  for (const p of ['Olga', 'Webb', 'Paul', 'Dina']) await as(p)(`/proposals/${proposal}/answer`, { revision, answer: 'approve' });
  assert.equal((await read(proposal)).state, 'open');
  // Without the request, the objection no longer holds up anything.
  await as('Olga')(`/proposals/${proposal}/stop-asking`, { person: people.Wanda, what: 'approval' });
  assert.equal((await read(proposal)).state, 'agreed');
  await as('Webb')(`/proposals/${proposal}/give-up`, { reason: 'Test' });
  for (const p of ['Olga', 'Paul']) await as(p)(`/proposals/${proposal}/give-up`, { reason: 'Test' });
  assert.equal((await read(proposal)).state, 'withdrawn');
});

test('when someone leaves, their successor takes over, and without one there is a gap', async () => {
  await agent('describe_organization', { fictional: true, people: [{ name: 'Nora Next' }] });
  people.Nora = await item('Nora', 'person');
  const proposal = await change('The customer gets the price and an apology.');
  const { revision } = await read(proposal);
  await as('Paul')(`/proposals/${proposal}/answer`, { revision, answer: 'object', reason: 'Tills cannot do it.' });
  await as('Webb')(`/proposals/${proposal}/answer`, { revision, answer: 'approve' });
  await as('Olga')(`/items/${people.Paul}/leave`, { successor: people.Nora });
  await as('Olga')(`/items/${people.Webb}/leave`, { successor: people.Nora });
  const { approvals } = await read(proposal);
  assert.deepEqual(names(approvals), ['Dina', 'Nora', 'Olga']);
  assert.equal(approvals.find((a: any) => a.person.id === people.Nora).answer, 'objected');
  await as('Nora')(`/proposals/${proposal}/answer`, { revision, answer: 'withdraw_objection' });

  const left = await as('Olga')(`/items/${people.Dirk}/leave`, {});
  assert.match(left.gaps[0].missing, /no lead/);
  await agent('describe_organization', { fictional: true, teams: [{ name: 'Stock team', type: 'dev', lead: 'Nora Next' }] });
  await agent('withdraw_proposal', { proposal, reason: 'Test' });
});

test('a member can be excused, and a part that nobody is left for shows as a gap', async () => {
  const stock = await item('Stock', 'module');
  await assert.rejects(as('Wanda')(`/items/${stock}/takes-part`, { person: people.Nora, takes_part: false }), refused(/team lead/));
  await as('Nora')(`/items/${stock}/takes-part`, { person: people.Nora, takes_part: false });
  assert.ok((await as('Olga')('/gaps')).found.some((g: any) => /Nobody in Stock team is left/.test(g.missing)));
  await as('Nora')(`/items/${stock}/takes-part`, { person: people.Nora, takes_part: true });
});

test('a need is unanswered until something happens to it, and all owners have to decline it', async () => {
  const one = (await as('Wanda')('/needs', { title: 'Faster refunds', words: 'It takes too long.', why: 'People call us.', about: 'Returns' }));
  const two = await agent('record_user_need', { title: 'Quick refunds', stakeholder: 'Warehouse', words: 'It takes too long again.', why: 'Calls.', about: 'Returns' });
  assert.equal(two.check_whether_these_ask_for_the_same[0].id, one.need);
  await agent('relate_need', { need: two.need, other: one.need, kind: 'similar', why: 'Both are about waiting.' });
  await agent('relate_need', { need: two.need, other: refund, kind: 'contradicts', why: 'It says nothing about time.' });
  const state = async (id: string) => (await agent('list_needs')).found.find((n: any) => n.id === id).state;
  assert.equal(await state(one.need), 'unanswered');
  assert.ok((await as('Olga')(`/attention/${people.Olga}`)).pointed_out.found.some((p: any) => p.kind === 'need_contradicts'));

  await assert.rejects(as('Dina')(`/needs/${one.need}/answer`, { answer: 'decline', reason: 'No' }), refused(/Only the product owners/));
  await assert.rejects(as('Olga')(`/needs/${one.need}/answer`, { answer: 'decline' }), refused(/Say why/));
  await as('Olga')(`/needs/${one.need}/answer`, { answer: 'decline', reason: 'Banks decide this.' });
  assert.equal(await state(one.need), 'declined');
  assert.ok((await as('Wanda')(`/attention/${people.Wanda}`)).notifications.some((n: any) => /Banks decide/.test(n.text)));
  await as('Olga')(`/needs/${one.need}/answer`, { answer: 'reopen' });
  assert.equal(await state(one.need), 'unanswered');
  await as('Olga')(`/needs/${two.need}/answer`, { answer: 'answered_by', scenario: refund });
  assert.equal(await state(two.need), 'answered_by_scenario');
});

test('a need recorded after its proposal can be linked to it until the proposal is agreed', async () => {
  const { need } = await agent('record_user_need', { title: 'See the refund', stakeholder: 'Warehouse', words: 'We do not see it.', why: 'Calls.', about: 'Returns' });
  const { proposal } = await agent('start_proposal', { title: 'Show refunds', kind: 'change', why: 'Fewer calls.' });
  const link = { need, other: proposal, kind: 'answered_by', why: 'It shows them.' };
  await agent('relate_need', link);
  await agent('relate_need', link);
  assert.deepEqual((await read(proposal)).answers_needs.map((n: any) => n.id), [need]);
  await agent('withdraw_proposal', { proposal, reason: 'Test' });
  await assert.rejects(agent('relate_need', link), /is withdrawn/);
  assert.equal((await agent('list_needs')).found.find((n: any) => n.id === need).state, 'unanswered');
});

test('a contract change needs the leads of affected modules, until they confirm that they are not', async () => {
  await agent('describe_systems', { systems: [{ name: 'Shop', modules: [{ name: 'Payments', exposes: [{ name: 'Refund API' }] }, { name: 'Stock', uses: ['Refund API'] }] }] });
  await agent('describe_contract', { contract: 'Refund API', versions: [{ name: 'v1', promise: 'Refunds one item.', used_by: ['Stock'] }] });
  const { proposal } = await agent('start_proposal', { title: 'Refund several items', kind: 'change', why: 'Fewer calls.' });
  await agent('propose_contract_change', {
    proposal, contract: 'Refund API', version: 'v2', promise: 'Refunds several items.', effects: [{ module: 'Stock', answer: 'not_affected', reason: 'v1 stays.' }],
  });
  await agent('submit_proposal', { proposal });
  assert.deepEqual(names((await read(proposal)).approvals), ['Dina', 'Nora']);
  assert.ok(names((await read(proposal)).notified).includes('Olga') === false);
  const contract = await item('Refund API', 'contract');
  await assert.rejects(as('Dina')(`/proposals/${proposal}/module-not-affected`, { contract, module: 'Stock', reason: 'x' }), refused(/Only the lead/));
  await as('Nora')(`/proposals/${proposal}/module-not-affected`, { contract, module: 'Stock', reason: 'We stay on v1.' });
  assert.deepEqual(names((await read(proposal)).approvals), ['Dina']);
  await approveAll(world, proposal);

  let shown = (await agent('read_item', { item: contract })).contract;
  assert.deepEqual(shown.versions.map((v: any) => [v.version, v.used_by.length]), [['v1', 1], ['v2', 0]]);
  await assert.rejects(agent('describe_contract', { contract, versions: [{ name: 'v1', removed: true }] }), refused(/still used/));
  await agent('describe_contract', { contract, versions: [{ name: 'v2', used_by: ['Stock'] }, { name: 'v1', no_longer_used_by: ['Stock'] }] });
  assert.ok((await agent('list_points', { kind: 'old_contract' })).total === 1);
  shown = await agent('describe_contract', { contract, versions: [{ name: 'v1', removed: true }] });
  assert.equal(shown.versions[0].removed, true);
});

test('a process that joins a scenario asks only its own owners, and needs its own evidence', async () => {
  await agent('describe_organization', { fictional: true, people: [{ name: 'Gina Gift' }] });
  people.Gina = await item('Gina', 'person');
  await agent('describe_process', { fictional: true, name: 'Gift returns', owners: ['Gina Gift'] });
  const module = 'Payments';
  await agent('record_evidence', { scenario: refund, evidence: ['outcome', 'V1'].map((statement) => ({ statement, module, kind: 'test', reference: 'refund_spec', result: 'matches', seen_on: 'r1' })) });
  assert.equal((await agent('read_scenario', { scenario: refund })).evidence_level, 'full');

  const { proposal } = await agent('start_proposal', { title: 'Gifts too', kind: 'existing', why: 'It works like this for gifts.' });
  await agent('draft_scenario', { proposal, scenario: refund, ...draft(), processes: [{ process: 'Returns' }, { process: 'Gift returns' }] });
  await agent('submit_proposal', { proposal });
  assert.deepEqual(names((await read(proposal)).approvals), ['Dina', 'Gina']);
  assert.ok(names((await read(proposal)).notified).includes('Olga'));
  await approveAll(world, proposal);
  assert.equal((await agent('read_scenario', { scenario: refund })).evidence_level, 'from_source');
  await agent('record_evidence', { scenario: refund, evidence: ['outcome', 'V1'].map((statement) => ({ statement, module, kind: 'test', reference: 'gift_spec', result: 'matches', seen_on: 'r1', seen_in: 'Gift returns' })) });
  assert.equal((await agent('read_scenario', { scenario: refund })).evidence_level, 'full');
});

test('points about completeness can be set aside, and a proposal can be split', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Two things', kind: 'existing', why: 'Seen in the code.' });
  const sources = [{ reference: 'x.rb:1' }];
  const a = await agent('draft_scenario', { proposal, ...draft(), title: 'Parcels are weighed', situation: 'A box reaches the depot.', outcome: { then: 'Its weight is noted correctly.', sources }, variations: [] });
  const b = await agent('draft_scenario', { proposal, ...draft(), title: 'Labels are printed at night', situation: 'Midnight has passed.', outcome: { then: 'All tags come out of the machine.', sources }, variations: [] });
  await agent('submit_proposal', { proposal });
  const vague = (await read(proposal)).problems.find((p: any) => /correctly/.test(p.text));
  await as('Olga')(`/proposals/${proposal}/set-aside`, { scenario: a.scenario, point: vague.point, reason: 'Everyone knows.' });
  assert.ok(!(await read(proposal)).problems.some((p: any) => /correctly/.test(p.text)));

  await assert.rejects(agent('split_proposal', { proposal, scenarios: [a.scenario, b.scenario], title: 'All' }), refused(/at least one/));
  const { split_off } = await agent('split_proposal', { proposal, scenarios: [b.scenario], title: 'Labels' });
  assert.deepEqual((await read(split_off.proposal)).scenarios.map((s: any) => s.id), [b.scenario]);
  assert.deepEqual((await read(proposal)).scenarios.map((s: any) => s.id), [a.scenario]);
  await approveAll(world, split_off.proposal);
  assert.equal((await agent('read_scenario', { scenario: b.scenario })).state, 'in_effect');
  assert.equal((await read(proposal)).state, 'open');
});

test('own kinds of links are only shown', async () => {
  await agent('link_items', { from: 'Olga Owner', to: 'Returns', kind: 'other', label: 'wrote the handbook for' });
  const { links } = await agent('read_item', { item: 'Returns' });
  assert.ok(links.some((l: any) => l.kind === 'wrote the handbook for'));
  await assert.rejects(agent('link_items', { from: 'Olga Owner', to: 'Returns', kind: 'other' }), refused(/needs a label/));
});
