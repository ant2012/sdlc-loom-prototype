// What happens after the agreement: who gets a change, going back, evidence, and tickets.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { approveAll, describeShop, draft, inEffect, openWorld, proofs, Refused, type World } from './world.ts';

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
const kinds = async (id: string) => (await agent('list_points')).found.filter((p: any) => p.about?.id === id).map((p: any) => p.kind).sort();
const stops = async (proposal: string) => (await read(proposal)).problems.filter((p: any) => p.holds_up_the_proposal).map((p: any) => p.text);
const everywhere = { products: ['Web shop', 'Shop tills'] };
const one = [{ when: 'Nobody is there', then: 'It waits for somebody.', ends_here: false, proofs: proofs('It is still there'), sources: [{ reference: 'w.rb:1' }] }];
/** One product owner starts it, and the others approve. */
const giveUp = async (proposal: string, reason: string) => {
  const { proposal: back } = await as('Olga')(`/proposals/${proposal}/give-up`, { reason });
  return approveAll(world, back);
};

/** A drafted change with a new outcome each time. Its other statement stays as it is. */
const startChange = async (then: string, id = refund, more: Record<string, unknown> = {}) => {
  const { proposal } = await agent('start_proposal', { title: then, kind: 'change', why: 'Customers asked.' });
  await agent('draft_scenario', { proposal, scenario: id, ...draft(), ...more, outcome: { then, proofs: proofs('Refund against a test provider') } });
  return proposal as string;
};
const agreed = async (proposal: string) => {
  await agent('submit_proposal', { proposal });
  const near = (await read(proposal)).impact.filter((i: any) => i.holds_up_the_proposal);
  if (near.length) await agent('assess_impact', { proposal, assessments: near.map((i: any) => ({ scenario: i.scenario.id, answer: 'not_affected', reason: 'It stays true.' })) });
  for (const i of (await read(proposal)).impact) for (const p of i.waiting_for ?? []) await world.person(p.id)(`/proposals/${proposal}/not-affected`, { scenario: i.scenario.id });
  assert.equal(await approveAll(world, proposal), 'agreed', (await stops(proposal)).join());
};
const prove = (id: string, proposal: string | undefined, seen_on: string, result = 'matches') => agent('record_evidence', {
  scenario: id, ...(proposal && { proposal }), evidence: ['outcome', 'V1'].map((statement) => ({ statement, reference: 'refund_spec', comes_from: 'production', result, observed: result === 'differs' ? 'Something else happened' : undefined, seen_on, ...everywhere })),
});
const switched = (proposal: string, on: boolean, audience?: string, more = {}) => agent('record_switch', { proposal, on, ...(audience && { audience }), ...more });

before(async () => {
  world = await openWorld();
  ({ agent, people } = await describeShop(world));
  refund = await inEffect(world, agent, draft());
  await agent('describe_products', { fictional: true, audiences: ['Testers', 'Members'].map((name) => ({ product: 'Web shop', name })) });
});
after(() => world.close());

test('a change that only some people get is pointed out until everyone has it', async () => {
  const proposal = await startChange('The customer gets the price within a day.');
  await agreed(proposal);

  await agent('record_module_version', { module: 'Payments', version: 'r2', implements: [refund] });
  const [delivery] = (await read(proposal)).delivery;
  assert.deepEqual(delivery.modules.map((m: any) => [m.implemented_in, m.released]), [['r2', false]]);
  assert.match((await switched(proposal, true, 'Members')).points.join(), /in effect only for Web shop \/ Members/);
  await agent('record_module_version', { module: 'Payments', version: 'r2', released: true });
  const seen = (await read(proposal)).delivery[0];
  assert.equal(seen.modules[0].released, true);
  assert.deepEqual(seen.reported.map((r: any) => [r.for.map((a: any) => a.name), / \(agent\) for /.test(r.by), !!r.since]), [[['Web shop / Members'], true, true]], 'it says who reported it');
  assert.equal((await read(proposal)).can_be_given_up, true);

  assert.deepEqual(await kinds(refund), ['partial_rollout']);
  await switched(proposal, true, 'Web shop / Testers');
  assert.equal((await scenario(refund)).version, 1, 'most people still have the earlier version');
  assert.deepEqual((await scenario(refund)).delivery.map((d: any) => [d.state, d.on_for.only.map((a: any) => a.name)]), [['partly_in_effect', ['Web shop / Members', 'Web shop / Testers']]]);
  await switched(proposal, true);
  assert.equal((await scenario(refund)).version, 2);
  assert.deepEqual([await kinds(refund), await kinds(proposal)], [[], []]);

  // These people get back what they had, and the others keep the new version.
  await switched(proposal, false, 'Testers');
  assert.equal((await scenario(refund)).version, 2);
  assert.match((await agent('list_points', { kind: 'switched_off' })).found[0].text, /switched off for Web shop \/ Testers/);
  await switched(proposal, true);
});

