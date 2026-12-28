import assert from 'node:assert/strict';
import { exportAll, holdBack } from '../src/export.ts';
import { answerFrom } from '../ui/lib/copy.ts';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { describeDatabase, file } from '../db/diagram.ts';
import { act, type Actor } from '../src/db.ts';
import { dismissFinding } from '../src/findings.ts';
import { answerProposal, confirmNotAffected, giveUp } from '../src/proposals.ts';
import { upgrade } from '../src/setup.ts';
import { closeMark } from '../src/scenarios.ts';
import { closeQuestion } from '../src/talk.ts';
import { approveAll, checked, describeShop, draft, inEffect, openWorld, proofs, Refused, type World } from './world.ts';

// Words with an underscore in the skills that are answers, not tools.
const notTools = ['comes_from', 'testing_environment', 'why_not_production', 'by_people', 'seen_at', 'seen_on', 'conflicts_with', 'looks_wrong', 'cannot_tell', 'not_affected', 'settles_questions', 'answers_needs', 'refers_to', 'source_base', 'only_situations', 'leads_to', 'only_for_products', 'ends_here', 'accepted_drawbacks'];

let world: World;
let agent: Awaited<ReturnType<World['agent']>>;
let people: Record<string, string>;

const refused = (words: RegExp) => (error: unknown) => {
  assert.ok(error instanceof Refused, String(error));
  assert.match(error.message, words);
  return true;
};
const names = (list: { person: { name: string } }[]) => list.map((a) => a.person.name.split(' ')[0]).sort();
const read = (proposal: string) => agent('read_proposal', { proposal });
const stops = async (proposal: string) => (await read(proposal)).problems.filter((p: any) => p.holds_up_the_proposal).map((p: any) => p.text);
const startChange = async (title = 'Change') => (await agent('start_proposal', { title, kind: 'change', why: 'Customers asked.' })).proposal;

// Texts far enough from each other that Loom does not ask about an overlap.
const restock = {
  title: 'Goods go back on the shelf', situation: 'The warehouse checked what arrived.',
  outcome: { then: 'The number available for sale goes up.', proofs: proofs('Count before and after'), sources: [{ reference: 'stock.rb:1' }] }, modules: ['Stock'],
};
const credit = {
  title: 'Store credit is granted', situation: 'Someone prefers a voucher over money.',
  outcome: { then: 'Their balance grows by the agreed sum.', proofs: proofs('Look at the balance'), sources: [{ reference: 'credit.rb:1' }] },
};
const receipt = {
  title: 'An email confirms everything', situation: 'All steps are finished.',
  outcome: { then: 'A message lists each amount.', proofs: proofs('Read the outgoing message'), sources: [{ reference: 'mail.rb:1' }] }, modules: ['Stock'],
};

before(async () => {
  world = await openWorld();
  ({ agent, people } = await describeShop(world));
});
after(() => world.close());

test('an agent must act for someone', async () => {
  const nobody = await world.agent();
  await assert.rejects(nobody('get_overview'), refused(/acts for a person or a team/));
  const wrong = await world.agent('MO-1');
  await assert.rejects(wrong('start_proposal', { title: 'x', kind: 'change', why: 'x' }), refused(/neither/));
});

test('agents have no tool for what only people may do', async () => {
  const { tools } = await (await world.connect('PE-1')).listTools();
  assert.equal(tools.length, 47);
  assert.deepEqual(tools.filter((t) => /approve|object|confirm|close|effect/.test(t.name)), []);
});

test('the rules refuse agents as well, even for someone who may approve', async () => {
  const actor: Actor = { agent: 'Test agent', actsFor: people.Olga };
  const x = { proposal: 'PP-1', scenario: 'SC-1' };
  for (const run of [
    () => act(world.pool, actor, 'answer', x, (tx, e) => answerProposal(tx, e, actor, { ...x, revision: 1, answer: 'approve' })),
    () => act(world.pool, actor, 'confirm', x, (tx, e) => confirmNotAffected(tx, e, actor, x)),
    () => act(world.pool, actor, 'dismiss', x, (tx, e) => dismissFinding(tx, e, actor, { ...x, finding: 1, reason: 'x' })),
    () => act(world.pool, actor, 'give-up', x, (tx, e) => giveUp(tx, e, actor, { proposal: 'PP-1', reason: 'x' })),
    () => act(world.pool, actor, 'close', x, (tx, e) => closeQuestion(tx, e, actor, { question: 1, how: 'dismissed', note: 'x' })),
  ]) await assert.rejects(run, /Only a person can/);
});

test('describing twice updates instead of adding', async () => {
  const again = await agent('describe_organization', { fictional: true, people: [{ name: 'olga owner', description: 'Head of returns' }] });
  assert.deepEqual(again.added, []);
  const { found: [olga] } = await agent('find_items', { kind: 'person', words: 'olga' });
  assert.equal(olga.description, 'Head of returns');
  assert.equal(olga.fictional, true);
});

test('Loom points out what nobody is responsible for', async () => {
  const { gaps } = await agent('describe_systems', { systems: [{ name: 'Old mailer' }] });
  assert.deepEqual(gaps.map((g: any) => g.item.name), ['Old mailer / Old mailer']);
  await agent('describe_systems', { systems: [{ name: 'Old mailer', team: 'Stock team' }] });
  assert.deepEqual((await agent('get_overview')).nobody_is_responsible, []);
});

test('existing behavior comes into effect once everyone needed has approved', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Describe restocking', kind: 'existing', why: 'Starting coverage' });
  const { scenario, problems } = await agent('draft_scenario', { proposal, ...draft(restock) });
  assert.deepEqual(problems, []);
  await agent('submit_proposal', { proposal });
  const { approvals, revision, impact } = await read(proposal);
  assert.deepEqual(names(approvals), ['Dirk', 'Olga', 'Paul', 'Wanda', 'Webb'], 'what is there today can also be wrong in what people do');
  assert.deepEqual(impact, []);
  await assert.rejects(world.person(people.Dina)(`/proposals/${proposal}/answer`, { revision, answer: 'approve' }), refused(/not needed/));
  await world.person(people.Olga)(`/proposals/${proposal}/answer`, { revision, answer: 'approve' });
  assert.equal((await agent('read_scenario', { scenario })).state, 'proposed');
  assert.equal(await approveAll(world, proposal), 'agreed');
  const done = await agent('read_scenario', { scenario });
  assert.equal(done.state, 'in_effect');
  assert.equal(done.version, 1);
  assert.equal(done.evidence_level, 'not_yet');
  assert.equal(done.decisions[0].why, 'Starting coverage');
});

test('an open question holds up the agreement until a person closes it', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Describe credit', kind: 'existing', why: 'Starting coverage' });
  await agent('draft_scenario', { proposal, ...draft(credit), questions: ['Do guests get it too?'] });
  await agent('submit_proposal', { proposal });
  assert.equal(await approveAll(world, proposal), 'open');
  const { questions } = await world.person(people.Olga)(`/attention/${people.Olga}`);
  assert.equal(questions[0].question, 'Do guests get it too?');
  await agent('answer_question', { question: questions[0].id, answer: 'No.' });
  assert.equal((await read(proposal)).state, 'open');
  await world.person(people.Olga)(`/questions/${questions[0].id}/close`, { how: 'dismissed', note: 'Guests have no account.' });
  assert.equal((await read(proposal)).state, 'agreed');
});

test('a scenario needs a process, a module, sources, and a team for manual steps', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Bad', kind: 'existing', why: 'x' });
  await agent('draft_scenario', { proposal, ...draft({ processes: [], modules: [], outcome: { then: 'Staff check the item.', proofs: proofs('A tick on the list', { by_people: true }) } }) });
  const text = (await stops(proposal)).join('\n');
  for (const part of [/No business process/, /No module/, /no business ops team/, /no reference to what it was taken from/]) assert.match(text, part);
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
  await assert.rejects(agent('draft_scenario', { proposal, ...draft() }), refused(/withdrawn/));
});

test('a change is held up by scenarios that refer to it, until each is cleared', async () => {
  const refund = await inEffect(world, agent, draft());
  const mail = await inEffect(world, agent, draft({ ...receipt, refers_to: [refund] }));
  const proposal = await startChange('Refund faster');
  const { to_assess } = await agent('draft_scenario', { proposal, scenario: refund, ...draft({ situation: 'Staff accepted a returned item today.' }) });
  await agent('submit_proposal', { proposal });
  // The mail refers to the refund. The store credit only shares the module.
  assert.deepEqual(to_assess.map((s: any) => s.because[0].split(' ')[0]).sort(), ['refers', 'shares']);
  assert.match((await stops(proposal)).join(), /has not been assessed/);

  await agent('assess_impact', { proposal, assessments: [{ scenario: mail, answer: 'cannot_tell', reason: 'There is no code yet.' }] });
  assert.match((await stops(proposal)).join(), /not clear whether it is affected/);
  assert.equal((await world.person(people.Olga)('/proposals')).found.find((p: any) => p.id === proposal).cannot_tell, 1);

  await agent('assess_impact', { proposal, assessments: [{ scenario: mail, answer: 'not_affected', reason: 'It lists amounts only.' }] });
  const line = (await read(proposal)).impact.find((i: any) => i.scenario.id === mail);
  assert.deepEqual(line.waiting_for.map((p: any) => p.name.split(' ')[0]).sort(), ['Dirk', 'Olga', 'Paul', 'Webb']);
  assert.equal(line.without_evidence, true);
  assert.equal(await approveAll(world, proposal), 'open');
  for (const p of line.waiting_for) await world.person(p.id)(`/proposals/${proposal}/not-affected`, { scenario: mail });
  assert.equal((await read(proposal)).state, 'agreed');

  // Agreed is not in effect yet: the earlier version still counts.
  assert.equal((await agent('read_scenario', { scenario: refund })).version, 1);
  await agent('record_switch', { proposal, on: true });
  const now = await agent('read_scenario', { scenario: refund });
  assert.equal(now.version, 2);
  assert.deepEqual(now.history.map((v: any) => [v.version, v.state]), [[1, 'superseded']]);
});

