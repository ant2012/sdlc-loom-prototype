// What happens after the agreement: rollout, switching, going back, evidence, tickets, and decisions.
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
const scenario = (id: string) => agent('read_scenario', { scenario: id });
const kinds = async (id: string) => (await agent('list_points')).found.filter((p: any) => p.about?.id === id && p.kind !== 'renew_evidence' /* has a test of its own */).map((p: any) => p.kind).sort();
const stops = async (proposal: string) => (await read(proposal)).problems.filter((p: any) => p.holds_up_the_proposal).map((p: any) => p.text);
const day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString('sv');

/** A drafted change with a new outcome each time. Its other statement stays as it is. */
const startChange = async (then: string, id = refund, more: Record<string, unknown> = {}) => {
  const { proposal } = await agent('start_proposal', { title: then, kind: 'change', why: 'Customers asked.', ...more });
  await agent('draft_scenario', { proposal, scenario: id, ...draft(), outcome: { then, proof: 'Refund against a test provider' } });
  return proposal as string;
};
const agreed = async (proposal: string) => {
  await agent('submit_proposal', { proposal });
  const near = (await read(proposal)).impact.filter((i: any) => i.holds_up_the_proposal);
  if (near.length) await agent('assess_impact', { proposal, assessments: near.map((i: any) => ({ scenario: i.scenario.id, answer: 'not_affected', reason: 'It stays true.' })) });
  for (const i of (await read(proposal)).impact) for (const p of i.waiting_for ?? []) await world.person(p.id)(`/proposals/${proposal}/not-affected`, { scenario: i.scenario.id });
  assert.equal(await approveAll(world, proposal), 'agreed', (await stops(proposal)).join());
};
const prove = (id: string, proposal: string, seen_on: string, result = 'matches') => agent('record_evidence', {
  scenario: id, proposal, evidence: ['outcome', 'V1'].map((statement) => ({ statement, kind: 'test', reference: 'refund_spec', result, seen_on })),
});
const switched = (proposal: string, on: boolean, audience?: string, more = {}) => agent('record_switch', { proposal, on, ...(audience && { audience }), ...more });

before(async () => {
  world = await openWorld();
  ({ agent, people } = await describeShop(world));
  refund = await inEffect(world, agent, draft());
  await agent('describe_products', { fictional: true, audiences: [{ name: 'Testers' }, { name: 'Members' }, { name: 'Strangers' }] });
});
after(() => world.close());

test('a rollout is approved with the change, and going beyond it is pointed out', async () => {
  const proposal = await startChange('The customer gets the price within a day.');
  await agent('plan_rollout', { proposal, steps: [{ audience: 'Testers', pilot: true }, { audience: 'Members' }] });
  assert.match((await stops(proposal)).join(), /what ends the partial rollout/);
  await agent('plan_rollout', { proposal, ends_on: day(-1) });
  await agreed(proposal);

  // Not ready yet: nothing is built.
  assert.equal((await read(proposal)).delivery[0].ready, false);
  await agent('record_module_version', { module: 'Payments', version: 'r2', implements: [refund] });
  await prove(refund, proposal, 'r2');
  let [delivery] = (await read(proposal)).delivery;
  assert.deepEqual(delivery.modules.map((m: any) => [m.implemented_in, m.verified, m.released]), [['r2', true, false]]);
  await agent('record_module_version', { module: 'Payments', version: 'r2', released: true });
  assert.equal((await read(proposal)).delivery[0].ready, true);

  await switched(proposal, true, 'Members');
  assert.deepEqual(await kinds(refund), ['beyond_rollout']);
  await switched(proposal, true, 'Testers');
  assert.deepEqual(await kinds(refund), []);
  assert.deepEqual(await kinds(proposal), ['rollout_overdue']);
  await switched(proposal, true, 'Strangers');
  assert.deepEqual(await kinds(refund), ['beyond_rollout']);
  assert.equal((await scenario(refund)).version, 1);
  assert.deepEqual((await scenario(refund)).delivery[0].on_for.only.map((a: any) => a.name), ['Members', 'Testers', 'Strangers']);

  const { proposal: more } = await agent('plan_rollout', { proposal, why: 'It works.', ends_when: 'Everyone has it', steps: [{ audience: 'Strangers' }, { audience: 'everyone' }] });
  await agreed(more);
  assert.deepEqual(await kinds(refund), []);
  await switched(proposal, true);
  assert.equal((await scenario(refund)).version, 2);
  assert.deepEqual(await kinds(proposal), []);
});