test('a version that is switched off gives way to the earlier one, until it is on again', async () => {
  const change = (await scenario(refund)).open_proposals;
  assert.deepEqual(change, []);
  const { found } = await agent('find_items', { kind: 'proposal', words: 'within a day' });
  const proposal = found[0].id;
  await switched(proposal, false);
  assert.equal((await scenario(refund)).version, 1);
  assert.deepEqual(await kinds(refund), ['switched_off']);
  await switched(proposal, true);
  assert.equal((await scenario(refund)).version, 2);
  await assert.rejects(as('Olga')(`/proposals/${proposal}/give-up`, { reason: 'x' }), refused(/everyone has got it/));
  await assert.rejects(switched(proposal, true), refused(/Nothing in/));
});

test('all product owners together can give up an agreed change, and what was built on it is approved again', async () => {
  const need = (await agent('record_user_need', { title: 'Hourly', team: 'Warehouse', words: 'Faster!', why: 'Calls', processes: ['Returns'] })).need;
  const first = await startChange('The customer gets the price within an hour.');
  await agreed(first);
  const second = await startChange('The customer gets the price within a minute.');
  await agreed(second);
  const third = await startChange('The customer gets the price within a second.', refund, { answers_needs: [need] });
  await agreed(third);
  const state = async () => (await agent('list_needs')).found.find((n: any) => n.id === need).state;

  assert.equal(await state(), 'agreed');
  assert.deepEqual([(await read(first)).can_be_given_up, (await read(third)).can_be_given_up], [undefined, true], 'a newer version took the place of the first');
  await assert.rejects(as('Olga')(`/proposals/${first}/give-up`, { reason: 'x' }), refused(/newer version took its place/));
  await assert.rejects(world.agent(people.Olga).then((a) => a('propose_withdrawing', { proposal: third, withdraws: first, reason: 'x' })), refused(/agreed/));
  const back = await as('Olga')(`/proposals/${third}/give-up`, { reason: 'Banks refuse.' });
  assert.deepEqual([back.state, back.waiting_for.map((p: any) => p.name).sort()], ['open', ['Paul Pos', 'Webb Web']], 'she approves it herself, but not for the others');
  assert.deepEqual((await read(third)).given_up_by.map((p: any) => p.id), [back.proposal]);
  await assert.rejects(as('Webb')(`/proposals/${third}/give-up`, { reason: 'x' }), refused(/proposes this already/));
  assert.equal((await read(third)).state, 'agreed');
  assert.equal(await approveAll(world, back.proposal), 'agreed');
  assert.equal((await read(third)).state, 'withdrawn');
  assert.equal(await state(), 'unanswered');
  assert.equal((await scenario(refund)).version, 2);
});

test('a change that builds on one that was given up has to be approved again', async () => {
  const card = await startChange('The customer gets the price and a card.');
  await agreed(card);
  const two = await startChange('The customer gets the price and two cards.');
  await agent('submit_proposal', { proposal: two });
  const { revision } = await read(two);
  await as('Olga')(`/proposals/${two}/answer`, { revision, answer: 'approve' });
  assert.equal(await giveUp(card, 'No.'), 'agreed');
  const after = await read(two);
  assert.equal(after.revision, revision + 1);
  assert.ok(after.approvals.every((a: any) => a.answer === 'missing'));
  await agent('withdraw_proposal', { proposal: two, reason: 'Test' });
});