test('loosely linked scenarios are named together for each process, and listed once somebody answers for them', async () => {
  await agent('describe_process', { fictional: false, name: 'Bookkeeping', owners: ['Returns owners'], carried_out_by: ['Warehouse'], serves: ['Web shop'] });
  const books = await inEffect(world, agent, draft({ title: 'The month is closed', situation: 'It is the last day of the month.', processes: [{ process: 'Bookkeeping' }] }));
  const { found: [refund] } = await agent('find_scenarios', { words: 'refund customer price', process: 'Returns' });
  const proposal = await startChange('Refund in cash');
  const { to_assess, loosely_linked: count, not_searched } = await agent('draft_scenario', { proposal, scenario: refund.id, ...draft({ situation: 'Staff took an item back in the shop.' }) });
  assert.ok(to_assess.length > 0 && to_assess.every((s: any) => s.id !== books));
  assert.equal(count, 2);
  assert.match(not_searched, /search_impact/);
  const { impact, loosely_linked: groups } = await read(proposal);
  const group = groups.find((g: any) => g.process.name === 'Bookkeeping');
  assert.ok(impact.every((i: any) => i.scenario.id !== books));
  assert.deepEqual([group.process.name, group.share_modules.map((m: any) => m.name), group.scenarios.map((s: any) => s.id)], ['Bookkeeping', ['Shop / Payments'], [books]]);
  // The stock needs the payments, so its scenario is named as well, also in the same process.
  assert.deepEqual(groups.filter((g: any) => g !== group).map((g: any) => [g.process.name, g.use_modules_that_need_it.map((m: any) => m.name), g.scenarios.length]), [['Returns', ['Shop / Stock'], 1]]);

  await agent('assess_impact', { proposal, assessments: [{ scenario: books, answer: 'affected', reason: 'Cash is counted at the end of the month.' }] });
  const after = await read(proposal);
  assert.equal(after.impact.find((i: any) => i.scenario.id === books).answer, 'affected');
  assert.ok(after.loosely_linked.every((g: any) => g.process.name !== 'Bookkeeping'));
  assert.match((await stops(proposal)).join(), /Cash is counted/);
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
});

test('scenarios are named that use what a changed module offers, or come right after, in any process', async () => {
  await agent('describe_systems', { systems: [
    { name: 'Desk', version: '1', in_production: true, team: 'Stock team', modules: [{ name: 'Front', exposes: [{ name: 'Item accepted', kind: 'event', description: 'A parcel lies at the desk' }] }] },
    { name: 'Van', version: '1', in_production: true, team: 'Stock team', modules: [{ name: 'Route', uses: ['Item accepted'] }, { name: 'Radio' }] },
  ] });
  await agent('describe_process', { fictional: false, name: 'Driving', owners: ['Returns owners'], carried_out_by: ['Warehouse'], serves: ['Shop tills'] });
  const far = { processes: [{ process: 'Driving' }], seen_on: '1' };
  const pickup = await inEffect(world, agent, draft({ ...far, title: 'A van fetches parcels', situation: 'The driver starts the day.', modules: ['Route'] }));
  const call = await inEffect(world, agent, draft({ ...far, title: 'The driver is called', situation: 'The desk has news.', modules: ['Radio'] }));
  const unlinked = await inEffect(world, agent, draft({ ...far, title: 'Petrol is refilled', situation: 'The tank of the van is nearly empty.', modules: ['Radio'] }));
  const accept = await inEffect(world, agent, draft({ title: 'The desk accepts a parcel', situation: 'A person brings a parcel.', modules: ['Front'], seen_on: '1', outcome: { ...draft().outcome as object, leads_to: [call] } }));

  const proposal = await startChange('Accept parcels at night');
  await agent('draft_scenario', { proposal, scenario: accept, ...draft({ title: 'The desk accepts a parcel', situation: 'A person brings a parcel at night.', modules: ['Front'], seen_on: '1', outcome: { ...draft().outcome as object, leads_to: [call] } }) });
  const { impact, loosely_linked: [group, ...more], searched } = await read(proposal);
  assert.deepEqual([group.process.name, group.use_modules_that_need_it.map((m: any) => m.name), group.right_before_or_after.map((s: any) => s.id), group.scenarios.map((s: any) => s.id).sort(), more], ['Driving', ['Van / Route'], [accept], [pickup, call].sort(), []]);
  assert.ok(!impact.some((i: any) => [pickup, call, unlinked].includes(i.scenario.id)));
  assert.deepEqual(searched, []);

  // Nothing links the third one. Only a search finds it, and approvers see the search.
  const { found: [{ closest }] } = await agent('search_impact', { proposal, effects: ['The tank of the van is empty earlier'] });
  assert.equal(closest[0].id, unlinked);
  assert.ok(!closest.some((s: any) => s.id === accept));
  const [search] = (await read(proposal)).searched;
  assert.deepEqual([search.effect, search.closest[0].id, search.outdated], ['The tank of the van is empty earlier', unlinked, undefined]);
  await agent('revise_proposal', { proposal, why: 'Parcels come at night.' });
  assert.equal((await read(proposal)).searched[0].outdated, true);
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
  await assert.rejects(agent('search_impact', { proposal, effects: ['x'] }), refused(/withdrawn/));
});

test('an affected scenario has to join the proposal, also if nothing links it', async () => {
  const { found: [refund] } = await agent('find_scenarios', { words: 'refund customer price', process: 'Returns' });
  const { found: [shelf] } = await agent('find_scenarios', { words: 'shelf' });
  const proposal = await startChange('Refund on arrival');
  await agent('draft_scenario', { proposal, scenario: refund.id, ...draft({ situation: 'An item arrived.' }) });
  await agent('assess_impact', { proposal, assessments: [{ scenario: shelf.id, answer: 'affected', reason: 'Items arrive unchecked.' }] });
  assert.match((await stops(proposal)).join('\n'), /has to join the proposal: Items arrive unchecked/);
  // Everyone approves, and then an agent takes back what was in the way. That alone decides nothing.
  await agent('assess_impact', { proposal, assessments: (await read(proposal)).impact.filter((i: any) => i.answer !== 'affected').map((i: any) => ({ scenario: i.scenario.id, answer: 'not_affected', reason: 'It stays true.' })) });
  await agent('submit_proposal', { proposal });
  for (const i of (await read(proposal)).impact) for (const p of i.waiting_for ?? []) await world.person(p.id)(`/proposals/${proposal}/not-affected`, { scenario: i.scenario.id });
  assert.equal(await approveAll(world, proposal), 'open');
  await agent('assess_impact', { proposal, assessments: [{ scenario: shelf.id, answer: 'not_affected', reason: 'It stays true after all.' }] });
  assert.equal((await read(proposal)).state, 'open');
  assert.match((await read(proposal)).waits_only_for_a_person, /approve once more/);
  await agent('assess_impact', { proposal, assessments: [{ scenario: shelf.id, answer: 'affected', reason: 'Items arrive unchecked.' }] });
  assert.equal((await read(proposal)).waits_only_for_a_person, undefined);
  await agent('draft_scenario', { proposal, scenario: shelf.id, ...draft({ ...restock, situation: 'Something arrived.' }) });
  assert.doesNotMatch((await stops(proposal)).join('\n'), /has to join/);
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
});

test('a revision asks for approval again, but an objection stays', async () => {
  const { found: [shelf] } = await agent('find_scenarios', { words: 'shelf' });
  const proposal = await startChange('Restock later');
  const content = draft({ ...restock, situation: 'The warehouse checked it twice.' });
  await agent('draft_scenario', { proposal, scenario: shelf.id, ...content });
  await agent('submit_proposal', { proposal });
  const { revision } = await read(proposal);
  await world.person(people.Webb)(`/proposals/${proposal}/answer`, { revision, answer: 'approve' });
  await assert.rejects(world.person(people.Dirk)(`/proposals/${proposal}/answer`, { revision, answer: 'object' }), refused(/Say why/));
  await world.person(people.Dirk)(`/proposals/${proposal}/answer`, { revision, answer: 'object', reason: 'Too slow' });
  await agent('draft_scenario', { proposal, scenario: shelf.id, ...content, title: 'Goods return to the shelf' });
  await assert.rejects(world.person(people.Webb)(`/proposals/${proposal}/answer`, { revision, answer: 'approve' }), refused(/was revised/));
  const answers = Object.fromEntries((await read(proposal)).approvals.map((a: any) => [a.person.name.split(' ')[0], a.answer]));
  assert.deepEqual(answers, { Olga: 'missing', Webb: 'missing', Paul: 'missing', Dirk: 'objected' });
  assert.equal(await approveAll(world, proposal), 'open');
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
});

test('who approves depends on what changes', async () => {
  const { found: [shelf] } = await agent('find_scenarios', { words: 'shelf' });
  const move = await startChange('Move restocking');
  await assert.rejects(agent('draft_scenario', { proposal: move, scenario: shelf.id, ...draft({ ...restock, modules: ['Payments'] }) }), refused(/propose_moving/));
  await agent('propose_moving', { proposal: move, scenario: shelf.id, modules: ['Payments'], reason: 'One team less.' });
  const moved = await read(move);
  assert.deepEqual(names(moved.approvals), ['Dina', 'Dirk']);
  assert.deepEqual(names(moved.notified), ['Olga', 'Paul', 'Webb']);

  const tills = await startChange('Tills restock at once');
  const content = draft(restock);
  await agent('draft_scenario', {
    proposal: tills, scenario: shelf.id, ...content,
    variations: [...content.variations, { when: 'It was bought at a till', then: 'It is for sale at once.', ends_here: false, proofs: proofs('Try it'), only_for_products: ['Shop tills'] }],
  });
  assert.deepEqual(names((await read(tills)).approvals), ['Dirk', 'Olga', 'Paul']);
  assert.deepEqual((await read(tills)).other_proposals_for_the_same_scenarios.map((p: any) => p.id), [move]);

  // When one is agreed, the other has to be approved again and is told what it was drafted on.
  const later = await startChange('Restock at night');
  await agent('draft_scenario', { proposal: later, scenario: shelf.id, ...draft({ ...restock, situation: 'The warehouse checked it at night.' }) });
  await agent('submit_proposal', { proposal: tills });
  await agent('submit_proposal', { proposal: move });
  const before = (await read(move)).revision;
  assert.equal(await approveAll(world, tills), 'agreed');
  const after = await read(move);
  assert.equal(after.revision, before + 1);
  assert.match((await read(later)).problems.map((p: any) => p.text).join(), /drafted before version 2 was agreed/);
  await agent('delete_draft', { proposal: later });
  await assert.rejects(read(later), refused(/There is no proposal/));
  await agent('withdraw_proposal', { proposal: move, reason: 'Only a test' });
});