test('a version that is switched off gives way to the earlier one, until it is on again', async () => {
  const change = (await scenario(refund)).open_proposals;
  assert.deepEqual(change, []);
  const { found } = await agent('find_items', { kind: 'proposal', words: 'within a day' });
  const proposal = found.find((p: any) => !/Rollout/.test(p.name)).id;
  await switched(proposal, false);
  assert.equal((await scenario(refund)).version, 1);
  assert.deepEqual(await kinds(refund), ['switched_off']);
  await switched(proposal, true);
  assert.equal((await scenario(refund)).version, 2);
  await assert.rejects(as('Olga')(`/proposals/${proposal}/give-up`, { reason: 'x' }), refused(/in effect for everyone/));
  await assert.rejects(switched(proposal, true), refused(/Nothing in/));
});

test('all product owners together can give up an agreed change, and what was built on it is approved again', async () => {
  const need = (await agent('record_user_need', { title: 'Hourly', stakeholder: 'Warehouse', words: 'Faster!', why: 'Calls', about: 'Returns' })).need;
  const first = await startChange('The customer gets the price within an hour.', refund, { answers_needs: [need] });
  await agreed(first);
  const second = await startChange('The customer gets the price within a minute.');
  await agreed(second);
  const third = await startChange('The customer gets the price within a second.');
  await agreed(third);
  const state = async () => (await agent('list_needs')).found.find((n: any) => n.id === need).state;

  await assert.rejects(as('Dina')(`/proposals/${third}/give-up`, { reason: 'x' }), refused(/up to/));
  // The second one was replaced by the third before it came into effect, so there is nothing to give up.
  await assert.rejects(as('Olga')(`/proposals/${second}/give-up`, { reason: 'x' }), refused(/Going back takes/));
  await assert.rejects(world.agent(people.Olga).then((a) => a('withdraw_proposal', { proposal: third, reason: 'x' })), refused(/agreed/));
  assert.equal((await as('Olga')(`/proposals/${third}/give-up`, { reason: 'Banks refuse.' })).state, 'agreed');
  for (const p of ['Webb', 'Paul']) await as(p)(`/proposals/${third}/give-up`, { reason: 'Banks refuse.' });
  assert.equal((await read(third)).state, 'withdrawn');
  assert.equal(await state(), 'unanswered');
  assert.equal((await scenario(refund)).version, 2);
});

test('a change that builds on one that was given up has to be approved again', async () => {
  const one = await startChange('The customer gets the price and a card.');
  await agreed(one);
  const two = await startChange('The customer gets the price and two cards.');
  await agent('submit_proposal', { proposal: two });
  const { revision } = await read(two);
  await as('Olga')(`/proposals/${two}/answer`, { revision, answer: 'approve' });
  for (const p of ['Olga', 'Webb', 'Paul']) await as(p)(`/proposals/${one}/give-up`, { reason: 'No.' });
  const after = await read(two);
  assert.equal(after.revision, revision + 1);
  assert.ok(after.approvals.every((a: any) => a.answer === 'missing'));
  await agent('withdraw_proposal', { proposal: two, reason: 'Test' });
});

test('a newer version says what happens to a rollout that is running', async () => {
  const old = await startChange('The customer gets the price by post.');
  await agent('plan_rollout', { proposal: old, steps: [{ audience: 'Testers' }], ends_when: 'Ten refunds went well' });
  await agreed(old);
  await switched(old, true, 'Testers');
  const next = await startChange('The customer gets the price by courier.');
  assert.match((await stops(next)).join(), /is being rolled out/);
  await agent('plan_rollout', { proposal: next, running_rollout: 'continues', steps: [{ audience: 'Testers' }, { audience: 'everyone' }], ends_when: 'It works' });
  await agreed(next);
  const states = async () => (await scenario(refund)).delivery.map((d: any) => [d.state, (d.on_for.only ?? []).length]);
  assert.deepEqual(await states(), [['overtaken', 1], ['agreed', 0]]);
  // An audience has one version at a time.
  await switched(next, true, 'Testers');
  assert.deepEqual(await states(), [['agreed', 1]]);
  await switched(next, true);
  assert.deepEqual(await states(), []);
  assert.ok((await kinds(refund)).includes('not_ready'));
});

test('evidence belongs to a version of a module, and unchanged statements keep theirs', async () => {
  const level = async () => (await scenario(refund)).evidence_level;
  await agent('record_module_version', { module: 'Payments', version: 'r3', implements: [refund], released: true });
  await agent('record_evidence', { scenario: refund, evidence: ['outcome', 'V1'].map((statement) => ({ statement, kind: 'test', reference: 'spec', result: 'matches', seen_on: 'r3' })) });
  assert.equal(await level(), 'full');
  await agent('record_module_version', { module: 'Payments', version: 'r4', effects: [{ scenario: refund, answer: 'not_affected', reason: 'Only a color.' }] });
  assert.equal(await level(), 'full');
  const { evidence_to_renew } = await agent('record_module_version', { module: 'Payments', version: 'r5' });
  assert.deepEqual(evidence_to_renew.first.map((s: any) => s.id), [refund]);
  assert.equal(await level(), 'outdated');
  assert.ok((await agent('list_points', { kind: 'renew_evidence' })).found.some((p: any) => p.about.id === refund));
  await agent('record_evidence', { scenario: refund, evidence: ['outcome', 'V1'].map((statement) => ({ statement, kind: 'test', reference: 'spec', result: 'matches', seen_on: 'r5' })) });
  assert.equal(await level(), 'full');
});