test('an audience has one version at a time', async () => {
  const old = await startChange('The customer gets the price by post.');
  await agreed(old);
  await switched(old, true, 'Testers');
  const next = await startChange('The customer gets the price by courier.');
  await agreed(next);
  const states = async () => (await scenario(refund)).delivery.map((d: any) => [d.state, (d.on_for.only ?? []).length]);
  assert.deepEqual(await states(), [['partly_in_effect', 1], ['agreed', 0]]);
  await switched(next, true, 'Testers');
  assert.deepEqual(await states(), [['partly_in_effect', 1]]);
  await switched(next, true);
  assert.deepEqual(await states(), []);
  assert.ok(!(await kinds(refund)).includes('partial_rollout'));
});

test('evidence says in which version it was seen, and does not run out with a newer one', async () => {
  const level = async () => (await scenario(refund)).evidence_level;
  await agent('record_module_version', { module: 'Payments', version: 'r3', implements: [refund], released: true });
  await prove(refund, undefined, 'r3');
  assert.equal(await level(), 'proven');
  await agent('record_module_version', { module: 'Payments', version: 'r5', released: true });
  assert.equal(await level(), 'proven');
  await prove(refund, undefined, 'r5', 'differs');
  assert.equal(await level(), 'differs', 'a newer look corrects it');
  await prove(refund, undefined, 'r5');
  assert.equal(await level(), 'proven');
  assert.deepEqual(new Set((await agent('read_scenario', { scenario: refund, in_full: true })).statements[0].evidence.map((e: any) => e.seen_on)), new Set(['r3', 'r5']), 'and nothing is lost');
});

test('work by people: it can be proven only once people have it', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Parcels', kind: 'change', why: 'Fewer mistakes.' });
  const { scenario: parcels } = await agent('draft_scenario', {
    proposal, title: 'Parcels get a sticker', situation: 'A box arrives at the depot.', processes: [{ process: 'Returns' }], modules: ['Stock'],
    outcome: { then: 'Staff put a sticker on the box.', proofs: proofs('The scan of the sticker', { by_people: true }) },
    variations: [{ when: 'Nobody is there', then: 'It waits for somebody.', ends_here: false, proofs: proofs('It is still there', { comes_from: 'testing_environment', why_not_production: 'Somebody is always there' }) }],
  });
  await agreed(proposal);
  await agent('record_module_version', { module: 'Stock', version: 's1', implements: [parcels], released: true });

  const see = (statement: string, comes_from: string) => agent('record_evidence', { scenario: parcels, evidence: [{ statement, module: 'Stock', reference: 'scan log', comes_from, result: 'matches', seen_on: 's1', ...everywhere }] });
  await assert.rejects(see('outcome', 'production'), refused(/Nobody has got this version/));
  const early = await see('V1', 'testing_environment');
  assert.deepEqual([early.evidence_level, early.seen], ['not_in_effect', '1 of 2'], 'kept, but nothing is proven before people have it');
  await switched(proposal, true);
  const { evidence_level, seen, proven_in } = await scenario(parcels);
  assert.deepEqual([evidence_level, seen, proven_in], ['partly', '1 of 2', 'testing_environment']);
  assert.deepEqual((await see('outcome', 'production')).proven_in, 'both');
  assert.equal((await scenario(parcels)).evidence_level, 'proven');
});