test('a possible overlap has to be decided by a person', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Describe refunds again', kind: 'existing', why: 'x' });
  const { check_that_these_describe_something_else: closest } = await agent('draft_scenario', { proposal, ...draft() });
  await agent('submit_proposal', { proposal });
  const problem = (await read(proposal)).problems.find((p: any) => p.can_be_dismissed);
  assert.match(problem.text, /may overlap/);
  assert.ok(closest.some((s: any) => s.id === problem.other));
  assert.equal(await approveAll(world, proposal), 'open');
  await world.person(people.Olga)(`/proposals/${proposal}/dismiss`, { finding: problem.finding, reason: 'Different desks' });
  assert.equal((await read(proposal)).state, 'agreed');
});

test('a scenario is proven only when every statement was seen to happen in every module', async () => {
  const { found: [credit] } = await agent('find_scenarios', { words: 'voucher' });
  const add = (statement: string, result: string) => agent('record_evidence', {
    scenario: credit.id, evidence: [{ statement, reference: 'credit_spec.rb', comes_from: 'production', result, observed: result === 'differs' ? 'Nothing was granted' : undefined, seen_on: '3.2.0', products: ['Web shop', 'Shop tills'] }],
  });
  const first = await add('outcome', 'matches');
  assert.deepEqual([first.evidence_level, first.seen], ['partly', '1 of 2']);
  assert.deepEqual(first.not_seen_yet, ['V1']);
  assert.equal((await add('V1', 'matches')).evidence_level, 'proven');
  assert.equal((await add('V1', 'differs')).evidence_level, 'differs');
  const { pointed_out, notifications } = await world.person(people.Dina)(`/attention/${people.Dina}`);
  assert.deepEqual(pointed_out.found.filter((p: any) => p.kind === 'drift').map((p: any) => p.about.id), [credit.id]);
  assert.match(notifications[0].text, /What was seen differs/);
  await assert.rejects(add('V9', 'matches'), refused(/It has: outcome, V1/));
  await assert.rejects(agent('record_evidence', { scenario: credit.id, evidence: [{ statement: 'V1', reference: 'x', comes_from: 'production', result: 'differs', seen_on: '3.2.0', products: ['Web shop'] }] }), refused(/what happened instead/));
});

test('every statement needs a proof before anyone can approve it, also for what the software does already', async () => {
  const { proposal } = await agent('start_proposal', { title: 'No proof', kind: 'existing', why: 'x' });
  const [v1] = draft().variations;
  const say = (proof?: object) => agent('draft_scenario', { proposal, ...draft({ title: 'A kite is lent out', situation: 'The wind blows.', variations: [{ ...v1, proofs: proof && [proof] }] }), ...(scenario && { scenario }) });
  let scenario: string | undefined;
  ({ scenario } = await say());
  assert.match((await stops(proposal)).join(), /A statement does not say how it will be proven/);
  const lacks = (p: any) => p.problems.find((x: any) => x.statements).statements;
  assert.deepEqual(lacks(await agent('read_proposal', { proposal })), ['V1'], 'agents get the short name');
  assert.deepEqual(lacks(await world.person('PE-1')(`/proposals/${proposal}`)), [{ key: 'V1', when: v1!.when, then: v1!.then }], 'and people the words');
  const proof = { what: 'The kite is on the list', how: 'The list of the day' };
  await assert.rejects(say(proof), refused(/comes_from/), 'nobody forgets to say it');
  await assert.rejects(say({ ...proof, comes_from: 'testing_environment' }), refused(/why_not_production/));
  await assert.rejects(say({ ...proof, comes_from: 'production', why_not_production: 'x' }), refused(/leave out/));
  await say({ ...proof, comes_from: 'testing_environment', why_not_production: 'It happens once in ten years' });
  assert.doesNotMatch((await stops(proposal)).join(), /how it will be proven/);
  const { not_proven_in_production: [shown, ...more] } = await read(proposal);
  assert.deepEqual([shown.statement, shown.why_not_production, more.length], ['V1', 'It happens once in ten years', 0], 'people who approve see it');
  await agent('delete_draft', { proposal });
});

test('what to look at first: never seen to happen, with quantities at the top', async () => {
  const other = await openWorld();
  try {
    const { agent } = await describeShop(other);
    const [v1] = draft().variations;
    const scenario = await inEffect(other, agent, draft({ variations: [v1, { ...v1, when: 'A part is sent back', then: 'The amount is lower.' }] }));
    const list = async (more = {}) => { const { total, kinds, found } = await agent('list_untried', more); return [total, kinds, found.map((f: any) => `${f.statement} ${f.why}`)]; };
    const see = (statement: string) => agent('record_evidence', { scenario, evidence: [{ statement, comes_from: 'production', reference: 'a check', result: 'matches', seen_on: '3.2.0', products: ['Web shop'] }] });

    assert.deepEqual(await list(), [3, { quantity: 2, looks_wrong: 0, other: 1 }, [`${scenario} outcome quantity`, `${scenario} V2 quantity`, `${scenario} V1 other`]]);
    await agent('mark_as_wrong', { scenario, statement: 'V1', why: 'Staff cannot tell what failed' });
    await see('outcome');
    assert.deepEqual(await list({ module: 'Payments' }), [2, { quantity: 1, looks_wrong: 1, other: 0 }, [`${scenario} V2 quantity`, `${scenario} V1 looks_wrong`]]);
    assert.equal((await list({ module: 'Stock' }))[0], 0);
  } finally {
    await other.close();
  }
});

test('evidence says where it came from, and production goes before a testing environment', async () => {
  const other = await openWorld();
  try {
    const { agent } = await describeShop(other);
    const scenario = await inEffect(other, agent, draft());
    const see = (statement: string, comes_from: string, result = 'matches', more = {}) => agent('record_evidence', { scenario, evidence: [{
      statement, reference: 'The log', comes_from, result, observed: result === 'differs' ? 'Nothing happened' : undefined, seen_on: '3.2.0', products: ['Web shop', 'Shop tills'], ...(comes_from !== 'production' && { why_not_production: 'The provider never refuses' }), ...more,
    }] });
    await assert.rejects(see('V1', 'testing_environment', 'matches', { why_not_production: undefined }), refused(/was to come from production. Say in "why_not_production"/));
    await assert.rejects(see('V1', 'production', 'matches', { seen_at: '2999-01-01T00:00:00Z' }), refused(/in the future/));
    await see('outcome', 'production');
    const both = await see('V1', 'testing_environment');
    assert.deepEqual([both.evidence_level, both.proven_in, both.not_seen_yet], ['proven', 'both', []]);
    const { statements } = await agent('read_scenario', { scenario, in_full: true });
    assert.deepEqual([statements[0].evidence[0].why_not_production, statements[1].evidence[0].why_not_production], [undefined, 'The provider never refuses']);
    assert.deepEqual((await other.person('PE-1')(`/summary?about=${scenario}`)).known, { production: 1, testing_environment: 1, read: 0, differs: 0, nothing: 0 });

    assert.equal((await see('V1', 'testing_environment', 'differs')).evidence_level, 'differs', 'without anything better, it counts');
    assert.equal((await see('V1', 'production')).proven_in, 'production');
    assert.equal((await see('V1', 'testing_environment', 'differs')).evidence_level, 'proven');
    await see('V1', 'production', 'differs');
    assert.equal((await see('V1', 'testing_environment')).evidence_level, 'differs', 'and it does not hide what is wrong');
    assert.equal((await see('V1', 'production', 'matches', { seen_at: '2020-01-01T00:00:00Z' })).evidence_level, 'differs', 'the latest counts by when it was seen');
  } finally {
    await other.close();
  }
});

test('an earlier Loom asks where evidence came from, drops what a stand-in showed, and takes missing proofs', async () => {
  const old = await openWorld();
  try {
    const { agent } = await describeShop(old);
    const scenario = await inEffect(old, agent, draft());
    await agent('record_evidence', { scenario, evidence: ['outcome', 'V1', 'V1'].map((statement) => ({ statement, reference: 'a check', comes_from: 'production', result: 'matches', observed: 'It rang.', seen_on: '3.2.0', products: ['Web shop'] })) });
    const [first, second, third] = (await old.pool.query('select id from evidence order by id')).rows.map((r) => Number(r.id)) as [number, number, number];
    const bare = (await old.pool.query("insert into outcome (expected_outcome, event_id) values ('It says nothing.', 1) returning id")).rows[0].id;
    const waiting = (await agent('start_proposal', { title: 'Gold', kind: 'change', why: 'Customers asked.' })).proposal;
    await agent('draft_scenario', { proposal: waiting, scenario: await inEffect(old, agent, draft(restock)), ...draft(restock), outcome: { ...draft(restock).outcome, then: 'It is gold.' } });
    await agent('submit_proposal', { proposal: waiting });
    await old.pool.query('delete from finding');
    // As the tables were before.
    await old.pool.query(`alter table evidence drop column source cascade, drop column why_not_production cascade, add column outdated_by_id bigint, add column with_stand_in boolean not null default false;
      alter table proof drop column source cascade, drop column why_not_production cascade, drop column by_people cascade, add column recheck_every interval, add column due_after_start interval; drop type evidence_source;
      alter table evidence disable trigger history; update evidence set with_stand_in = true where id = ${third}; alter table evidence enable trigger history;
      alter table proof disable trigger history; update proof set recheck_every = '30 days' where id = (select proof_id from evidence where id = ${first}); alter table proof enable trigger history`);
    await assert.rejects(upgrade(old.pool), /Nothing was changed.*did not come from production/);
    await assert.rejects(upgrade(old.pool, { testing_environment: { 999: 'x' } }), /Nothing was changed.*: 999/);
    const proofs = { [bare]: [{ what: 'A letter', how: 'The post' }] };
    await assert.rejects(upgrade(old.pool, { testing_environment: {}, proofs: { 999999: proofs[bare]! } }), /Nothing was changed.*: 999999/);
    const { sources } = await upgrade(old.pool, { testing_environment: { [second]: 'It never refuses' }, proofs });
    assert.deepEqual(sources, { dropped: 1, from_testing: 1, proofs_added: 1 });
    assert.equal((await upgrade(old.pool)).sources, undefined, 'and only once');
    assert.deepEqual((await old.pool.query('select id::int, source from evidence order by id')).rows, [{ id: first, source: 'production' }, { id: second, source: 'testing_environment' }]);
    const now = (await agent('read_scenario', { scenario, in_full: true })).statements.map((s: any) => s.proofs[0]);
    assert.deepEqual([now[0].by_people, now[0].comes_from, now[1].why_not_production], [true, 'production', 'It never refuses']);
    assert.match(JSON.stringify((await agent('read_proposal', { proposal: waiting })).problems), /running software first/, 'an open proposal has to build on what was seen, too');
    await assert.rejects(old.pool.query("update evidence set source = 'production', why_not_production = null"), 'and what was seen can still not be changed');
  } finally {
    await old.close();
  }
});

