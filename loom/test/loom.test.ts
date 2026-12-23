import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { act, type Actor } from '../src/db.ts';
import { answerProposal, confirmNotAffected, dismissOverlap, putIntoEffect } from '../src/proposals.ts';
import { closeQuestion } from '../src/talk.ts';
import { approveAll, describeShop, draft, inEffect, openWorld, Refused, type World } from './world.ts';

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
  outcome: { then: 'The number available for sale goes up.', proof: 'Count before and after', sources: [{ reference: 'stock.rb:1' }] }, modules: ['Stock'],
};
const credit = {
  title: 'Store credit is granted', situation: 'Someone prefers a voucher over money.',
  outcome: { then: 'Their balance grows by the agreed sum.', proof: 'Look at the balance', sources: [{ reference: 'credit.rb:1' }] },
};
const receipt = {
  title: 'An email confirms everything', situation: 'All steps are finished.',
  outcome: { then: 'A message lists each amount.', proof: 'Read the outgoing message', sources: [{ reference: 'mail.rb:1' }] }, modules: ['Stock'],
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
  assert.equal(tools.length, 24);
  assert.deepEqual(tools.filter((t) => /approve|object|confirm|close|effect/.test(t.name)), []);
});

test('the rules refuse agents as well, even for someone who may approve', async () => {
  const actor: Actor = { agent: 'Test agent', actsFor: people.Olga };
  const x = { proposal: 'PP-1', scenario: 'SC-1' };
  for (const run of [
    () => act(world.pool, actor, 'answer', x, (tx, e) => answerProposal(tx, e, actor, { ...x, revision: 1, answer: 'approve' })),
    () => act(world.pool, actor, 'confirm', x, (tx, e) => confirmNotAffected(tx, e, actor, x)),
    () => act(world.pool, actor, 'dismiss', x, (tx, e) => dismissOverlap(tx, e, actor, { ...x, other: 'SC-2', reason: 'x' })),
    () => act(world.pool, actor, 'in-effect', x, (tx, e) => putIntoEffect(tx, e, actor, 'PP-1')),
    () => act(world.pool, actor, 'close', x, (tx, e) => closeQuestion(tx, e, actor, { question: 1, how: 'answered' })),
  ]) await assert.rejects(run, /Only a person can/);
});

test('describing twice updates instead of adding', async () => {
  const again = await agent('describe_organization', { fictional: true, people: [{ name: 'olga owner', description: 'Head of returns' }] });
  assert.deepEqual(again.added, []);
  const [olga] = await agent('find_items', { kind: 'person', words: 'olga' });
  assert.equal(olga.description, 'Head of returns');
  assert.equal(olga.fictional, true);
});

test('Loom points out what nobody is responsible for', async () => {
  const { gaps } = await agent('describe_systems', { systems: [{ name: 'Old mailer' }] });
  assert.deepEqual(gaps.map((g: any) => g.item.name), ['Old mailer', 'Old mailer / Old mailer']);
  await agent('describe_systems', { systems: [{ name: 'Old mailer', team: 'Stock team' }] });
  assert.deepEqual((await agent('get_overview')).nobody_is_responsible, []);
});

test('existing behavior comes into effect once everyone needed has approved', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Describe restocking', kind: 'existing', why: 'Starting coverage' });
  const { scenario, problems } = await agent('draft_scenario', { proposal, ...draft(restock) });
  assert.deepEqual(problems, []);
  await agent('submit_proposal', { proposal });
  const { approvals, revision, impact } = await read(proposal);
  assert.deepEqual(names(approvals), ['Dirk', 'Olga', 'Paul', 'Webb']);
  assert.deepEqual(impact, []);
  await assert.rejects(world.person(people.Dina)(`/proposals/${proposal}/answer`, { revision, answer: 'approve' }), refused(/not needed/));
  await world.person(people.Olga)(`/proposals/${proposal}/answer`, { revision, answer: 'approve' });
  assert.equal((await agent('read_scenario', { scenario })).state, 'proposed');
  assert.equal(await approveAll(world, proposal), 'agreed');
  const done = await agent('read_scenario', { scenario });
  assert.equal(done.state, 'in_effect');
  assert.equal(done.version, 1);
  assert.equal(done.evidence_level, 'from_source');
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
  await world.person(people.Olga)(`/questions/${questions[0].id}/close`, { how: 'does_not_matter' });
  assert.equal((await read(proposal)).state, 'agreed');
});