test('"not affected" stays marked until evidence shows it, and otherwise becomes a conflict', async () => {
  const near = await inEffect(world, agent, {
    ...draft(), title: 'A voucher is granted', situation: 'Someone prefers a coupon.', refers_to: [refund],
    outcome: { then: 'Their balance grows.', proofs: proofs('Look at the balance'), sources: [{ reference: 'c.rb:1' }] }, variations: one,
  });
  const beside = await inEffect(world, agent, {
    ...draft(), title: 'A receipt is printed', situation: 'Someone wants paper.',
    outcome: { then: 'The printer hums.', proofs: proofs('Listen to the printer'), sources: [{ reference: 'p.rb:1' }] }, variations: one,
  });
  const proposal = await startChange('The customer gets the price in coins.');
  await agent('assess_impact', { proposal, assessments: [{ scenario: near, answer: 'not_affected', reason: 'Other money.' }, { scenario: beside, answer: 'not_affected', reason: 'Only paper.' }] });
  await agent('submit_proposal', { proposal });
  for (const p of (await read(proposal)).impact.find((i: any) => i.scenario.id === near).waiting_for) await world.person(p.id)(`/proposals/${proposal}/not-affected`, { scenario: near });
  await approveAll(world, proposal);
  assert.deepEqual((await scenario(near)).not_affected_without_evidence.map((n: any) => n.change.id), [proposal]);
  assert.equal((await scenario(beside)).not_affected_without_evidence.length, 1, 'it is marked, too');
  const unproven = async (about: string) => (await agent('list_points', { kind: 'not_proven' })).found.filter((p: any) => p.about.id === about);
  const [point, ...more] = await unproven(proposal);
  assert.ok(point.text.includes(near) && point.people.length > 0 && !more.length, 'one point for each change');
  assert.ok(!point.text.includes(beside), 'nobody had to confirm it');

  await agent('record_module_version', { module: 'Payments', version: 'r6', implements: [refund], released: true });
  const see = (result: string, more = {}) => agent('record_evidence', { scenario: near, evidence: ['outcome', 'V1'].map((statement) => ({ statement, reference: 'spec', comes_from: 'production', result, observed: result === 'differs' ? 'Something else happened' : undefined, seen_on: 'r6', ...everywhere, ...more })) });
  await see('matches');
  assert.equal((await scenario(near)).not_affected_without_evidence.length, 1, 'people do not have the change yet');
  await switched(proposal, true);
  await assert.rejects(see('matches', { conflicts_with: refund }), refused(/Only what differs/));
  await see('differs', { conflicts_with: refund });
  const { conflicts } = await scenario(near);
  assert.deepEqual(conflicts[0].between.map((s: any) => s.id).sort(), [near, refund].sort());
  assert.ok((await as('Dina')(`/attention/${people.Dina}`)).notifications.some((n: any) => /in conflict/.test(n.text)));
  assert.ok((await agent('list_points', { kind: 'conflict' })).found.some((p: any) => p.about.id === near));
  await see('matches');
  assert.deepEqual((await scenario(near)).not_affected_without_evidence, []);
  assert.deepEqual((await scenario(near)).conflicts, []);
  assert.deepEqual(await unproven(proposal), []);
});

test('a change of words that the software already does has nothing to prove about others', async () => {
  const near = await inEffect(world, agent, {
    ...draft(), title: 'A gift card is granted', situation: 'Someone prefers a card.', refers_to: [refund],
    outcome: { then: 'The card grows.', proofs: proofs('Look at the card'), sources: [{ reference: 'c.rb:1' }] }, variations: one,
  });
  const unproven = async () => (await scenario(near)).not_affected_without_evidence.map((n: any) => n.change.id);
  await agent('record_module_version', { module: 'Payments', version: 'w1', released: true });
  const proposal = await startChange('The customer gets the price, in better words.');
  await agreed(proposal);
  assert.deepEqual(await unproven(), [proposal], 'nobody knows yet what will be built');
  await agent('record_module_version', { module: 'Payments', version: 'w1', implements: [refund] });
  assert.deepEqual(await unproven(), []);
});