test('a retired scenario stays in effect until it is switched off, and is kept', async () => {
  const { found: [credit] } = await agent('find_scenarios', { words: 'voucher' });
  const proposal = await startChange('No more store credit');
  await agent('propose_retiring', { proposal, scenario: credit.id, reason: 'Nobody uses it' });
  await agent('submit_proposal', { proposal });
  assert.equal(await approveAll(world, proposal), 'agreed');
  assert.equal((await agent('read_scenario', { scenario: credit.id })).state, 'in_effect');
  await agent('record_switch', { proposal, on: true });
  assert.equal((await agent('read_scenario', { scenario: credit.id })).state, 'retired');
  await assert.rejects(agent('record_switch', { proposal, on: true }), refused(/Nothing in/));
});

test('people never read a short name, also not where an agent wrote it', async () => {
  const { found: [shelf] } = await agent('find_scenarios', { words: 'shelf' });
  const { statements } = await agent('read_scenario', { scenario: shelf.id });
  const when = statements.find((s: any) => s.key === 'V1').when;
  const proposal = await startChange('Words');
  await agent('draft_scenario', { proposal, scenario: shelf.id, ...draft(restock), questions: ['V1: is that so? See V99, "outcome", and https://example.org/V1.'] });
  const asked = async (from: any) => from.messages.find((m: any) => m.kind === 'question').text;
  assert.match(await asked(await agent('read_proposal', { proposal })), /^V1: is/);
  await agent('submit_proposal', { proposal });
  assert.equal(await asked(await world.person('PE-1')(`/proposals/${proposal}`)), `“${when}”: is that so? See V99, what happens normally, and https://example.org/V1.`);
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
});

test('an agent reads a proposal in parts, and edits do not repeat its questions', async () => {
  const { found: [shelf] } = await agent('find_scenarios', { words: 'shelf' });
  const proposal = await startChange('Parts');
  const first = await agent('draft_scenario', { proposal, scenario: shelf.id, ...draft(restock), questions: ['Why?'] });
  assert.equal(first.open_questions, 1);
  assert.doesNotMatch(JSON.stringify(first.problems), /Why/);
  assert.deepEqual((await read(proposal)).scenarios.map((s: any) => [s.id, s.statements, s.proposed]), [[shelf.id, 2, undefined]]);
  const full = await agent('read_proposal', { proposal, scenario: shelf.id });
  assert.equal(full.scenarios[0].proposed.statements.length, 2);
  assert.match(JSON.stringify(full.problems), /Why/);
  const asked = async () => (await world.person('PE-1')('/attention/PE-1')).questions.find((q: any) => q.proposal?.id === proposal);
  const { id } = await asked();
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
  assert.equal(await asked(), undefined, 'conversations end with their proposal');
  await assert.rejects(world.person(people.Olga)(`/questions/${id}/close`, { how: 'dismissed', note: 'x' }), refused(/no open question/));
  await assert.rejects(agent('ask_question', { about: proposal, question: 'Why not?' }), refused(/is withdrawn, so its conversations are closed/));
  await assert.rejects(agent('give_opinion', { proposal, opinion: 'A pity.' }), refused(/conversations are closed/));
  assert.equal((await world.person('PE-1')(`/proposals/${proposal}`)).messages[0].state, 'left_open', 'but they can still be read');
});

test('only the author changes a proposal', async () => {
  const proposal = await startChange('Mine');
  const other = await world.agent(people.Olga);
  await assert.rejects(other('read_proposal', { proposal }), refused(/There is no proposal/), 'and nobody else sees a draft');
  await assert.rejects(world.person(people.Olga)(`/proposals/${proposal}`), refused(/There is no/));
  assert.ok(!(await world.person(people.Olga)('/proposals')).found.some((p: any) => p.id === proposal));
  const { found: [shelf] } = await agent('find_scenarios', { words: 'shelf' });
  await agent('propose_retiring', { proposal, scenario: shelf.id, reason: 'x' });
  await agent('submit_proposal', { proposal });
  await assert.rejects(other('withdraw_proposal', { proposal, reason: 'x' }), refused(/was made for Sam Starter/));
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
});

test('a user need stays open until a proposal answers it', async () => {
  const { need } = await agent('record_user_need', { title: 'Faster refunds', team: 'Warehouse', words: 'It takes ages', why: 'People call us', processes: ['Returns'] });
  const open = async () => (await agent('get_overview')).unanswered_needs.map((n: any) => n.id);
  assert.deepEqual(await open(), [need]);
  const { found: [shelf] } = await agent('find_scenarios', { words: 'shelf' });
  const { proposal } = await agent('start_proposal', { title: 'Answer it', kind: 'change', why: 'x' });
  await agent('draft_scenario', { proposal, scenario: shelf.id, ...draft({ ...restock, situation: 'Somebody checked what arrived.' }), answers_needs: [need] });
  await agent('submit_proposal', { proposal });
  assert.deepEqual(await open(), []);
  await agent('withdraw_proposal', { proposal, reason: 'x' });
  assert.deepEqual(await open(), [need]);
});

test('production data is refused', async () => {
  const proposal = await startChange('Ask');
  const ask = (question: string) => agent('ask_question', { about: proposal, question });
  await assert.rejects(ask('Why did jane.doe@gmail.com wait?'), refused(/email address/));
  await assert.rejects(ask('Card 4111 1111 1111 1111 failed'), refused(/card number/));
  await ask('Is user@example.com in the tests, at commit 6c76fc5b7f and order 1234567890123?');
});

test('a refused action leaves nothing behind', async () => {
  const count = async () => (await world.pool.query('select (select count(*) from event) as e, (select count(*) from team) as i')).rows[0];
  const before = await count();
  await assert.rejects(agent('describe_organization', { fictional: true, teams: [{ name: 'Ghosts', type: 'dev', lead: 'Nobody Known' }] }), refused(/no person/));
  assert.deepEqual(await count(), before);
});

test('history cannot be changed, and says who acted for whom', async () => {
  for (const table of ['event', 'scenario_version', 'version_outcome', 'outcome', 'proof', 'evidence', 'approval', 'impact', 'message']) {
    await assert.rejects(world.pool.query(`delete from ${table}`), /never changed or deleted/);
  }
  const { found: [proposal] } = await world.person('PE-1')('/proposals');
  const history = await world.person('PE-1')(`/history?about=${proposal.id}`);
  assert.equal(history.found.at(-1).by, 'Test agent (agent) for Sam Starter');
  const first = history.found.at(-1);
  assert.deepEqual([first.action, 'detail' in first], ['start_proposal', false]);
  const { proposal: draft } = await agent('start_proposal', { title: 'A secret', kind: 'change', why: 'x' });
  const { found: [scenario] } = await world.person('PE-1')('/scenarios?state=in_effect');
  await agent('revise_statements', { proposal: draft, scenario: scenario.id, title: 'A secret name' });
  const seen = async (id: string) => (await world.person(id)(`/history?about=${scenario.id}`)).found.some((e: any) => e.in?.id === draft);
  assert.deepEqual([await seen('PE-1'), await seen(people.Dina)], [true, false], 'nobody else sees that somebody drafts something');
  await agent('delete_draft', { proposal: draft });
  const { found: described } = await world.person('PE-1')('/items?kind=process');
  assert.ok((await world.person('PE-1')(`/history?about=${described[0].id}`)).found.some((e: any) => e.action === 'describe_process'), 'also what named it without its ID');
});

test('agents are listed with whom they act for', async () => {
  const { found } = await world.person('PE-1')('/agents');
  assert.deepEqual([found[0].name, found[0].acts_for.id, found[0].actions > 10, found[0].did.length], ['Test agent', 'PE-1', true, 5]);
  assert.equal((await world.person('PE-1')('/summary')).agents, found.length);
});

test('the API refuses unknown people and other web pages', async () => {
  const { found: [proposal] } = await world.person('PE-1')('/proposals');
  await assert.rejects(world.person('PE-999')(`/proposals/${proposal.id}/withdraw`, { reason: 'x' }), refused(/not a person/));
  await assert.rejects(world.person('PE-1')('/nothing'), refused(/nothing at this address/));
});