test('a scenario needs a process, a module, sources, and a team for manual steps', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Bad', kind: 'existing', why: 'x' });
  await agent('draft_scenario', { proposal, ...draft({ processes: [], modules: [], outcome: { then: 'Staff check the item.', manual: true } }) });
  const text = (await stops(proposal)).join('\n');
  for (const part of [/No business process/, /No module/, /no team that carries it out/, /no reference to what it was taken from/]) assert.match(text, part);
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
  assert.equal((await world.person(people.Olga)('/proposals')).find((p: any) => p.id === proposal).cannot_tell, 1);

  await agent('assess_impact', { proposal, assessments: [{ scenario: mail, answer: 'not_affected', reason: 'It lists amounts only.' }] });
  const line = (await read(proposal)).impact.find((i: any) => i.scenario.id === mail);
  assert.deepEqual(line.waiting_for.map((p: any) => p.name.split(' ')[0]).sort(), ['Dirk', 'Olga', 'Paul', 'Webb']);
  assert.equal(line.without_evidence, true);
  assert.equal(await approveAll(world, proposal), 'open');
  for (const p of line.waiting_for) await world.person(p.id)(`/proposals/${proposal}/not-affected`, { scenario: mail });
  assert.equal((await read(proposal)).state, 'agreed');

  // Agreed is not in effect yet: the earlier version still counts.
  assert.equal((await agent('read_scenario', { scenario: refund })).version, 1);
  await world.person(people.Olga)(`/proposals/${proposal}/in-effect`, {});
  const now = await agent('read_scenario', { scenario: refund });
  assert.equal(now.version, 2);
  assert.deepEqual(now.history.map((v: any) => [v.version, v.state]), [[1, 'superseded']]);
});

test('an affected scenario has to join the proposal, also if nothing links it', async () => {
  const [refund] = await agent('find_scenarios', { words: 'refund customer price', process: 'Returns' });
  const [shelf] = await agent('find_scenarios', { words: 'shelf' });
  const proposal = await startChange('Refund on arrival');
  await agent('draft_scenario', { proposal, scenario: refund.id, ...draft({ situation: 'An item arrived.' }) });
  await assert.rejects(
    agent('assess_impact', { proposal, assessments: [{ scenario: shelf.id, answer: 'affected', reason: 'x' }] }), refused(/Say how/));
  await agent('assess_impact', { proposal, assessments: [{ scenario: shelf.id, answer: 'affected', effect: 'new_case', reason: 'Items arrive unchecked.' }] });
  assert.match((await stops(proposal)).join('\n'), /has to join the proposal: Items arrive unchecked/);
  await agent('draft_scenario', { proposal, scenario: shelf.id, ...draft({ ...restock, situation: 'Something arrived.' }) });
  assert.doesNotMatch((await stops(proposal)).join('\n'), /has to join/);
  await agent('withdraw_proposal', { proposal, reason: 'Only a test' });
});

test('a revision asks for approval again, but an objection stays', async () => {
  const [shelf] = await agent('find_scenarios', { words: 'shelf' });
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
  const [shelf] = await agent('find_scenarios', { words: 'shelf' });
  const move = await startChange('Move restocking');
  await agent('draft_scenario', { proposal: move, scenario: shelf.id, ...draft({ ...restock, modules: ['Payments'] }) });
  const moved = await read(move);
  assert.deepEqual(names(moved.approvals), ['Dina', 'Dirk']);
  assert.deepEqual(names(moved.notified), ['Olga', 'Paul', 'Wanda', 'Webb']);

  const tills = await startChange('Tills restock at once');
  const content = draft(restock);
  await agent('draft_scenario', {
    proposal: tills, scenario: shelf.id, ...content,
    variations: [...content.variations, { when: 'It was bought at a till', then: 'It is for sale at once.', proof: 'Try it', only_for_product: 'Shop tills' }],
  });
  assert.deepEqual(names((await read(tills)).approvals), ['Dirk', 'Olga', 'Paul']);
  assert.deepEqual((await read(tills)).other_proposals_for_the_same_scenarios.map((p: any) => p.id), [move]);

  // When one is agreed, the other has to be approved again and is told what it was drafted on.
  await agent('submit_proposal', { proposal: tills });
  await agent('submit_proposal', { proposal: move });
  const before = (await read(move)).revision;
  assert.equal(await approveAll(world, tills), 'agreed');
  const after = await read(move);
  assert.equal(after.revision, before + 1);
  assert.match(after.problems.map((p: any) => p.text).join(), /drafted before version 2 was agreed/);
  await agent('withdraw_proposal', { proposal: move, reason: 'Only a test' });
});

test('a possible overlap has to be decided by a person', async () => {
  const { proposal } = await agent('start_proposal', { title: 'Describe refunds again', kind: 'existing', why: 'x' });
  const { scenario } = await agent('draft_scenario', { proposal, ...draft() });
  await agent('submit_proposal', { proposal });
  const problem = (await read(proposal)).problems.find((p: any) => p.can_be_set_aside);
  assert.match(problem.text, /may overlap/);
  assert.equal(await approveAll(world, proposal), 'open');
  await world.person(people.Olga)(`/proposals/${proposal}/no-overlap`, { scenario, other: problem.other, reason: 'Different desks' });
  assert.equal((await read(proposal)).state, 'agreed');
});

