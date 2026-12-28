// People, user needs, contracts, and how proposals find who has to approve.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { approveAll, describeShop, draft, inEffect, openWorld, proofs, Refused, seeAll, type World } from './world.ts';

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
  await agent('draft_scenario', { proposal, scenario: refund, ...draft(), outcome: { then, proofs: proofs('Refund against a test provider') }, ...more });
  await agent('submit_proposal', { proposal });
  return proposal as string;
};

before(async () => {
  world = await openWorld();
  ({ agent, people } = await describeShop(world));
  refund = await inEffect(world, agent, draft());
  await seeAll(agent, refund);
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
  await agent('withdraw_proposal', { proposal, reason: 'Test' });
});

test('others can be asked to approve or for an opinion, and the request can be taken back', async () => {
  const proposal = await change('The customer gets the price within a day.');
  await assert.rejects(as('Wanda')(`/proposals/${proposal}/stop-asking`, { person: people.Wanda }), refused(/whoever asked/));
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
  await as('Olga')(`/proposals/${proposal}/stop-asking`, { person: people.Wanda });
  assert.equal((await read(proposal)).state, 'agreed');
  assert.equal(await approveAll(world, (await as('Webb')(`/proposals/${proposal}/give-up`, { reason: 'Test' })).proposal), 'agreed');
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
  await agent('describe_organization', { fictional: true, teams: [{ name: 'Stock team', lead: 'Nora Next' }] });
  await agent('withdraw_proposal', { proposal, reason: 'Test' });
});

test('a role of your own can approve, and a team has one lead', async () => {
  await agent('describe_organization', { fictional: true, roles: [{ name: 'Deputy', approves_for: 'owns' }], teams: [{ name: 'Returns owners', others: [{ person: 'Nora Next', role: 'Deputy' }] }] });
  const proposal = await change('The customer gets the price and a call.');
  assert.deepEqual(names((await read(proposal)).approvals), ['Dina', 'Nora', 'Olga']);
  await agent('withdraw_proposal', { proposal, reason: 'Test' });
  await agent('correct_item', { item: 'Nora Next', end_links: [{ kind: 'product_owner_in', other: 'Returns owners' }] });
  await assert.rejects(agent('describe_organization', { fictional: true, teams: [{ name: 'Returns owners', lead: 'Nora Next' }] }), refused(/has a lead already/));
  await assert.rejects(agent('describe_process', { fictional: false, name: 'Returns', owners: ['Olga Owner'] }), refused(/Only a team can own/));
});

test('a need is unanswered until something happens to it, and all owners have to decline it', async () => {
  const one = (await as('Wanda')('/needs', { title: 'Faster refunds', words: 'It takes too long.', why: 'People call us.', team: 'Warehouse', processes: ['Returns'] }));
  const two = await agent('record_user_need', { title: 'Quick refunds', words: 'It takes too long again.', why: 'Calls.', processes: ['Returns'] });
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
  assert.equal(await state(two.need), 'in_effect');
});

test('a need recorded after its proposal can be linked to it until the proposal is agreed', async () => {
  const { need } = await agent('record_user_need', { title: 'See the refund', team: 'Warehouse', words: 'We do not see it.', why: 'Calls.', processes: ['Returns'] });
  const { proposal } = await agent('start_proposal', { title: 'Show refunds', kind: 'change', why: 'Fewer calls.' });
  const link = { need, other: proposal, kind: 'answered_by', why: 'It shows them.' };
  await assert.rejects(agent('relate_need', link), refused(/changes nothing yet/));
  await agent('draft_scenario', { proposal, scenario: refund, ...draft(), outcome: { then: 'The customer sees it at once.', proofs: proofs('Look') } });
  await agent('submit_proposal', { proposal });
  await agent('relate_need', link);
  await agent('relate_need', link);
  assert.deepEqual((await read(proposal)).answers_needs.map((n: any) => n.id), [need]);
  await agent('withdraw_proposal', { proposal, reason: 'Test' });
  await assert.rejects(agent('relate_need', link), /is withdrawn/);
  assert.equal((await agent('list_needs')).found.find((n: any) => n.id === need).state, 'unanswered');
});