test('a change builds on what was seen today', async () => {
  const mug = { ...draft(), title: 'A mug is given away', situation: 'Someone buys tea.', outcome: { then: 'A mug lies in the parcel.', proofs: proofs('The packing list'), sources: [{ reference: 'm.rb:1' }] }, variations: one };
  const base = await inEffect(world, agent, mug);
  const other = await inEffect(world, agent, { ...mug, title: 'Tea is weighed', situation: 'Tea is on the scales.', outcome: { then: 'The label shows the weight.', proofs: proofs('The label'), sources: [{ reference: 't.rb:1' }] } });
  const proposal = await startChange('Two mugs lie in the parcel.', base, { ...mug, refers_to: [other] });
  await agent('submit_proposal', { proposal });
  const waits = async () => (await stops(proposal)).filter((s: string) => /running software first/.test(s));
  const [changes, relies, ...more] = await waits();
  assert.match(changes, /It changes what happens normally/);
  assert.match(relies, new RegExp(`It relies on ${other}`));
  assert.equal(more.length, 0, 'what stays needs nothing');
  assert.equal(await approveAll(world, proposal, true), 'open');

  const see = (id: string, statement: string, more = {}) => agent('record_evidence', { scenario: id, evidence: [{ statement, reference: 'The log of today', comes_from: 'production', result: 'matches', seen_on: 'r6', ...everywhere, ...more }] });
  await see(base, 'outcome');
  assert.equal((await waits()).length, 1, 'evidence settles it');
  await see(other, 'outcome');
  await see(other, 'V1', { comes_from: 'testing_environment', why_not_production: 'The shop never closes' });
  assert.deepEqual(await waits(), []);
  const { builds_on } = await read(proposal);
  assert.deepEqual(builds_on.map((b: any) => [b.on.id, b.how]), [[base, 'changes'], [other, 'relies_on']]);
  assert.deepEqual(builds_on[1].statements.map((s: any) => [s.known, s.why_not_production]), [['proven', undefined], ['proven', 'The shop never closes']], 'approvers see where it was seen, and why');
  assert.match((await read(proposal)).waits_only_for_a_person, /approve once more/, 'an agent settled the last thing, but decides nothing');
  await as('Olga')(`/proposals/${proposal}/answer`, { revision: (await read(proposal)).revision, answer: 'approve' });
  assert.equal((await read(proposal)).state, 'agreed');

  const { proposal: two } = await agent('start_proposal', { title: 'More about tea', kind: 'change', why: 'Asked for.' });
  const both: string[] = [];
  for (const name of ['Tea is wrapped', 'Tea is sealed']) {
    both.push((await agent('draft_scenario', { ...mug, proposal: two, title: name, situation: `${name} after it was weighed.`, outcome: { then: `${name}.`, proofs: proofs('The log') }, refers_to: [other] })).scenario);
  }
  assert.deepEqual((await agent('read_proposal', { proposal: two })).builds_on.map((b: any) => [b.on.id, b.for]), [[other, both]], 'what both rely on is listed once');

  // The next change builds on this one, which nobody has yet. There is nothing to look at.
  const next = await startChange('Three mugs lie in the parcel.', base, mug);
  assert.doesNotMatch(JSON.stringify((await agent('read_proposal', { proposal: next })).problems), /running software/);
  await switched(proposal, true);
  await agreed(next);
  await see(base, 'outcome', { result: 'differs', observed: 'One mug, as before' });
  assert.equal((await read(next)).state, 'open', 'it turned out different, so what builds on it is approved again');
  await agent('withdraw_proposal', { proposal: next, reason: 'Test' });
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
  assert.ok(!(await mine('closed_unproven')).includes(refund), 'nobody has it yet, so nothing can be proven');
  await switched(proposal, true);
  assert.ok((await mine('closed_unproven')).includes(refund));
  await agent('read_in_tickets', { tickets: [ticket('T-2', { refers_to: [refund] })] });
  await switched(proposal, false);
  assert.equal(await giveUp(proposal, 'Too heavy.'), 'agreed');
  assert.deepEqual(await mine('ticket_outdated'), ['T-2']);
  assert.equal((await agent('list_tickets', { state: 'open' })).total, 2);
});

test('a retired scenario leaves code behind, until a released version is without it', async () => {
  const { proposal } = await agent('start_proposal', { title: 'No more stickers', kind: 'change', why: 'Too slow.' });
  const { found: [parcels] } = await agent('find_scenarios', { words: 'sticker' });
  await agent('propose_retiring', { proposal, scenario: parcels.id, reason: 'Nobody reads them.' });
  await agreed(proposal);
  await switched(proposal, true);
  assert.equal((await scenario(parcels.id)).state, 'retired');
  assert.ok((await kinds(parcels.id)).includes('leftover_code'));
  await agent('record_module_version', { module: 'Stock', version: 's2', implements: [parcels.id] });
  assert.ok((await kinds(parcels.id)).includes('leftover_code'), 'not released yet');
  await agent('record_module_version', { module: 'Stock', version: 's2', released: true });
  assert.ok(!(await kinds(parcels.id)).includes('leftover_code'));
});

test('scenarios of a batch belong together', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Split in two', kind: 'change', why: 'Two situations.' });
  const ids = [];
  for (const [title, situation, then] of [['Tea is served', 'A guest sits down.', 'A cup comes.'], ['Music plays', 'The evening begins.', 'A band starts.']]) {
    ids.push((await agent('draft_scenario', { proposal, ...draft(), title, situation, outcome: { then, proofs: proofs('Look') }, variations: one, batch: 1 })).scenario);
  }
  await assert.rejects(agent('split_proposal', { proposal, scenarios: [ids[0]], title: 'x' }), refused(/batch/));
  await agreed(proposal);
  assert.match((await switched(proposal, true, undefined, { scenarios: [ids[0]] })).points.join(), /batch 1 belong together/);
  assert.doesNotMatch((await switched(proposal, true)).points.join(), /batch/);
});