test('the company can be opened as a tree', async () => {
  const tree = async (query: string) => (await world.person('PE-1')(`/tree?${query}`)).found;
  const [shop] = await tree('view=systems');
  assert.deepEqual([shop.name, shop.can_open], ['Shop', true]);
  const modules = await tree(`under=${shop.id}`);
  assert.deepEqual(modules.map((m: any) => m.name), ['Payments', 'Stock']);
  assert.ok((await tree(`under=${modules[0].id}`)).every((s: any) => s.kind === 'scenario' && !s.can_open));
  await agent('describe_systems', { systems: [{ name: 'Shop', modules: [{ name: 'Payments', exposes: [{ name: 'Tree API', kind: 'api', description: 'Shows trees.' }] }] }] });
  const before = await world.person('PE-1')(`/tree?under=${modules[0].id}`);
  assert.deepEqual([before.found[0].kind, before.found[0].name, before.found[0].can_open], ['contract', 'Tree API', false], 'the contracts of a module come before its scenarios');
  assert.equal(before.found.length, before.total);
  assert.ok(before.found.slice(1).every((s: any) => s.kind === 'scenario'));
  const way = async (path: string) => (await world.person('PE-1')(path)).above.map((i: any) => i.name);
  assert.deepEqual(await way(`/items/${before.found[0].id}`), ['Shop', 'Payments'], 'a contract is in its module, and that in its system');
  assert.deepEqual(await way(`/items/${shop.id}`), [], 'nothing is above a system');
  const product = (await tree(`under=${(await tree('view=business')).find((i: any) => i.name === 'Retail').id}`)).find((i: any) => i.kind === 'product');
  const [returns] = await tree(`under=${product.id}`);
  const [scenario] = await tree(`under=${returns.id}`);
  assert.deepEqual(await way(`/scenarios/${scenario.id}`), ['Retail', product.name, returns.name], 'a scenario is in a process, a product, and a domain');
  await agent('describe_process', { fictional: true, name: 'Count the cash' });
  assert.ok((await tree('view=business')).some((i: any) => i.name === 'Count the cash'), 'and so is a process for no product, so that it is not lost');
  await agent('describe_organization', { fictional: true, domains: [{ name: 'After the sale' }] });
  await agent('describe_products', { fictional: true, products: [{ name: 'Repair at home', domain: 'After the sale' }, { name: 'Repair in the shop', domain: 'After the sale' }] });
  await agent('describe_process', { fictional: true, name: 'Repairs', serves: ['Repair at home', 'Repair in the shop'] });
  const [domain] = (await tree('view=business')).filter((i: any) => i.name === 'After the sale');
  const inside = await tree(`under=${domain.id}`);
  assert.deepEqual(inside.map((i: any) => i.name), ['Repair at home', 'Repair in the shop'], 'a domain shows only its products');
  const [repairs] = await tree(`under=${inside[0].id}`);
  assert.deepEqual([inside[0].can_open, repairs.name, repairs.serves.map((p: any) => p.name)], [true, 'Repairs', ['Repair in the shop']], 'a product shows the processes that serve it, and for whom else they are');
  assert.deepEqual(await way(`/items/${repairs.id}`), ['After the sale', 'Repair at home'], 'the first product is the way to a process');
  await agent('describe_organization', { fictional: true, domains: [{ name: 'Rental' }] });
  await agent('describe_products', { fictional: true, products: [{ name: 'A bike for a day', domain: 'Rental' }] });
  await agent('describe_process', { fictional: true, name: 'Repairs', serves: ['A bike for a day'] });
  const top = await tree('view=business');
  const [bike] = await tree(`under=${top.find((i: any) => i.name === 'Rental').id}`);
  assert.deepEqual((await tree(`under=${bike.id}`)).map((i: any) => i.id), [repairs.id], 'through its products, a process can be in several domains');
  assert.ok(top.every((i: any) => i.id !== repairs.id), 'and is then not at the top');
  const people = await tree('view=people');
  assert.ok(people.some((i: any) => i.name === 'Sam Starter'), 'people without a team are at the top');
  assert.deepEqual((await tree(`under=${people.find((i: any) => i.name === 'Warehouse').id}`)).map((p: any) => [p.name, p.note]), [['Wanda Warehouse', 'lead']]);
  const [wanda] = await tree(`under=${people.find((i: any) => i.name === 'Warehouse').id}`);
  assert.deepEqual(await way(`/items/${wanda.id}`), ['Warehouse'], 'a person is in their team');
  await assert.rejects(tree('view=nothing'), refused(/"view" is one of/));
});

test('long lists come in pages, with the total', async () => {
  await agent('describe_organization', { fictional: true, people: Array.from({ length: 60 }, (_, n) => ({ name: `Extra ${n}` })) });
  const first = await agent('find_items', { words: 'extra' });
  const rest = await agent('find_items', { words: 'extra', skip: 50 });
  assert.deepEqual([first.total, first.found.length, rest.total, rest.found.length], [60, 50, 60, 10]);
  assert.equal(new Set([...first.found, ...rest.found].map((p: any) => p.id)).size, 60);
  await assert.rejects(world.person('PE-1')('/items?skip=-1'), refused(/"skip"/));
});

test('lists can be limited to what concerns a person or team', async () => {
  const ids = async (path: string) => (await world.person('PE-1')(path)).found.map((x: any) => x.id).sort();
  const { found: payments } = await agent('find_scenarios', { module: 'Payments' });
  assert.deepEqual(await ids(`/scenarios?concerns=${people.Dina}`), payments.map((s: any) => s.id).sort());
  assert.deepEqual(await ids(`/scenarios?concerns=${people.Olga}`), await ids('/scenarios'));
  const { found: [nobody] } = await agent('find_items', { words: 'extra 7' });
  assert.deepEqual([await ids(`/scenarios?concerns=${nobody.id}`), await ids(`/proposals?concerns=${nobody.id}`)], [[], []]);
});

test('existing behavior is not submitted before every kind of case was looked for', async () => {
  const started = await agent('start_proposal', { title: 'Describe lamps', kind: 'existing', why: 'x', source_base: 'https://example.org/v1/' });
  assert.deepEqual(Object.keys(started.look_for_in_every_scenario), Object.keys(checked));
  const { proposal } = started;
  const lamp = draft({
    title: 'A lamp turns red', situation: 'Night has fallen in the harbour.', checked: undefined, variations: [],
    outcome: { then: 'Ships stop.', proofs: proofs('Look'), sources: [{ reference: 'app/lamp.rb#L5' }, { reference: 'https://example.org/other.rb' }] },
  });
  const { scenario } = await agent('draft_scenario', { proposal, ...lamp });
  await assert.rejects(agent('submit_proposal', { proposal }), refused(new RegExp(`checked.*${scenario}`)));
  const { repeated: _, ...incomplete } = checked;
  await assert.rejects(agent('draft_scenario', { proposal, scenario, ...lamp, checked: incomplete }), refused(/repeated/));
  await agent('draft_scenario', { proposal, scenario, ...lamp, checked });
  await agent('draft_scenario', { proposal, scenario, ...lamp, title: 'A lamp turns bright red' }); // It does not have to be repeated.
  const shown = await agent('read_scenario', { scenario, in_full: true });
  assert.deepEqual(shown.checked, checked);
  assert.deepEqual(shown.statements[0].sources.map((e: any) => e.reference), ['https://example.org/v1/app/lamp.rb#L5', 'https://example.org/other.rb']);
  const { proposal: bare } = await agent('start_proposal', { title: 'Describe buoys', kind: 'existing', why: 'x' });
  await assert.rejects(agent('draft_scenario', { proposal: bare, ...lamp }), refused(/whole link/));
  await agent('submit_proposal', { proposal });
  await assert.rejects(agent('draft_scenario', { proposal, ...lamp, title: 'Another lamp' }), refused(/checked/));

  const { found } = await agent('list_sources', { words: 'lamp' });
  assert.deepEqual(found, [{ file: 'https://example.org/v1/app/lamp.rb', scenarios: [scenario], statements: 1 }]);
  const { no_scenario_cites } = await agent('list_sources', { which_are_missing: ['app/lamp.rb', './app/lamp.rb', 'app/buoy.rb', 'amp.rb'] });
  assert.deepEqual(no_scenario_cites, ['app/buoy.rb', 'amp.rb']);
});

test('a proposal names the drawbacks that people accept, and the decision keeps them', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Close the harbour at night', kind: 'change', why: 'Ships collide in the dark.', accepted_drawbacks: 'Ships wait until the morning.' });
  const scenarios = [];
  for (const title of ['A ship arrives at night', 'A pilot is called at night']) {
    scenarios.push((await agent('draft_scenario', { proposal, ...draft({ title, situation: `${title}, long after sunset.`, checked: undefined, variations: [], outcome: { then: `${title} and has to wait.`, proofs: proofs('Look') } }) })).scenario);
  }
  await agent('submit_proposal', { proposal });
  const { revision, accepted_drawbacks } = await agent('read_proposal', { proposal });
  assert.equal(accepted_drawbacks, 'Ships wait until the morning.');
  await agent('revise_proposal', { proposal, accepted_drawbacks: 'Ships wait until the morning, and pay for the night.' });
  const revised = await agent('read_proposal', { proposal });
  assert.deepEqual([revised.revision, revised.accepted_drawbacks], [revision + 1, 'Ships wait until the morning, and pay for the night.'], 'which has to be approved again');
  await agent('revise_proposal', { proposal, title: 'Close the harbour after sunset' });
  const { split_off } = await agent('split_proposal', { proposal, scenarios: [scenarios[0]], title: 'Only the ships' });
  assert.equal((await agent('read_proposal', { proposal: split_off.proposal })).accepted_drawbacks, revised.accepted_drawbacks, 'other edits and a split keep them');
  for (const p of [proposal, split_off.proposal]) await agent('withdraw_proposal', { proposal: p, reason: 'Only a test.' });
});

test('an earlier Loom gets the new field and kinds of cases, and keeps what it has', async () => {
  const old = await openWorld();
  try {
    const { agent } = await describeShop(old);
    const { proposal } = await agent('start_proposal', { title: 'Lamps', kind: 'existing', why: 'x' });
    const { scenario } = await agent('draft_scenario', { proposal, ...draft() });
    await old.pool.query(`alter table proposal drop column accepted_drawbacks; drop table impact_search; delete from version_check where looked_for in ('early', 'order', 'amount', 'replaced');
      alter table version_check drop constraint version_check_looked_for_check, add constraint version_check_looked_for_check check (looked_for in ('refused', 'failed', 'repeated', 'late', 'partly', 'who', 'settings', 'afterwards'))`);
    for (let i = 0; i < 2; i += 1) await upgrade(old.pool);
    assert.equal(Object.keys((await agent('read_scenario', { scenario, in_full: true })).checked).length, 8);
    await agent('submit_proposal', { proposal });
    await agent('draft_scenario', { proposal, scenario, ...draft() });
    assert.deepEqual((await agent('read_scenario', { scenario, in_full: true })).checked, checked);
    await agent('revise_proposal', { proposal, accepted_drawbacks: 'None that we know.' });
    assert.equal((await old.pool.query('select from impact_search')).rowCount, 0);
  } finally {
    await old.close();
  }
});

test('a gap noted on a module counts for its system', async () => {
  const gap = (not_covered: string[]) => agent('describe_systems', { systems: [{ name: 'Loan desk', modules: [{ name: 'Lending', not_covered }] }] });
  await gap(['Reminders']);
  await gap(['Fines']); // A second note is added to the first.
  for (const [kind, words] of [['system', 'Loan desk'], ['module', 'Lending']]) {
    const { found } = await agent('find_items', { kind, words });
    assert.equal(found[0].coverage.not_covered, 2);
  }
});