test('manual steps: the team adopts them, and evidence can come later', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Parcels', kind: 'change', why: 'Fewer mistakes.' });
  const { scenario: parcels } = await agent('draft_scenario', {
    proposal, title: 'Parcels get a sticker', situation: 'A box arrives at the depot.', processes: [{ process: 'Returns' }], modules: ['Stock'], teams: ['Warehouse'],
    outcome: { then: 'Staff put a sticker on the box.', proof: 'The scan of the sticker', manual: true, recheck: 'monthly', expected_by: day(30) }, variations: [],
  });
  await agreed(proposal);
  await agent('record_module_version', { module: 'Stock', version: 's1', implements: [parcels], released: true });
  assert.equal((await read(proposal)).delivery[0].evidence_expected_later.length, 1);
  await assert.rejects(as('Dirk')(`/proposals/${proposal}/adopt`, { team: 'Warehouse' }), refused(/Only the lead/));
  await as('Wanda')(`/proposals/${proposal}/adopt`, { team: 'Warehouse' });
  assert.equal((await read(proposal)).delivery[0].teams[0].adopted, true);
  await switched(proposal, true);
  await agent('record_evidence', { scenario: parcels, evidence: [{ statement: 'outcome', module: 'Stock', kind: 'trace', reference: 'scan log', result: 'matches', seen_on: 's1' }] });
  assert.equal((await scenario(parcels)).evidence_level, 'full');
  // Two months later, the traces are due again.
  await world.pool.query("alter table event disable trigger history; update event set at = at - interval '60 days'; alter table event enable trigger history");
  assert.equal((await scenario(parcels)).evidence_level, 'outdated');
});

test('"not affected" stays marked until evidence shows it, and otherwise becomes a conflict', async () => {
  const near = await inEffect(world, agent, {
    ...draft(), title: 'A voucher is granted', situation: 'Someone prefers a coupon.', refers_to: [refund],
    outcome: { then: 'Their balance grows.', sources: [{ reference: 'c.rb:1' }] }, variations: [],
  });
  const proposal = await startChange('The customer gets the price in coins.');
  await agent('assess_impact', { proposal, assessments: [{ scenario: near, answer: 'not_affected', reason: 'Other money.' }] });
  await agent('submit_proposal', { proposal });
  for (const p of (await read(proposal)).impact.find((i: any) => i.scenario.id === near).waiting_for) await world.person(p.id)(`/proposals/${proposal}/not-affected`, { scenario: near });
  await approveAll(world, proposal);
  assert.deepEqual((await scenario(near)).not_affected_without_evidence.map((n: any) => n.change.id), [proposal]);

  await agent('record_module_version', { module: 'Payments', version: 'r6', implements: [refund], released: true });
  const see = (result: string) => agent('record_evidence', { scenario: near, evidence: [{ statement: 'outcome', kind: 'test', reference: 'spec', result, seen_on: 'r6' }] });
  await see('differs');
  const { conflicts } = await scenario(near);
  assert.deepEqual(conflicts[0].between.map((s: any) => s.id).sort(), [near, refund].sort());
  assert.ok((await as('Dina')(`/attention/${people.Dina}`)).notifications.some((n: any) => /in conflict/.test(n.text)));
  await assert.rejects(as('Wanda')(`/conflicts/${conflicts[0].id}/close`, { note: 'x' }), refused(/Only the product owners/));
  await as('Olga')(`/conflicts/${conflicts[0].id}/close`, { note: 'The test was wrong.' });
  await see('matches');
  assert.deepEqual((await scenario(near)).not_affected_without_evidence, []);
  assert.deepEqual((await scenario(near)).conflicts, []);
});