test('evidence is full only when every statement was seen to happen in every module', async () => {
  const [credit] = await agent('find_scenarios', { words: 'voucher' });
  const add = (statement: string, result: string, kind = 'test') => agent('record_evidence', {
    scenario: credit.id, evidence: [{ statement, kind, reference: 'credit_spec.rb', result, seen_on: '3.2.0' }],
  });
  assert.equal((await add('outcome', 'matches')).evidence_level, 'from_source');
  assert.equal((await add('V1', 'cannot_tell')).evidence_level, 'from_source');
  assert.equal((await add('V1', 'matches')).evidence_level, 'full');
  assert.equal((await add('V1', 'differs', 'run')).evidence_level, 'contradicted');
  const { contradicted } = await world.person(people.Dina)(`/attention/${people.Dina}`);
  assert.deepEqual(contradicted.map((c: any) => c.id), [credit.id]);
  await assert.rejects(add('V9', 'matches'), refused(/It has: outcome, V1/));
});

test('a retired scenario stays in effect until it is switched off, and is kept', async () => {
  const [credit] = await agent('find_scenarios', { words: 'voucher' });
  const proposal = await startChange('No more store credit');
  await agent('propose_retiring', { proposal, scenario: credit.id, reason: 'Nobody uses it' });
  await agent('submit_proposal', { proposal });
  assert.equal(await approveAll(world, proposal), 'agreed');
  assert.equal((await agent('read_scenario', { scenario: credit.id })).state, 'in_effect');
  await world.person(people.Olga)(`/proposals/${proposal}/in-effect`, {});
  assert.equal((await agent('read_scenario', { scenario: credit.id })).state, 'retired');
  await assert.rejects(world.person(people.Olga)(`/proposals/${proposal}/in-effect`, {}), refused(/Nothing in/));
});

test('only the author changes a proposal', async () => {
  const proposal = await startChange('Mine');
  const other = await world.agent(people.Olga);
  await assert.rejects(other('withdraw_proposal', { proposal, reason: 'x' }), refused(/was made for Sam Starter/));
});

test('a user need stays open until a proposal answers it', async () => {
  const { need } = await agent('record_user_need', { title: 'Faster refunds', stakeholder: 'Warehouse', words: 'It takes ages', why: 'People call us' });
  const open = async () => (await agent('get_overview')).open_needs.map((n: any) => n.id);
  assert.deepEqual(await open(), [need]);
  const [shelf] = await agent('find_scenarios', { words: 'shelf' });
  const { proposal } = await agent('start_proposal', { title: 'Answer it', kind: 'change', why: 'x', answers_needs: [need] });
  await agent('draft_scenario', { proposal, scenario: shelf.id, ...draft(restock) });
  await agent('submit_proposal', { proposal });
  assert.deepEqual(await open(), []);
  await agent('withdraw_proposal', { proposal, reason: 'x' });
  assert.deepEqual(await open(), [need]);
});

test('production data is refused', async () => {
  const [shelf] = await agent('find_scenarios', { words: 'shelf' });
  const ask = (question: string) => agent('ask_question', { about: shelf.id, question });
  await assert.rejects(ask('Why did jane.doe@gmail.com wait?'), refused(/email address/));
  await assert.rejects(ask('Card 4111 1111 1111 1111 failed'), refused(/card number/));
  await ask('Is user@example.com in the tests, at commit 6c76fc5b7f and order 1234567890123?');
});

test('a refused action leaves nothing behind', async () => {
  const count = async () => (await world.pool.query('select (select count(*) from event) as e, (select count(*) from item) as i')).rows[0];
  const before = await count();
  await assert.rejects(agent('describe_organization', { fictional: true, teams: [{ name: 'Ghosts', type: 'dev', lead: 'Nobody Known' }] }), refused(/no person/));
  assert.deepEqual(await count(), before);
});

test('history cannot be changed, and says who acted for whom', async () => {
  for (const table of ['event', 'version', 'statement', 'evidence', 'approval', 'decision', 'impact', 'message']) {
    await assert.rejects(world.pool.query(`delete from ${table}`), /never changed or deleted/);
  }
  const [proposal] = await world.person('PE-1')('/proposals');
  const history = await world.person('PE-1')(`/items/${proposal.id}/history`);
  assert.equal(history.at(-1).by, 'Test agent (agent) for Sam Starter');
});

test('the API refuses unknown people and other web pages', async () => {
  const [proposal] = await world.person('PE-1')('/proposals');
  await assert.rejects(world.person('PE-999')(`/proposals/${proposal.id}/withdraw`, { reason: 'x' }), refused(/not a person/));
  await assert.rejects(world.person('PE-1')('/nothing'), refused(/nothing at this address/));
});