test('what looks wrong stays marked until it changes or a person closes it', async () => {
  const odd = { when: 'It is asked for twice', then: 'It is granted twice.', ends_here: false, looks_wrong: 'The shop loses money', proofs: proofs('Ask twice'), sources: [{ reference: 'gift.rb:9' }] };
  const content = draft({ title: 'A birthday present is granted', situation: 'Somebody has a birthday today.', outcome: { then: 'A present arrives by post.', proofs: proofs('Wait'), sources: [{ reference: 'gift.rb:1' }] }, variations: [odd] });
  const scenario = await inEffect(world, agent, content); // The mark did not hold it up.
  const wrong = async () => (await agent('find_scenarios', { looks_wrong: true, in_full: true })).found.map((s: any) => [s.id, s.looks_wrong.map((w: any) => w.statement)]);
  assert.deepEqual(await wrong(), [[scenario, ['V1']]]);
  const returns = (await agent('find_items', { kind: 'process' })).found[0];
  assert.equal(returns.coverage.looks_wrong, 1);

  // A change elsewhere in the scenario keeps the mark. A change of the statement ends it.
  const change = async (more: Record<string, unknown>) => {
    const proposal = await startChange('Presents');
    await agent('draft_scenario', { proposal, scenario, ...content, ...more });
    await agent('submit_proposal', { proposal });
    assert.equal(await approveAll(world, proposal), 'agreed');
    await agent('record_switch', { proposal, on: true });
  };
  const { looks_wrong: _, ...same } = odd;
  await change({ situation: 'Somebody had a birthday yesterday.', variations: [same] });
  assert.deepEqual(await wrong(), [[scenario, ['V1']]]);
  const { proposal: later } = await agent('start_proposal', { title: 'Presents again', kind: 'existing', why: 'x' });
  await assert.rejects(agent('revise_statements', { proposal: later, scenario, change: [{ statement: 'V1', looks_wrong: '' }] }), /agreed with it/, 'an agent cannot take back what people agreed to');
  await agent('withdraw_proposal', { proposal: later, reason: 'Only a test' });
  await change({ variations: [{ ...same, then: 'The second time is refused.' }] });
  assert.deepEqual(await wrong(), []);

  await agent('mark_as_wrong', { scenario, statement: 'outcome', why: 'Post is slow' });
  const [{ looks_wrong: [{ mark }] }] = (await agent('read_scenario', { scenario })).statements;
  const actor: Actor = { agent: 'Test agent', actsFor: people.Olga };
  await assert.rejects(act(world.pool, actor, 'close', { mark }, (tx, e) => closeMark(tx, e, actor, { mark, note: 'x' })), /Only a person can/);
  await world.person(people.Olga)(`/marks/${mark}/close`, { note: 'We like post' });
  assert.deepEqual(await wrong(), []);
  await agent('mark_as_wrong', { scenario, statement: 'outcome', why: 'Post is slow' });
  assert.deepEqual(await wrong(), [], 'the same words do not bring it back');
});

test('views and the search index are brought up to date on every start', async () => {
  const find = async () => (await agent('find_scenarios', { words: 'shelf' })).found;
  const before = await find();
  assert.ok(before.length);
  await world.pool.query('drop view version_text; delete from version_search');
  await upgrade(world.pool);
  await upgrade(world.pool);
  assert.deepEqual(await find(), before);
});

test('the database diagrams are up to date', async () => {
  assert.equal(await describeDatabase(world.pool), await readFile(file, 'utf8'), 'Run: npm run db:diagram');
});

test('the skills name only tools that exist', async () => {
  const client = await world.connect('PE-1');
  const tools = (await client.listTools()).tools.map((t) => t.name);
  const folder = new URL('../plugin/skills/', import.meta.url);
  for (const skill of await readdir(folder)) {
    const words = (await readFile(new URL(`${skill}/SKILL.md`, folder), 'utf8')).matchAll(/`([a-z]+_[a-z_]+)`/g);
    for (const [, word] of words) assert.ok([...tools, ...notTools].includes(word!), `${skill} names ${word}`);
  }
});

test('the numbers for the charts count what is described, how it is known, and what looks wrong', async () => {
  const get = world.person('PE-1');
  const all = await get('/summary');
  const { production, testing_environment, read, differs, nothing } = all.known;
  assert.equal(production + testing_environment + read + differs + nothing, all.statements);
  const { found: [one] } = await agent('find_scenarios', { state: 'in_effect' });
  const process = one.processes.split(', ')[0];
  const before = await get(`/summary?about=${process}`);
  await agent('mark_as_wrong', { scenario: one.id, statement: 'outcome', why: 'Only for this count.' });
  assert.equal((await get(`/summary?about=${process}`)).looks_wrong, before.looks_wrong + 1);
  assert.equal((await get('/summary')).processes.found.find((p: any) => p.id === process).looks_wrong, before.looks_wrong + 1);
});

test('the numbers for a part count only its scenarios, and the lists behind the numbers are complete', async () => {
  const get = world.person('PE-1');
  const all = await get('/summary');
  const { found: [one] } = await agent('find_scenarios', { state: 'in_effect' });
  const alone = await get(`/summary?about=${one.id}`);
  assert.equal(alone.scenarios, 1);
  assert.equal(alone.statements, (await get(`/scenarios/${one.id}`)).statements.length);
  const { found: domains } = await get('/items?kind=domain');
  for (const d of domains) assert.ok((await get(`/summary?about=${d.id}`)).statements <= all.statements);
  assert.ok((await get(`/summary?about=${people.Dina}`)).processes.found.length > 0);

  const { proposal } = await agent('start_proposal', { title: 'Describe labels', kind: 'existing', why: 'It works like this today.' });
  const { scenario } = await agent('draft_scenario', { proposal, ...draft({ title: 'A label is printed twice', situation: 'The clerk prints it again.' }) });
  assert.equal((await get(`/summary?about=${proposal}`)).scenarios, 1);
  await agent('ask_question', { about: scenario, question: 'Is the second label paid?' });
  const questions = await get('/questions');
  assert.equal(questions.total, (await get('/summary')).open_questions);
  assert.ok(questions.found.some((q: any) => q.about.id === scenario));
  assert.equal((await get('/not-covered')).total, all.not_covered);

  const now = await get('/summary');
  const decisions = await get('/decisions');
  assert.equal(decisions.total, now.decisions);
  assert.ok(decisions.found.every((d: any) => d.id.startsWith('PP-') && d.why && d.decided_at));
  assert.equal(now.proposals.open ?? 0, (await get('/proposals?state=live')).total - (now.proposals.draft ?? 0));
  assert.equal(now.company.person, (await get('/items?kind=person')).total);
  assert.equal(now.conversations.open, now.open_questions);
});

test('the proposed scenarios include new versions of those in effect, one for each open proposal', async () => {
  const get = world.person('PE-1');
  const { found: [one] } = await agent('find_scenarios', { state: 'in_effect' });
  const { title, situation } = await get(`/scenarios/${one.id}`);
  const made: string[] = [];
  for (const n of [1, 2]) {
    const { proposal } = await agent('start_proposal', { title: `Another way ${n}`, kind: 'change', why: 'To compare.' });
    await agent('draft_scenario', { proposal, scenario: one.id, ...draft({ title, situation, outcome: { then: `It goes the other way, number ${n}.` } }) });
    made.push(proposal);
  }
  const { found } = await get('/scenarios?state=proposed');
  assert.deepEqual(found.filter((s: any) => made.includes(s.proposal.id)).map((s: any) => [s.id, s.state, s.proposal.id]), made.map((p) => [one.id, 'proposed', p]));
  assert.ok((await get('/scenarios')).found.filter((s: any) => s.id === one.id).every((s: any) => s.state === 'in_effect' && !s.proposal));
  const talked = async () => (await get('/scenarios?state=in_effect')).found.find((s: any) => s.id === one.id).conversations ?? { all: 0, open: 0 };
  const before = await talked();
  await agent('ask_question', { about: one.id, proposal: made[0], question: 'Which way?' });
  await agent('ask_question', { about: made[1], question: 'Why at all?' });
  assert.deepEqual(await talked(), { all: before.all + 2, open: before.open + 2 }, 'a scenario counts what is asked about open changes to it');
  for (const proposal of made) await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
  assert.deepEqual(await talked(), before, 'and no longer once they are closed');
});

test('each proposed version of a scenario is discussed on its own, and holds up only its proposal', async () => {
  const get = world.person('PE-1');
  const { found: [one] } = await agent('find_scenarios', { state: 'in_effect' });
  const { title, situation } = await get(`/scenarios/${one.id}`);
  const [a, b] = await Promise.all(['left', 'right'].map(async (way) => {
    const { proposal } = await agent('start_proposal', { title: `Go ${way}`, kind: 'change', why: 'To compare.' });
    await agent('draft_scenario', { proposal, scenario: one.id, ...draft({ title, situation, outcome: { then: `It goes to the ${way}.` } }) });
    return proposal as string;
  })) as [string, string];
  const held = async (proposal: string) => (await get(`/proposals/${proposal}`)).problems.map((p: any) => p.question).filter(Boolean);
  const [heldA, heldB] = [await held(a), await held(b)];
  const row = async (proposal: string) => (await get('/scenarios?state=proposed')).found.find((s: any) => s.id === one.id && s.proposal.id === proposal).conversations;

  const { question } = await get(`/items/${one.id}/questions`, { question: 'How far to the left?', proposal: a });
  await agent('answer_question', { question, answer: 'One step.' });
  await get(`/proposals/${a}/opinions`, { opinion: 'Better than right.', scenario: one.id });
  assert.deepEqual(await held(a), [...heldA, question]);
  assert.deepEqual(await held(b), heldB, 'another proposal goes on');
  assert.deepEqual([await row(a), await row(b)], [{ all: 2, open: 1 }, undefined]);
  const said = (list: any[]) => list.filter((m) => m.proposal?.id === a).map((m) => [m.kind, m.scenario.id]);
  assert.deepEqual(said((await get(`/proposals/${a}`)).messages), [['question', one.id], ['answer', one.id], ['opinion', one.id]]);
  assert.deepEqual(said((await get(`/scenarios/${one.id}`)).messages), [], 'what counts now is another version');
  assert.deepEqual((await get('/proposals?words=Go%20left')).found[0].conversations, { all: 2, open: 1 });
  assert.equal((await get('/questions')).found.find((q: any) => q.id === question).proposal.id, a);

  await assert.rejects(agent('ask_question', { about: one.id, question: 'Why move at all?' }), refused(new RegExp(`What counts now of ${one.id} is decided. Name the proposal that you mean: .*${a}, ${b}`)));
  const { question: general } = await agent('ask_question', { about: b, question: 'Why move at all?' });
  assert.deepEqual([(await held(a)).includes(general), (await held(b)).includes(general)], [false, true], 'one about a proposal holds up only that');
  await assert.rejects(agent('ask_question', { about: one.id, question: 'Which?', proposal: (await agent('start_proposal', { title: 'Empty', kind: 'change', why: 'Nothing yet.' })).proposal }), refused(/is not in/));
  const process = one.processes.split(', ')[0];
  await assert.rejects(agent('ask_question', { about: process, question: 'Who does it?' }), refused(/not about a process/));
  const { links } = await get(`/items/${process}`);
  const above = links.find((l: any) => l.kind === 'serves' && l.from.id === process);
  const whole = above.to.id;
  const leaf = (await get(`/tree?under=${process}`)).found.find((s: any) => s.id === one.id).conversations;
  const inside = async (id: string) => (await get(`/items?words=${id}`)).found.find((i: any) => i.id === id).conversations;
  const [branch, top] = [await inside(process), await inside(whole)];
  assert.ok(leaf.open >= 2 && leaf.all >= 3, 'a scenario in the tree counts all open changes to it');
  assert.ok(branch.all >= leaf.all && top.all >= branch.all && top.open >= branch.open, 'and a branch what is inside');
  const module = (await get(`/scenarios/${one.id}`)).modules[0].id;
  const system = (await get(`/items/${module}`)).above[0].id;
  const [part, outer] = [await inside(module), await inside(system)];
  assert.ok(part.open >= leaf.open && outer.open >= part.open, 'also through its module and system');
  for (const q of [question, general]) await get(`/questions/${q}/close`, { how: 'resolved' });
});