test('a contract change needs the leads of affected modules, until they confirm that they are not', async () => {
  await agent('describe_systems', { systems: [{ name: 'Shop', modules: [{ name: 'Payments', exposes: [{ name: 'Refund API', kind: 'api', description: 'Refunds one item.' }] }, { name: 'Stock', uses: ['Refund API'] }] }] });
  await agent('describe_contract', { contract: 'Refund API', versions: [{ number: 1, promise: 'Refunds one item.', used_by: ['Stock'] }] });
  const { proposal } = await agent('start_proposal', { title: 'Refund several items', kind: 'change', why: 'Fewer calls.' });
  await agent('propose_contract_change', {
    proposal, contract: 'Refund API', promise: 'Refunds several items.', effects: [{ module: 'Stock', answer: 'not_affected', reason: 'v1 stays.' }],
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
  assert.deepEqual(shown.versions.map((v: any) => [v.version, v.used_by.length]), [[1, 1], [2, 0]]);
  await agent('record_module_version', { module: 'Payments', version: '3.3.0' });
  await agent('record_module_version', { module: 'Stock', version: '3.3.0' });
  await assert.rejects(agent('describe_contract', { contract, versions: [{ number: 1, dropped_in: '3.3.0' }] }), refused(/still used/));
  await agent('describe_contract', { contract, versions: [{ number: 2, used_by: ['Stock'] }, { number: 1, no_longer_used_by: ['Stock'] }] });
  assert.ok((await agent('list_points', { kind: 'old_contract' })).total === 1);
  shown = await agent('describe_contract', { contract, versions: [{ number: 1, dropped_in: '3.3.0' }] });
  assert.equal(shown.versions[0].removed, true);

  // Approving the proposal says enough, so nobody has to confirm on top of it.
  const { proposal: next } = await agent('start_proposal', { title: 'Refund in parts', kind: 'change', why: 'Asked for.' });
  await agent('propose_contract_change', { proposal: next, contract, promise: 'Refunds parts.', effects: [{ module: 'Stock', answer: 'not_affected', reason: 'v2 stays.' }] });
  await agent('submit_proposal', { proposal: next });
  const waiting = async () => (await read(next)).contract_changes[0].users[0].waiting_for;
  assert.deepEqual((await waiting()).map((p: any) => p.name.split(' ')[0]), ['Nora']);
  await as('Nora')(`/proposals/${next}/answer`, { revision: (await read(next)).revision, answer: 'approve' });
  assert.equal(await waiting(), undefined);
  assert.equal(await approveAll(world, next), 'agreed');
  assert.equal(await waiting(), undefined);
});

test('a process that joins a scenario asks only its own owners, and needs its own evidence', async () => {
  await agent('describe_organization', { fictional: true, people: [{ name: 'Gina Gift' }], teams: [{ name: 'Gift owners', lead: 'Gina Gift', product_owners: ['Gina Gift'] }] });
  people.Gina = await item('Gina', 'person');
  await agent('describe_process', { fictional: true, name: 'Gift returns', owners: ['Gift owners'], serves: ['Web shop'] });
  const see = (process: string, products: string[]) => agent('record_evidence', {
    scenario: refund, evidence: ['outcome', 'V1'].map((statement) => ({ statement, reference: `${process} spec`, comes_from: 'production', result: 'matches', seen_on: '3.3.0', processes: [process], products })),
  });
  const level = async () => (await agent('read_scenario', { scenario: refund })).evidence_level;
  await see('Returns', ['Web shop', 'Shop tills']);
  assert.equal(await level(), 'proven');

  const { proposal } = await agent('start_proposal', { title: 'Gifts too', kind: 'existing', why: 'It works like this for gifts.' });
  await agent('propose_joining', { proposal, scenario: refund, process: 'Gift returns', behavior: 'existing', reason: 'Seen there.' });
  await assert.rejects(agent('propose_joining', { proposal, scenario: refund, process: 'Returns', reason: 'x' }), refused(/applies there already/));
  await agent('submit_proposal', { proposal });
  assert.equal((await read(proposal)).kind, 'existing');
  assert.deepEqual(names((await read(proposal)).approvals), ['Gina', 'Nora'], 'Nora owns the web shop');
  assert.ok(names((await read(proposal)).notified).includes('Olga'));
  assert.equal(await approveAll(world, proposal), 'agreed');
  assert.deepEqual((await agent('read_scenario', { scenario: refund })).processes.map((p: any) => p.name), ['Returns', 'Gift returns']);
  assert.equal(await level(), 'partly');
  await see('Gift returns', ['Web shop']);
  assert.equal(await level(), 'proven');
});

test('what was found can be dismissed, and a proposal can be split', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Two things', kind: 'existing', why: 'Seen in the code.' });
  const sources = [{ reference: 'x.rb:1' }];
  const variations = [{ when: 'Nobody works that day', then: 'It is done on the next one.', ends_here: false, proofs: proofs('Look'), sources }];
  const a = await agent('draft_scenario', { proposal, ...draft(), title: 'Parcels are weighed', situation: 'A box reaches the depot.', outcome: { then: 'Its weight is noted correctly.', proofs: proofs('Look'), sources }, variations });
  const b = await agent('draft_scenario', { proposal, ...draft(), title: 'Labels are printed at night', situation: 'Midnight has passed.', outcome: { then: 'All tags come out of the machine.', proofs: proofs('Look'), sources }, variations });
  await agent('submit_proposal', { proposal });
  const vague = (await read(proposal)).problems.find((p: any) => /correctly/.test(p.text));
  await as('Olga')(`/proposals/${proposal}/dismiss`, { finding: vague.finding, reason: 'Everyone knows.' });
  assert.ok(!(await read(proposal)).problems.some((p: any) => /correctly/.test(p.text)));

  await assert.rejects(agent('split_proposal', { proposal, scenarios: [a.scenario, b.scenario], title: 'All' }), refused(/at least one/));
  const { split_off } = await agent('split_proposal', { proposal, scenarios: [b.scenario], title: 'Labels' });
  assert.deepEqual((await read(split_off.proposal)).scenarios.map((s: any) => s.id), [b.scenario]);
  assert.deepEqual((await read(proposal)).scenarios.map((s: any) => s.id), [a.scenario]);
  await approveAll(world, split_off.proposal);
  assert.equal((await agent('read_scenario', { scenario: b.scenario })).state, 'in_effect');
  assert.equal((await read(proposal)).state, 'open');
});

test('splitting a proposal gets around neither an objection nor someone who was asked', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Two parts', kind: 'existing', why: 'Seen in the code.' });
  const sources = [{ reference: 'y.rb:1' }];
  const variations = [{ when: 'The lamp is broken', then: 'Somebody brings a torch.', ends_here: false, proofs: proofs('Look'), sources }];
  const stays = await agent('draft_scenario', { proposal, ...draft(), title: 'Shelves are dusted', situation: 'Spring begins.', outcome: { then: 'Every shelf is clean.', proofs: proofs('Look'), sources }, variations });
  const moves = await agent('draft_scenario', { proposal, ...draft(), title: 'Pallets are counted', situation: 'The year ends.', outcome: { then: 'A list shows how many there are.', proofs: proofs('Look'), sources }, variations, modules: ['Stock'] });
  await agent('submit_proposal', { proposal });
  const sam = world.person('PE-1');
  await as('Olga')(`/proposals/${proposal}/ask`, { person: 'PE-1', what: 'approval' });
  const { revision } = await read(proposal);
  // Dina leads only the module of what stays.
  for (const who of [sam, as('Olga'), as('Dina')]) await who(`/proposals/${proposal}/answer`, { revision, answer: 'object', reason: 'Not like this.' });

  const { split_off } = await agent('split_proposal', { proposal, scenarios: [moves.scenario], title: 'Only the pallets' });
  const objecting = async (id: string) => names((await read(id)).approvals.filter((a: any) => a.answer === 'objected'));
  assert.deepEqual(await objecting(proposal), ['Dina', 'Olga', 'Sam']);
  assert.deepEqual(await objecting(split_off.proposal), ['Olga', 'Sam']);
  assert.ok(!names((await read(split_off.proposal)).approvals).includes('Dina'));
  assert.equal(await approveAll(world, split_off.proposal), 'open', 'the others are not enough');

  for (const who of [sam, as('Olga')]) await who(`/proposals/${split_off.proposal}/answer`, { revision: 1, answer: 'approve' });
  assert.equal((await read(split_off.proposal)).state, 'agreed');
  assert.deepEqual(await objecting(proposal), ['Dina', 'Olga', 'Sam'], 'the other part keeps its objections');
  assert.equal((await agent('read_scenario', { scenario: stays.scenario })).state, 'proposed');
});