test('a system shows what is left to take over, and a process where its products differ', async () => {
  const system = await agent('read_item', { item: 'SY-' + (await agent('find_items', { kind: 'system' })).found[0].id.slice(3) });
  assert.ok(system.what_is_left.of_these_only_here > 0);
  await inEffect(world, agent, {
    ...draft(), title: 'Coins are counted', situation: 'A till closes for the day.', outcome: { then: 'The sum is shown.', sources: [{ reference: 'a:1' }] },
    variations: [{ when: 'It is a web order', then: 'Nothing is counted.', ends_here: false, only_for_products: ['Web shop'], sources: [{ reference: 'a:2' }] }],
  });
  const { products_differ } = await agent('read_item', { item: 'Returns' });
  assert.deepEqual(products_differ.map((d: any) => [d.product.name, d.statement]), [['Web shop', 'V1']]);
});

test('a scenario moves to another module without changing what it says', async () => {
  const id = await inEffect(world, agent, { ...draft(), title: 'Keys are handed out', situation: 'A new colleague starts.', outcome: { then: 'They can open the door.', proofs: proofs('Open it'), sources: [{ reference: 'k:1' }] }, variations: one });
  const { proposal } = await agent('start_proposal', { title: 'Keys with the stock', kind: 'change', why: 'One place.' });
  await agent('propose_moving', { proposal, scenario: id, modules: ['Stock'], reason: 'One place.' });
  await agent('submit_proposal', { proposal });
  const seen = await read(proposal);
  assert.deepEqual(seen.approvals.map((a: any) => a.person.name).sort(), ['Dina Pay', 'Dirk Stock'], 'only the team leads approve');
  assert.deepEqual(seen.scenarios[0].moves_to.map((m: any) => m.name), ['Shop / Stock']);
  assert.equal(await approveAll(world, proposal), 'agreed');
  assert.equal((await scenario(id)).version, 1);
  assert.deepEqual((await scenario(id)).modules.map((m: any) => m.name), ['Shop / Stock']);
  await agent('record_module_version', { module: 'Stock', version: 's3', implements: [id], released: true });
  await switched(proposal, true);
  await assert.rejects(as('Olga')(`/proposals/${proposal}/give-up`, { reason: 'x' }), refused(/everyone has got it/));
});

test('a product leaves a scenario, and it stays as it is for the others', async () => {
  const id = await inEffect(world, agent, { ...draft(), title: 'Bags are offered', situation: 'Somebody has paid.', outcome: { then: 'A bag lies on the counter.', proofs: proofs('Look'), sources: [{ reference: 'b:1' }] }, variations: one });
  const { proposal } = await agent('start_proposal', { title: 'No bags in the web shop', kind: 'change', why: 'Nobody needs them.' });
  await assert.rejects(agent('propose_leaving', { proposal, scenario: id, process: 'Returns', reason: 'x' }), refused(/propose_retiring/));
  await agent('propose_leaving', { proposal, scenario: id, process: 'Returns', products: ['Web shop'], reason: 'Nobody needs them.' });
  await agent('submit_proposal', { proposal });
  const names = (list: any[]) => list.map((a) => a.person.name).sort();
  const seen = await read(proposal);
  assert.deepEqual([names(seen.approvals), names(seen.notified).includes('Paul Pos')], [['Dina Pay', 'Olga Owner', 'Webb Web'], true]);
  assert.deepEqual(seen.scenarios[0].leaves, [{ process: seen.scenarios[0].leaves[0].process, products: [{ id: seen.scenarios[0].leaves[0].products[0].id, name: 'Web shop' }], behavior: 'changed' }]);
  assert.equal(await approveAll(world, proposal), 'agreed');
  assert.deepEqual((await scenario(id)).only_for.map((p: any) => p.name), ['Shop tills']);
  await switched(proposal, true);
  assert.deepEqual([(await scenario(id)).state, (await scenario(id)).version], ['in_effect', 1]);
});