test('a list of proposals counts the conversations of each, and which are open', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Talk about labels', kind: 'existing', why: 'It works like this today.' });
  await agent('draft_scenario', { proposal, ...draft({ title: 'A label is folded', situation: 'The clerk folds a label.' }) });
  const count = async () => (await world.person('PE-1')('/proposals?words=Talk%20about%20labels')).found[0].conversations;
  assert.equal(await count(), undefined);
  const { question } = await agent('ask_question', { about: proposal, question: 'Folded or cut?' });
  await agent('ask_question', { about: proposal, question: 'By whom?' });
  await agent('answer_question', { question, answer: 'Folded.' });
  assert.deepEqual(await count(), { all: 2, open: 2 });
  await assert.rejects(world.person(people.Dina)(`/questions/${question}/close`, { how: 'resolved' }), refused(/no open question/));
  await world.person('PE-1')(`/questions/${question}/close`, { how: 'resolved' });
  assert.deepEqual(await count(), { all: 2, open: 1 });
  await agent('give_opinion', { proposal, opinion: 'Fine.' });
  await agent('give_opinion', { proposal, opinion: 'Still fine.' });
  assert.deepEqual(await count(), { all: 3, open: 1 });
});

test('single statements can be changed without sending the whole scenario', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Describe parcels', kind: 'existing', why: 'It works like this today.' });
  const variations = ['one', 'two', 'three'].map((n) => ({ when: `Parcel ${n} is lost`, then: `Clerk ${n} looks for it.`, ends_here: false, looks_wrong: `Nobody tells customer ${n}`, proofs: proofs(`The search of clerk ${n}`), sources: [{ reference: `parcel.rb:${n}` }] }));
  const { scenario } = await agent('draft_scenario', { proposal, ...draft({ title: 'A parcel is lost on its way', situation: 'The carrier lost it.', variations }) });
  const shown = async () => Object.fromEntries((await agent('read_scenario', { scenario, in_full: true })).statements.map((s: any) => [s.key, s]));
  const evidence = ['V1', 'V2'].map((statement) => ({ statement, products: ['Web shop', 'Shop tills'], reference: 'a check', comes_from: 'production', result: 'matches', seen_on: '3.2.0' }));
  await agent('record_evidence', { scenario, proposal, evidence });

  const answer = await agent('revise_statements', { proposal, scenario, change: [{ statement: 'v1', then: 'Clerk one looks for it twice.' }] });
  assert.equal(answer.statements.find((s: any) => s.statement === 'V1').sources, 1);
  const now = await shown();
  assert.deepEqual([now.V1.when, now.V1.then], ['Parcel one is lost', 'Clerk one looks for it twice.']);
  assert.deepEqual([now.V1.sources.map((e: any) => e.reference), now.V1.evidence], [['parcel.rb:one'], []], 'sources stay, what was seen does not');
  assert.deepEqual(now.V1.looks_wrong.map((w: any) => w.why), ['Nobody tells customer one']);
  assert.deepEqual([now.V2.sources.length, now.V2.evidence.length], [1, 2], 'what is not named keeps everything');
  assert.equal(now.V3.looks_wrong.length, 1);

  await assert.rejects(agent('revise_statements', { proposal, scenario, remove: ['V1'] }), /Send "checked" again/);
  await assert.rejects(agent('revise_statements', { proposal, scenario, change: [{ statement: 'V9', then: 'x' }] }), /has no statement "V9"/);
  const { statements } = await agent('revise_statements', {
    proposal, scenario, remove: ['V1'], checked, seen_on: '3.2.0', change: [{ statement: 'V3', then: 'Nobody looks for it.', looks_wrong: '' }],
    add: [{ when: 'It turns up again', then: 'It is sent on.', ends_here: false, proofs: proofs('Look'), sources: [{ reference: 'parcel.rb:9' }] }],
  });
  assert.deepEqual(statements.map((s: any) => [s.statement, s.when]), [['outcome', undefined], ['V2', 'Parcel two is lost'], ['V3', 'Parcel three is lost'], ['V4', 'It turns up again']], 'the others keep their numbers');
  const why = (text: string) => agent('revise_statements', { proposal, scenario, change: [{ statement: 'V2', looks_wrong: text }] });
  const marks = async () => ((await shown()).V2.looks_wrong ?? []).map((w: any) => w.why);
  const reworded = await agent('revise_statements', { proposal, scenario, change: [{ statement: 'V2', when: 'Parcel two is gone' }] });
  assert.doesNotMatch(JSON.stringify(reworded.problems), /no reference/, 'sources that stay are not reported as missing');
  await why('A better reason');
  assert.deepEqual(await marks(), ['A better reason'], 'an author can reword a mark');
  await why('');
  assert.deepEqual(await marks(), [], 'or take it back');
  await why('A better reason');
  assert.deepEqual(await marks(), ['A better reason'], 'or bring it back');
  await agent('submit_proposal', { proposal });
  const other = await world.agent(people.Dina);
  await other('mark_as_wrong', { scenario, statement: 'V2', why: 'Dina thinks so' });
  await assert.rejects(why(''), /someone else made it/);

  const known = { statement: 'V2', reference: 'parcel.rb:two', seen_on: (await shown()).V2.sources[0].seen_on };
  await agent('record_source', { scenario, proposal, sources: [known, { statement: 'V2', reference: 'The handbook, page 4', observed: 'The same in words' }] });
  assert.deepEqual((await shown()).V2.sources.map((e: any) => [e.reference, e.seen_on, e.observed]), [['parcel.rb:two', known.seen_on, undefined], ['The handbook, page 4', undefined, 'The same in words']], 'the same place is there once, and a document has no version');

  const blind = await agent('read_scenario', { scenario, only_situations: true });
  assert.deepEqual(blind.cases[1], { statement: 'V2', when: 'Parcel two is gone' });
  assert.doesNotMatch(JSON.stringify(blind), /Clerk|reason|parcel\.rb/);

  const last = await shown();
  assert.equal(last.V3.then, 'Nobody looks for it.');
  assert.equal(last.V3.looks_wrong, undefined, 'an empty mark takes it back');
  assert.deepEqual(last.V3.sources.map((e: any) => e.reference), ['parcel.rb:three']);
});

test('agents get short answers, and the rest when they ask', async () => {
  const at = 'https://github.com/o/r/blob/v1/';
  const { proposal } = await agent('start_proposal', { title: 'Describe kites', kind: 'existing', why: 'x', source_base: at });
  const variations = [
    { when: 'There is no wind', then: 'The kite stays down.', ends_here: false, looks_wrong: 'Nobody says so', sources: [{ reference: 'kite.rb#L2', observed: 'No message' }] },
    { when: 'The string breaks', then: 'The kite is gone.', ends_here: false, proofs: proofs('An empty hand'), sources: [{ reference: 'https://example.org/string.rb' }] },
  ];
  const { scenario } = await agent('draft_scenario', { proposal, ...draft({
    title: 'A kite is flown', situation: 'Somebody has a kite.', outcome: { then: 'It flies.', proofs: proofs('Look'), sources: [{ reference: 'kite.rb#L1' }] }, variations, seen_on: 'v1',
  }) });
  await agent('record_evidence', { scenario, proposal, evidence: [{ statement: 'V2', reference: 'a check', comes_from: 'production', result: 'differs', observed: 'It was still there', seen_on: '3.2.0', products: ['Web shop'] }] });

  const row = (await agent('find_scenarios', { words: 'kite' })).found[0];
  assert.deepEqual([row.id, row.looks_wrong], [scenario, 'V1']);
  assert.equal((await agent('find_scenarios', { words: 'kite', in_full: true })).found[0].looks_wrong[0].why, 'Nobody says so');

  const short = await agent('read_scenario', { scenario });
  const usual = short.sources_unless_it_says_otherwise;
  assert.deepEqual([usual.seen_on, usual.links_start_with], ['v1', at]);
  assert.deepEqual(short.statements.map((s: any) => s.sources), [
    ['kite.rb#L1'], [{ reference: 'kite.rb#L2', observed: 'No message' }],
    ['https://example.org/string.rb'],
  ], 'what differs is always said');
  assert.deepEqual([short.evidence_unless_it_says_otherwise.result, short.statements[2].evidence.map((e: any) => e.reference ?? e)], ['differs', ['a check']], 'what was seen is apart from what was read');
  const full = await agent('read_scenario', { scenario, in_full: true });
  assert.equal(full.statements[0].sources[0].reference, `${at}kite.rb#L1`);

  const part = await agent('read_proposal', { proposal, scenario });
  assert.deepEqual([part.id, part.approvals, part.scenarios.length], [proposal, undefined, 1]);
  assert.deepEqual(part.scenarios[0].proposed.statements, short.statements);
  assert.ok(part.problems.every((p: any) => p.about === scenario));
  assert.ok((await agent('read_proposal', { proposal })).approvals, 'the proposal as a whole still says who approves');
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
});