test('tickets are compared with the scenarios', async () => {
  const proposal = await startChange('The customer gets the price as gold.');
  await agreed(proposal);
  const ticket = (id: string, more: Record<string, unknown>) => ({ id, title: `Do ${id}`, state: 'open', team: 'Payments team', ...more });
  const mine = async (kind: string) => (await agent('list_points', { kind })).found.map((p: any) => p.ticket ?? p.about.id);
  await agent('read_in_tickets', { tickets: [ticket('T-1', {})] });
  assert.deepEqual(await mine('no_ticket'), [refund]);
  assert.deepEqual(await mine('work_without_scenario'), ['T-1']);
  await assert.rejects(as('Dirk')('/tickets/T-1/no-scenario', { reason: 'x' }), refused(/team lead/));
  await as('Dina')('/tickets/T-1/no-scenario', { reason: 'Only a library.' });
  assert.deepEqual(await mine('work_without_scenario'), []);

  await agent('read_in_tickets', { tickets: [ticket('T-2', { refers_to: [refund], differs: 'It says silver.' })] });
  assert.deepEqual(await mine('no_ticket'), []);
  assert.deepEqual(await mine('ticket_differs'), ['T-2']);
  await agent('read_in_tickets', { tickets: [ticket('T-2', { refers_to: [refund], state: 'closed' })] });
  assert.ok((await mine('closed_unproven')).includes(refund));
  await agent('read_in_tickets', { tickets: [ticket('T-2', { refers_to: [refund] })] });
  for (const p of ['Olga', 'Webb', 'Paul']) await as(p)(`/proposals/${proposal}/give-up`, { reason: 'Too heavy.' });
  assert.deepEqual(await mine('ticket_outdated'), ['T-2']);
  assert.equal((await agent('list_tickets', { state: 'open' })).total, 2);
});

test('a decision is looked at again on its day, and a retired scenario leaves code behind', async () => {
  const { proposal } = await agent('start_proposal', { title: 'No more stickers', kind: 'change', why: 'Too slow.', revisit_on: day(-1) });
  const { found: [parcels] } = await agent('find_scenarios', { words: 'sticker' });
  await agent('propose_retiring', { proposal, scenario: parcels.id, reason: 'Nobody reads them.' });
  await agreed(proposal);
  const [decision] = (await read(proposal)).decisions;
  assert.deepEqual(await kinds(decision.id), ['revisit_decision']);
  await switched(proposal, true);
  assert.equal((await scenario(parcels.id)).state, 'retired');
  assert.ok((await kinds(parcels.id)).includes('leftover_code'));
  await agent('record_module_version', { module: 'Stock', version: 's2', removes_leftover_of: [parcels.id] });
  assert.ok(!(await kinds(parcels.id)).includes('leftover_code'));
});

test('product owners confirm a decision, and it is quiet until the next day it is due', async () => {
  const proposal = await startChange('The customer gets the price in silver.', refund, { revisit_on: day(-1) });
  await agreed(proposal);
  const { id } = (await read(proposal)).decisions[0];
  assert.deepEqual(await kinds(id), ['revisit_decision']);
  await assert.rejects(as('Dina')(`/decisions/${id}/confirm`, { note: 'x' }), refused(/up to/));
  await as('Olga')(`/decisions/${id}/confirm`, { note: 'Still right.', revisit_on: day(90) });
  assert.deepEqual(await kinds(id), []);
  const { decision } = await agent('read_item', { item: id });
  assert.equal(decision.confirmed[0].note, 'Still right.');
  assert.ok(decision.approved_by.length >= 4);
});

test('scenarios of a batch are switched together', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Split in two', kind: 'change', why: 'Two situations.', batch: true });
  const ids = [];
  for (const [title, situation, then] of [['Tea is served', 'A guest sits down.', 'A cup comes.'], ['Music plays', 'The evening begins.', 'A band starts.']]) {
    ids.push((await agent('draft_scenario', { proposal, ...draft(), title, situation, outcome: { then, proof: 'Look' }, variations: [] })).scenario);
  }
  await assert.rejects(agent('split_proposal', { proposal, scenarios: [ids[0]], title: 'x' }), refused(/batch/));
  await agreed(proposal);
  await assert.rejects(switched(proposal, true, undefined, { scenarios: [ids[0]] }), refused(/batch/));
  assert.equal((await switched(proposal, true)).scenarios_changed, 2);
});

test('a system shows what is left to take over, and a process where its products differ', async () => {
  const system = await agent('read_item', { item: 'SY-' + (await agent('find_items', { kind: 'system' })).found[0].id.slice(3) });
  assert.ok(system.what_is_left.of_these_only_here > 0);
  await inEffect(world, agent, {
    ...draft(), title: 'Coins are counted', situation: 'A till closes for the day.', outcome: { then: 'The sum is shown.', sources: [{ reference: 'a:1' }] },
    variations: [{ when: 'It is a web order', then: 'Nothing is counted.', only_for_product: 'Web shop', sources: [{ reference: 'a:2' }] }],
  });
  const { products_differ } = await agent('read_item', { item: 'Returns' });
  assert.deepEqual(products_differ.map((d: any) => [d.product.name, d.statement]), [['Web shop', 'V1']]);
});