test('with words, agents get only the best matches, and can go on', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Describe whales', kind: 'existing', why: 'x', source_base: 'https://example.org/' });
  for (let i = 0; i < 12; i++) {
    await agent('draft_scenario', { proposal, ...draft({ title: `Whale number ${i}`, situation: 'A whale passes.', variations: [], outcome: { then: 'It is counted.', proofs: proofs('Look'), sources: [{ reference: 'w.rb' }] } }) });
  }
  const first = await agent('find_scenarios', { words: 'whale' });
  const next = await agent('find_scenarios', { words: 'whale', skip: 10 });
  assert.deepEqual([first.total, first.found.length, next.found.length], [12, 10, 2]);
  assert.equal(new Set([...first.found, ...next.found].map((s: any) => s.id)).size, 12);
  assert.equal((await world.person('PE-1')('/scenarios?words=whale')).found.length, 12, 'people see all of them');
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
});

test('describing says which notes about gaps were saved', async () => {
  const describe = (not_covered?: string[]) => agent('describe_process', { fictional: false, name: 'Returns', not_covered });
  const first = (await describe(['Lost parcels', 'Gift wrapping'])).not_covered[0];
  const again = (await describe(['Gift wrapping'])).not_covered[0];
  assert.deepEqual([first.added, first.already_there], [2, 0]);
  assert.deepEqual([again.added, again.already_there, again.total], [0, 1, first.total]);
  assert.equal((await describe()).not_covered, undefined);
  await agent('correct_item', { item: 'Returns', now_covered: ['Lost parcels', 'Gift wrapping'] });
});

test('a copy without a server gives the same answers as the API', async () => {
  const get = world.person(people.Dina);
  const files = await exportAll(get);
  const copy = (path: string) => answerFrom(async (name) => files[name]!, path);
  const { found: items } = await get('/items');
  const process = items.find((i: any) => i.kind === 'process').id;
  const same = [
    '/summary', `/summary?about=${process}`, `/attention/${people.Dina}`, `/items/${process}`, '/tree?view=business', '/questions', '/gaps', '/not-covered', '/decisions', '/tickets', '/agents', `/history?about=${process}`,
    '/items', '/items?kind=person', `/items?words=${process}`, '/scenarios', '/scenarios?state=in_effect', '/scenarios?looks_wrong=yes', '/scenarios?state=proposed', `/scenarios?state=proposed&process=${process}`, `/scenarios?process=${process}`,
    `/scenarios?concerns=${people.Dina}&state=proposed`, '/proposals?state=live', '/proposals?state=closed', `/proposals?state=live&concerns=${people.Dina}`,
    '/points', `/points?concerns=${people.Dina}`, '/needs', '/needs?state=unanswered',
    ...items.filter((i: any) => ['domain', 'product', 'system', 'team', 'audience'].includes(i.kind)).flatMap((i: any) => [`/scenarios?${i.kind}=${i.id}`, ...(i.kind === 'audience' ? [] : [`/items?inside=${i.id}`, `/items?inside=${i.id}&words=e`])]),
    `/tree?under=${people.Dina}`,
  ];
  for (const path of same) assert.deepEqual(await copy(path), await get(path), path);
  const { found: [one] } = await get('/scenarios');
  for (const words of [one.id, one.id.toLowerCase(), one.id.slice(3)]) for (const ask of [get, copy]) {
    const { found } = await ask(`/scenarios?words=${words}`);
    assert.equal(found[0].id, one.id, `${words} finds a scenario by its ID`);
    if (/sc/i.test(words)) assert.ok(found.every((s: any) => s.id.startsWith(one.id)), 'and only by that');
  }
  assert.ok((await get(`/scenarios?words=${one.id.slice(0, -1)}`)).found.some((s: any) => s.id === one.id), 'and so does the start of it');
  assert.ok((await copy(`/scenarios?${new URLSearchParams({ words: one.title })}`)).found.slice(0, 3).some((s: any) => s.id === one.id), 'words find a scenario by its title');
  const shown = (await get('/scenarios')).found.find((s: any) => s.looks_wrong);
  const [{ statement, why }] = shown.looks_wrong;
  const { then } = (await get(`/scenarios/${shown.id}`)).statements.find((s: any) => s.key === statement);
  const text = JSON.stringify(holdBack(files, [`${shown.id} ${statement}`]));
  assert.ok(JSON.stringify(files).includes(why) && !text.includes(why) && !text.includes(then), 'a statement can be held back');
  const withChecks = { scenarios: files.scenarios!, proposals: { a: { scenarios: [{ id: shown.id, proposed: { checked: { who: 'told elsewhere' } } }, { id: 'SC-0', proposed: { checked: { who: 'stays' } } }] } } };
  const rest = JSON.stringify(holdBack(withChecks, [`${shown.id} ${statement}`]));
  assert.ok(!rest.includes('told elsewhere') && rest.includes('stays'), 'and so is what was looked for');
  const notes = JSON.stringify(holdBack(withChecks, [shown.id]));
  assert.ok(!notes.includes('told elsewhere') && notes.includes('stays'), 'also without holding back a statement');
  assert.throws(() => holdBack(files, ['SC-1 V99']), /no statement/);
  const alike = { scenarios: { '/scenarios/SC-1': { id: 'SC-1', statements: [{ key: 'V1', when: 'At night', then: 'Refused.' }, { key: 'V2', when: 'At noon', then: 'Refused.' }] } } };
  const apart = JSON.stringify(holdBack(alike, ['SC-1 V1']));
  assert.ok(!apart.includes('At night') && apart.includes('At noon'), 'another statement with the same outcome stays');
  const noted = { scenarios: { a: { evidence: [{ observed: 'The key is under the mat' }, { observed: 'The door is red' }] } } };
  const plain = JSON.stringify(holdBack(noted, ['note The key is under the mat']));
  assert.ok(!plain.includes('mat') && plain.includes('red'), 'and a single note');
  assert.throws(() => holdBack(noted, ['note Nobody wrote this']), /There is no note/);
  const gaps = { 'not-covered': { '/not-covered': { total: 2, found: [{ description: 'Who has the key' }, { description: 'Who paints' }] } }, items: { a: { not_covered: ['Who has the key', 'Who paints'] } } };
  assert.deepEqual(holdBack(gaps, ['note Who has the key']), { 'not-covered': { '/not-covered': { total: 1, found: [{ description: 'Who paints' }] } }, items: { a: { not_covered: ['Who paints'] } } }, 'and a known gap');
  const asked = { questions: { '/questions': { found: [{ id: 7, question: 'Is the door open?' }, { id: 8, question: 'Is it late?' }] } }, proposals: { a: { problems: [{ text: 'Question 7 is open: Is the door open?' }] } } };
  const answers = JSON.stringify(holdBack(asked, ['question 7']));
  assert.ok(!answers.includes('door') && answers.includes('late'), 'a question can be held back everywhere');
  assert.throws(() => holdBack(asked, ['question 9']), /no question/);
  const closed = { scenarios: { '/scenarios/SC-1': { id: 'SC-1', statements: [], messages: [{ id: 9, kind: 'question', text: 'Who has the key?', state: 'does_not_matter' }, { id: 10, kind: 'question', text: 'Who paints it?', state: 'answered' }] } } };
  const after = JSON.stringify(holdBack(closed, ['question 9']));
  assert.ok(!after.includes('key') && after.includes('paints'), 'also after it was closed');
  await assert.rejects(copy('/items/BP-99999'), /not part of the copy/);
});

test('a new name alone is agreed without anything to deliver, and becomes a change with the first other word', async () => {
  const socks = { id: await inEffect(world, agent, draft({ title: 'Socks are knitted', situation: 'Grandmother has wool.', outcome: { then: 'Two warm socks lie there.', proofs: proofs('Look'), sources: [{ reference: 'sock.rb:1' }] }, variations: [{ when: 'The wool runs out', then: 'One sock lies there.', ends_here: true, proofs: proofs('Look'), sources: [{ reference: 'sock.rb:2' }] }] })) };
  const before = await agent('read_scenario', { scenario: socks.id, in_full: true });
  const proposal = await startChange('A better name');
  const behavior = async () => (await agent('read_proposal', { proposal, scenario: socks.id })).scenarios[0].proposed.behavior;
  const rename = (more = {}) => agent('revise_statements', { proposal, scenario: socks.id, title: 'Grandmother knits socks', ...more });
  await rename();
  assert.equal(await behavior(), 'existing');
  await rename({ situation: 'Grandmother has wool and time.' });
  assert.equal(await behavior(), 'changed', 'more than the name is a change');
  await rename({ situation: before.situation });
  assert.equal(await behavior(), 'existing');
  await agent('submit_proposal', { proposal });
  assert.equal(await approveAll(world, proposal), 'agreed');
  const after = await agent('read_scenario', { scenario: socks.id, in_full: true });
  assert.deepEqual([after.state, after.title, after.version], ['in_effect', 'Grandmother knits socks', before.version + 1]);
  assert.deepEqual(after.statements, before.statements, 'the outcomes keep their sources and evidence');
  assert.equal((await agent('find_items', { kind: 'scenario', words: 'knits socks' })).found[0].id, socks.id);
});

test('many variations are only a suggestion', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Describe flags', kind: 'existing', why: 'x' });
  const variations = Array.from({ length: 16 }, (_, n) => ({ when: `The flag has colour number ${n}`, then: `Pole ${n} is used.`, ends_here: false, proofs: proofs('Look'), sources: [{ reference: `flag.rb:${n}` }] }));
  const { suggestions, problems } = await agent('draft_scenario', { proposal, ...draft({ title: 'A flag is raised', situation: 'The sun comes up.', outcome: { then: 'It waves.', proofs: proofs('Look'), sources: [{ reference: 'flag.rb:x' }] }, variations }) });
  assert.match(suggestions[0].text, /16 variations/);
  assert.deepEqual(problems.filter((p: any) => /variations/.test(p.text)), [], 'it is no problem that somebody has to dismiss');
  await agent('delete_draft', { proposal });
});

test('a source says when there is a newer version than the one that was read', async () => {
  const { found: [socks] } = await agent('find_scenarios', { words: 'knits socks' });
  const outdated = async () => (await agent('read_scenario', { scenario: socks.id, in_full: true })).statements[0].sources.map((s: any) => s.outdated_by);
  const { modules: [module] } = await agent('read_scenario', { scenario: socks.id });
  await agent('record_source', { scenario: socks.id, sources: [{ statement: 'outcome', reference: 'sock.rb:now', seen_on: '3.2.0' }] });
  await agent('record_module_version', { module: module.id, version: 'later' });
  assert.ok((await outdated()).every((v: any) => v === undefined), 'not before it is released');
  await agent('record_module_version', { module: module.id, version: 'later', released: true });
  assert.equal((await outdated()).at(-1), 'later');
});
