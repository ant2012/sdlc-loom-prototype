// The MCP server: a thin layer over the rules, for agents. It has no tool to approve anything.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import type pg from 'pg';
import { z } from 'zod';
import * as company from './company.ts';
import { describeContract, proposeContractChange } from './contracts.ts';
import { act, LoomError, read, requireActor, type Actor, type Tx } from './db.ts';
import * as delivery from './delivery.ts';
import { Graph } from './graph.ts';
import * as needs from './needs.ts';
import * as proposals from './proposals.ts';
import * as scenarios from './scenarios.ts';
import { BEST, onlySituations, shortPart, shortRow, shortScenario } from './short.ts';
import * as talk from './talk.ts';
import { listPoints } from './watch.ts';
import { listSources } from './sources.ts';
import { listTickets, readTickets } from './work.ts';

const instructions = `Loom holds what a company's software and people are expected to do, as scenarios that people approve.
You act for a person or a team, and everything you do is recorded with your name and theirs. You draft and propose; only people approve.

Order of work when describing something that exists: organization, products, systems and modules, processes, then scenarios with their sources.

- Refer to items by ID (SC-12) or by exact name. Look before you add: describing tools update an item that already has the same name.
- A scenario describes one business situation and its outcome in plain business language that every role understands. No class names, screens, or code.
- Write down what the software does, also where it looks wrong. Mark it with "looks_wrong" instead of correcting it. Such a mark does not hold up the approval; ask a question only if people have to answer it first.
- A variation is a case in the same situation with a different outcome. Look for each kind of case that "checked" asks about.
- Each behavior belongs in one scenario. Refer to another scenario instead of repeating it.
- If you are not sure, say so: ask a question, or answer "cannot_tell". Never leave a doubt out.
- Never enter production data or copy source code. Link to it.`;

const text = (about: string) => z.string().trim().min(1).describe(about);
const optional = (about: string) => text(about).optional();
const date = (about: string) => z.iso.date().describe(`${about}. A date like 2027-01-31`);
const names = (about: string) => z.array(z.string().trim().min(1)).optional().describe(about);
const ref = (what: string) => text(`ID or exact name of the ${what}`);
const fictional = z.boolean().describe('True if these are invented and not real');

const skip = z.int().min(0).optional().describe('Lists come 50 at a time, with the total. Say how many to skip to see the next ones');

const inFull = (about: string) => z.boolean().optional().describe(`${about}. Rarely needed, and long`);

const statement = {
  then: text('What happens, in business language'),
  proof: optional('How this will be proven. Required for a change'),
  manual: z.boolean().optional().describe('True if people carry this out. "proof" then names the trace it leaves'),
  recheck: optional('For a manual step: how often its traces are checked again, such as "monthly" or "every 2 weeks"'),
  expected_by: date('Only if the evidence can be collected only after the start, as for a pilot or a manual step: by when').optional(),
  looks_wrong: optional('Only if the software should probably not do this: why, and who is harmed. State in "then" what it really does'),
  sources: z.array(z.strictObject({
    reference: text('Link to the line or document this was taken from. Only the path, if the proposal has a source_base'),
    module: optional('ID or name of the module, if the scenario has several'),
    observed: optional('A short note on what it shows. No source code'),
  })).optional().describe('Required for existing behavior'),
};

const checkedCases = z.strictObject(Object.fromEntries(Object.entries(proposals.cases).map(([k, about]) => [k, text(about)])) as Record<keyof typeof proposals.cases, z.ZodString>).optional()
  .describe('Go through these in the code before you send the scenario. Name the statements that cover each ("V2, V4"), or say why it cannot happen. Required for existing behavior before the proposal is submitted. On a revision, leave it out if nothing changed');

const itemKinds = ['domain', 'product', 'process', 'person', 'team', 'system', 'module', 'contract', 'scenario', 'need', 'proposal', 'decision', 'audience'] as const;
const linkKinds = ['parent_of', 'member_of', 'leads', 'approves', 'delivers', 'has_stake', 'serves', 'built_on', 'sold_with',
  'consists_of', 'depends_on', 'exposes', 'uses', 'other'] as const;

export function buildServer(pool: pg.Pool, actor: Actor) {
  const server = new McpServer({ name: 'loom', version: '1.0.0' }, { instructions });

  const answer = async (run: () => Promise<unknown>) => {
    try {
      return { content: [{ type: 'text' as const, text: JSON.stringify(await run()) }] };
    } catch (error) {
      if (!(error instanceof LoomError)) console.error(error);
      const message = error instanceof LoomError ? error.message : 'Loom failed. Nothing was saved.';
      return { isError: true, content: [{ type: 'text' as const, text: message }] };
    }
  };
  const look = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (tx: Tx, input: z.infer<z.ZodObject<S>>) => Promise<unknown>) =>
    server.registerTool(name, { description, inputSchema: z.strictObject(shape), annotations: { readOnlyHint: true } },
      (input: unknown) => answer(() => read(pool, async (tx) => {
        await requireActor(tx, actor);
        return run(tx, input as z.infer<z.ZodObject<S>>);
      })));
  const change = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (tx: Tx, event: number, input: z.infer<z.ZodObject<S>>) => Promise<unknown>) =>
    server.registerTool(name, { description, inputSchema: z.strictObject(shape), annotations: { readOnlyHint: false, destructiveHint: false } },
      (input: unknown) => answer(() => act(pool, actor, name, input, (tx, event) => run(tx, event, input as z.infer<z.ZodObject<S>>))));

  // Look
  look('get_overview', 'What Loom knows, what nobody is responsible for, how well each part is covered, and who you act for. Start here.', {},
    (tx) => talk.overview(tx, actor));
  look('find_items', 'Find people, teams, products, processes, systems, modules, and other items. For products, processes, systems, and modules it shows how many scenarios describe them.', {
    kind: z.enum(itemKinds).optional(), words: optional('All of these words appear in the name or description'), skip,
  }, company.findItems);
  look('find_scenarios', `Find scenarios. With words, the ${BEST} best matches come first: name a process or module as well to narrow it down. Use it before drafting, to avoid describing a behavior twice. With the state "proposed", there is a line for each version in an open proposal, also of scenarios that are in effect.`, {
    words: optional('Any words about the situation or outcome, or an ID'), process: ref('process').optional(), product: ref('product').optional(),
    module: ref('module').optional(), state: z.enum(['proposed', 'agreed', 'in_effect', 'retired', 'withdrawn']).optional(),
    team: ref('team that delivers or carries it out').optional(),
    looks_wrong: z.boolean().optional().describe('True for only those with a statement that looks wrong'), skip,
    in_full: inFull('Also why each statement looks wrong, and the names of processes and modules'),
  }, async (tx, { in_full, ...filter }) => {
    const { total, found } = await scenarios.findScenarios(tx, { ...filter, ...(filter.words && { limit: BEST }) });
    return { total, found: in_full ? found : found.map(shortRow) };
  });
  look('read_item', 'Read one item with its links and messages. For scenarios and proposals use their own tools.', { item: ref('item') },
    (tx, i) => company.readItem(tx, i.item));
  look('read_scenario', 'Read one scenario: the version that counts now, evidence, open questions, earlier versions, and decisions.', {
    scenario: ref('scenario'), in_full: inFull('Also the content of earlier versions, and who recorded each evidence and when'),
    only_situations: z.boolean().optional().describe('Only the situation and the cases, without what happens, to work out an answer of your own first'),
  }, async (tx, i) => {
    const shown = await scenarios.readScenario(tx, i.scenario);
    if (i.only_situations) return onlySituations(shown);
    return i.in_full ? shown : shortScenario(shown);
  });
  look('read_proposal', 'Read a proposal: its list of scenarios, the impact on others, what is in the way, and who has approved. Name one of its scenarios to read its content next to what counts now.', {
    proposal: ref('proposal'), scenario: ref('scenario to read in full').optional(),
  }, async (tx, i) => (i.scenario
    ? shortPart(await proposals.readProposal(tx, i.proposal, { only: i.scenario }))
    : proposals.readProposal(tx, i.proposal, { brief: true })));
  look('list_attention', 'What waits for the person or team you act for: approvals, confirmations, objections, questions, notifications, and what Loom points out to them.', {},
    (tx) => talk.attention(tx, actor.actsFor));
  look('list_points', `Everything Loom points out: drift, evidence to renew, conflicts, rollouts that differ from what was approved, tickets that do not match, needs without an answer, and more.
It blocks nothing. The answer counts each kind; name one to see only that.`, {
    concerns: ref('person or team who can do something about it').optional(), kind: optional('One of the kinds in the answer'), skip,
  }, listPoints);
  look('list_needs', 'What stakeholders asked for, and what became of it: unanswered, proposed, agreed, in effect, or declined and why.', {
    state: z.enum(['unanswered', 'answered']).optional(), concerns: ref('person or team').optional(), skip,
  }, needs.listNeeds);
  look('list_sources', `Which files the scenarios were taken from, and which scenarios cite each.
To find what is not described yet, give the paths of all files that matter: the answer names those that no scenario cites.`, {
    module: ref('module').optional(), words: optional('Part of the path or link'),
    which_are_missing: z.array(text('Path in the repository')).min(1).optional().describe('Paths to look up. The answer is only those that no scenario cites'), skip,
  }, listSources);
  look('list_tickets', 'Tickets Loom has read from the work tracker, and what they refer to.', { state: z.enum(['open', 'closed']).optional(), skip }, listTickets);

  // Describe the company
  change('describe_organization', 'Describe business domains, people, and teams. A domain is a business unit: a group of products, such as "Passenger cars" or "Financing" of a car maker. A company that sells one thing has one or none. It is never an area of the software or of the work, such as "Payments". Add people before or together with the teams they belong to.', {
    fictional,
    domains: z.array(z.strictObject({ name: text('Name'), description: optional('What it sells, and to whom') })).optional(),
    people: z.array(z.strictObject({ name: text('Name'), description: optional('What they do') })).optional(),
    teams: z.array(z.strictObject({
      name: text('Name'), description: optional('What it is responsible for'),
      type: z.enum(['dev', 'business_ops']).describe('Dev teams build systems. Business ops teams carry out processes'),
      lead: optional('The person who approves for the team'), members: names('Other people in the team'),
    })).optional(),
  }, company.describeOrganization);
  change('describe_products', 'Describe products: what the company sells, such as a car model or a leasing plan, not the software behind it and not a part of it. Also audiences: groups that get the same behavior during a rollout.', {
    fictional,
    audiences: z.array(z.strictObject({ name: text('Name'), description: optional('Who belongs to it') })).optional(),
    products: z.array(z.strictObject({
      name: text('Name'), description: optional('What it offers and to whom'), domain: ref('domain').optional(),
      owners: names('People who approve changes to what the product offers'),
      built_on: names('Products it relies on'), sold_with: names('Products it is offered together with'),
    })).optional(),
  }, company.describeProducts);
  change('describe_systems', 'Describe systems and their modules, the teams behind them, and how modules depend on each other.', {
    systems: z.array(z.strictObject({
      name: text('Name'), description: optional('What it does'), team: optional('The dev team responsible for it'),
      modules: z.array(z.strictObject({
        name: text('Name'), description: optional('What it covers, and where its code is'),
        team: optional('Only if it differs from the team of the system'),
        depends_on: names('Modules it needs'),
        exposes: z.array(z.strictObject({ name: text('Name'), description: optional('What it promises') })).optional().describe('APIs and events it offers to other modules'),
        uses: names('Contracts of other modules it uses'),
        not_covered: names('Known behavior that no scenario describes. Added to earlier notes. correct_item removes one'),
      })).optional().describe('Leave out for a small system: it counts as one module'),
    })).min(1),
  }, company.describeSystems);
  change('describe_process', 'Describe one business process: work done from start to finish, across systems and people. Most processes serve several products: describe such a process once, and name them all.', {
    fictional: z.boolean().describe('True if the process is invented. False if it is taken from what the software does'),
    name: text('Name'), description: optional('Where it starts, where it ends, who takes part'),
    owners: names('Product owners, who approve its scenarios'), stakeholders: names('People or teams who depend on it'),
    carried_out_by: names('Business ops teams that do the work'), serves: names('Products it serves. They also say in which domains it is. For work inside the company, describe an internal product first, such as "Bookkeeping" in the domain "Internal services"'),
    not_covered: names('Known parts of it that no scenario describes. Added to earlier notes. correct_item removes one'),
  }, company.describeProcess);
  change('describe_contract', 'Say which versions of a contract exist side by side, what each promises, and which modules use it. A contract is named first with describe_systems.', {
    contract: ref('contract'),
    versions: z.array(z.strictObject({
      name: text('For example "v2"'), promise: optional('What it promises. Required for a new version'), used_by: names('Modules that use it'),
      no_longer_used_by: names('Modules that have stopped using it'), removed: z.boolean().optional().describe('True once it is gone. Only possible when nobody uses it'),
    })).min(1),
  }, describeContract);
  change('link_items', 'Say that a person or team is responsible for one particular thing, or link any two items in a way of your own, which Loom only shows. Other links are made by the describing tools.', {
    from: ref('person or team, or for "other" any item'), to: ref('item'), kind: z.enum(['approves', 'delivers', 'has_stake', 'other']),
    label: optional('For "other": what the link means'), ends: z.boolean().optional().describe('True to end the link'),
  }, company.linkItems);
  change('correct_item', 'Correct a name or description, end a wrong link, or remove a "not covered" note. Not for scenarios: those change through proposals.', {
    item: ref('item'), name: optional('New name'), description: z.string().optional().describe('New description'),
    end_links: z.array(z.strictObject({ kind: z.enum(linkKinds), other: ref('item at the other end') })).optional(),
    now_covered: names('"Not covered" notes to remove, word for word'),
  }, company.correctItem);

  // Propose
  change('start_proposal', 'Start a proposal. It is agreed as a whole, so keep together only what belongs together. Then add scenarios and submit it.', {
    title: text('What it proposes, in a few words'),
    kind: z.enum(['existing', 'change']).describe('existing: this is how it works today. change: this is how it should work'),
    why: text('The reason. It becomes part of the decision'),
    rejected_alternatives: optional('What else was considered, and why not'),
    revisit: optional('A condition for looking at the decision again'), revisit_on: date('Or a day for it').optional(),
    batch: z.boolean().optional().describe('True if its scenarios are split or combined ones, so that nobody gets only some of them'),
    answers_needs: names('IDs of the user needs it answers'),
    source_base: optional('Start of the links to the software at one version, such as "https://github.com/o/r/blob/v1/". Sources can then be given as a path: "app/order.rb#L5"'),
  }, proposals.startProposal);
  change('draft_scenario', `Add a scenario to a proposal, change one, or revise it there. Always send the whole scenario. For single statements, use revise_statements.
Leave out "scenario" for a new one. The answer lists what still stands in the way of the proposal, for a change, which other scenarios to assess, and for a new scenario, the closest ones: read them and refer to one instead of repeating it.`, {
    proposal: ref('proposal'), scenario: ref('scenario to change or revise').optional(),
    title: text('A short sentence that says what happens'),
    situation: text('Who, and in what circumstances'),
    outcome: z.strictObject({ ...statement, only_for_product: optional('If the whole scenario is only about one product') }).describe('What is expected normally'),
    variations: z.array(z.strictObject({
      when: text('The case'), ...statement, only_for_product: optional('If only one product behaves this way'),
    })).optional().describe('Cases where the outcome differs'),
    processes: z.array(z.strictObject({ process: ref('process'), position: z.int().optional().describe('Place in the reading order') })).describe('Processes that expect it'),
    modules: z.array(z.string()).describe('Modules that deliver it'),
    teams: names('Business ops teams that carry out its manual steps'),
    refers_to: names('Scenarios it depends on'),
    questions: names('Anything unclear, or that looks unintended. It has to be settled before the scenario can be agreed. On a revision, name only new ones: earlier questions stay'),
    settles_questions: z.array(z.int()).optional().describe('Numbers of open questions that this text answers'),
    seen_on: optional('Version of the software the sources belong to'),
    checked: checkedCases,
  }, (tx, event, i) => proposals.draftScenario(tx, event, actor, i));
  change('revise_statements', `Change, add, or remove single statements of a scenario, in the proposal that adds it or in a new one. Everything you do not name stays as it is.
For a changed statement, what you leave out stays too, with its sources. If you name sources, they replace the earlier ones when the words change, and are added to them when the words stay. Evidence from running it does not stay when the words change: record it again.`, {
    proposal: ref('proposal'), scenario: ref('scenario'), title: optional('New title'), situation: optional('New situation'),
    change: z.array(z.strictObject({
      statement: text('"outcome", "V1", "V2", and so on'), when: optional('The case'), ...statement, then: optional('What happens, in business language'),
      looks_wrong: z.string().optional().describe('Why it looks wrong. It replaces an earlier mark of yours, and empty takes that back. Leave it out to keep it'),
      only_for_product: z.string().optional().describe('If only one product behaves this way. On the outcome: if the whole scenario is only about it. Empty takes it back'),
    })).optional(),
    add: z.array(z.strictObject({ when: text('The case'), ...statement, only_for_product: optional('If only one product behaves this way') })).optional().describe('New variations. They come last'),
    remove: names('Statements that are not true or not needed, such as "V4"'),
    questions: names('New open questions'), settles_questions: z.array(z.int()).optional().describe('Numbers of open questions that this answers'),
    seen_on: optional('Version of the software that new sources belong to'),
    checked: checkedCases,
  }, (tx, event, i) => proposals.reviseStatements(tx, event, actor, i));
  change('describe_steps', `Say in what order things happen in a scenario, where each variation leaves that order, and which scenario comes next. People see it as a diagram.
Always send all of it: it replaces the earlier order. The statements stay as they are.`, {
    proposal: ref('proposal'), scenario: ref('scenario'),
    steps: z.array(z.strictObject({
      who: text('Who or what acts, in one or two words: "Shopper", "Shop", "Payment provider". Always the same name for the same one'),
      does: text('What they do, in a few words that go on from the name: "reserves the amount"'),
      to: optional('Who or what receives it, if that is someone else'),
      source: optional('Link to the line that shows it happens at this point. Only the path, if the proposal has a source_base. Required for existing behavior'),
    })).min(2).max(12).describe('The normal way to the outcome, in order. Mostly 3 to 8. Only what someone in the business would name'),
    variations: z.array(z.strictObject({
      statement: text('"V1", "V2", and so on'), at_step: z.int().min(1).describe('Number of the step where it first differs'),
      goes: z.enum(['on', 'back', 'ends']).describe('on: the next steps follow all the same. back: it starts again at an earlier step, or this one. ends: it stops there, and the next steps do not follow'),
      back_to: z.int().min(1).optional().describe('For "back": the number of that step'),
    })).optional().describe('Leave one out if it belongs to no single step'),
    leads_to: z.array(z.strictObject({ scenario: ref('scenario that comes next'), when: optional('In a few words, if it is not the normal way') })).optional()
      .describe('What happens next in the process. Not what it only depends on: that is refers_to'),
  }, (tx, event, i) => proposals.describeSteps(tx, event, actor, i));
  change('propose_retiring', 'Add to a proposal that a scenario is no longer wanted.', {
    proposal: ref('proposal'), scenario: ref('scenario'), reason: text('Why'),
  }, (tx, event, i) => proposals.proposeRetiring(tx, event, actor, i));
  change('plan_rollout', `Say who gets a change first. It is approved with the proposal. Leave it out if everyone gets the change at once.
For a change that is agreed already, this starts a new proposal to go beyond its rollout, which the same people approve.`, {
    proposal: ref('proposal'),
    steps: z.array(z.strictObject({ audience: text('ID or name of the audience, or "everyone" as the last one'), pilot: z.boolean().optional() })).optional().describe('In order'),
    ends_on: date('When the partial rollout ends').optional(), ends_when: optional('Or the result that ends it'),
    overlap: optional('If someone can be in two audiences: which version they get'),
    running_rollout: z.enum(['continues', 'ends']).optional().describe('If an earlier version is still being rolled out: whether that goes on until this change replaces it'),
    why: optional('For a change that is agreed already: why its rollout should go further'),
  }, (tx, event, i) => delivery.planRollout(tx, event, actor, i));
  change('propose_contract_change', `Add a new version of a contract to a proposal. A change that affects no module that uses it needs no proposal: record it with describe_contract.
The leads behind affected modules approve. A module counts as affected until its lead confirms that it is not.`, {
    proposal: ref('proposal'), contract: ref('contract'), version: text('Name of the new version'), promise: text('What it promises'), why: optional('Why it changes'),
    effects: z.array(z.strictObject({
      module: ref('module that uses the contract'), answer: z.enum(['affected', 'not_affected', 'cannot_tell']), reason: text('What you based the answer on'),
    })).optional(),
  }, (tx, event, i) => proposeContractChange(tx, event, actor, i));
  change('split_proposal', 'Take some scenarios out into a proposal of their own, so that one part can be agreed sooner.', {
    proposal: ref('proposal'), scenarios: z.array(z.string()).min(1).describe('Those that move'), title: text('What the new proposal proposes'),
  }, (tx, event, i) => proposals.splitProposal(tx, event, actor, i));
  change('drop_from_proposal', 'Take a scenario or a contract change out of a proposal.', { proposal: ref('proposal'), scenario: ref('scenario').optional(), contract: ref('contract').optional() },
    (tx, event, i) => proposals.dropFromProposal(tx, event, actor, i));
  change('assess_impact', `Say how a proposed change affects other scenarios. Do it when the drafts are finished: a revision makes the answers outdated.
Read the change itself, not only names and links. For each scenario ask two things: is every statement still true, and is there a new case in its situation?
Loom lists scenarios that are linked. Add any other you find: effects outside the links are easy to miss.`, {
    proposal: ref('proposal'),
    assessments: z.array(z.strictObject({
      scenario: ref('scenario'),
      answer: z.enum(['affected', 'not_affected', 'cannot_tell']).describe('Use cannot_tell for every doubt. It stays visible'),
      effect: z.enum(['statement_no_longer_true', 'new_case']).optional().describe('Required if affected'),
      reason: text('What you based the answer on'),
    })).min(1),
  }, proposals.assessImpact);
  change('submit_proposal', 'Open a proposal for approval. It can still have open questions for people to answer.', { proposal: ref('proposal') },
    (tx, event, i) => proposals.submitProposal(tx, event, actor, i.proposal));
  change('withdraw_proposal', 'Withdraw a proposal that is not agreed yet. It is kept with the reason.', { proposal: ref('proposal'), reason: text('Why') },
    (tx, event, i) => proposals.withdrawProposal(tx, event, actor, i));

  // Prove and talk
  change('record_evidence', 'Record what shows that statements of a scenario are true, or not. Record what differs as well. The level is "full" once every statement was seen in a test, run, or trace, in every module of the scenario.', {
    scenario: ref('scenario'), proposal: ref('proposal, if the evidence is for the version proposed there').optional(),
    evidence: z.array(z.strictObject({
      statement: text('"outcome", "V1", "V2", and so on'), module: optional('The module it was seen in, if the scenario has several'),
      kind: z.enum(['source', 'test', 'run', 'trace']).describe('source: read in code or a document. test: an automated test that passes. run: someone tried it. trace: what a manual step leaves behind'),
      reference: text('Link or name, so others can find it'), result: z.enum(['matches', 'differs', 'cannot_tell']),
      observed: optional('What was seen. No production data'), seen_on: text('Version of the software. Use the name given in record_module_version'),
      seen_in: optional('The process or product it was seen in, if it does not speak for all that share the scenario'),
    })).min(1),
  }, async (tx, event, i) => {
    const graph = await Graph.load(tx);
    const content = await scenarios.contentOf(tx, graph, i.scenario, i.proposal);
    await scenarios.addEvidence(tx, event, graph, content, i.evidence, true);
    const judged = (await scenarios.judge(tx, [content])).get(content.id)!;
    return { scenario: content.scenario_id, evidence_level: judged.level, not_seen_yet: [...judged.missing, ...judged.expected, ...judged.overdue].map((s) => s.key) };
  });
  change('record_module_version', `Record a new version of a module: what it implements, whether it is released, and which scenarios it affects.
Evidence belongs to a version, so it has to be renewed for every scenario that you do not name as "not_affected".`, {
    module: ref('module'), version: text('Name of the version, such as a tag or commit'), changes: optional('What changed, in a sentence'),
    released: z.boolean().optional().describe('True once it is in production, also if switched off'),
    implements: names('Scenarios whose agreed version it delivers'), removes_leftover_of: names('Retired scenarios whose code it removes'),
    effects: z.array(z.strictObject({
      scenario: ref('scenario'), answer: z.enum(['affected', 'not_affected', 'cannot_tell']), reason: text('What you based the answer on'),
    })).optional(),
  }, delivery.recordModuleVersion);
  change('record_switch', 'Record that an agreed change was switched on or off, as seen in the software. Loom never switches anything itself, and points out what goes beyond the approved rollout.', {
    proposal: ref('proposal that was agreed'), on: z.boolean(), audience: optional('ID or name of the audience. Leave it out for everyone'),
    scenarios: names('Only these scenarios of the proposal'), note: optional('Where this was seen'),
    code_removed: z.boolean().optional().describe('For a retired scenario: true if the code is gone, not only switched off'),
  }, delivery.recordSwitch);
  change('report_conflict', 'Report that the software cannot do what two scenarios say at the same time. This is not drift: the scenarios contradict each other.', {
    scenario: ref('scenario'), other: ref('other scenario'), why: text('What shows it'),
  }, scenarios.reportConflict);
  change('read_in_tickets', 'Tell Loom about tickets from the work tracker, so it can check that they match the scenarios. Send a ticket again when it changes. Nothing is changed in the tracker.', {
    tickets: z.array(z.strictObject({
      id: text('ID in the tracker'), title: text('Title'), url: optional('Link'), state: z.enum(['open', 'closed']), team: ref('team').optional(),
      refers_to: names('Scenarios it delivers or fixes, or the proposal if it changes no scenario'),
      differs: optional('If the ticket describes something else than its scenario: what'), removes_leftover: z.boolean().optional().describe('True if it removes the code of a retired scenario'),
    })).min(1),
  }, readTickets);
  change('mark_as_wrong', 'Mark a statement of a scenario that is there already: the software does this, but probably should not. The mark stays until the statement changes, or a person says it is meant to be so.', {
    scenario: ref('scenario'), statement: text('"outcome", "V1", "V2", and so on'), why: text('Why it looks wrong, and who is harmed. Say if it was seen to happen'),
  }, async (tx, event, i) => {
    const content = await scenarios.contentOf(tx, await Graph.load(tx), i.scenario);
    await scenarios.markAsWrong(tx, event, content, i.statement, i.why);
    return { scenario: content.scenario_id, statement: i.statement, marked: true };
  });
  change('record_user_need', 'Record what a stakeholder asks for, in their own words. Never identify a customer.', {
    title: text('The need in a few words'), stakeholder: ref('person or team who needs it, or who records it for customers'),
    words: text('What they said'), why: text('Why they need it'), about: ref('process, product, or scenario it concerns').optional(),
  }, needs.recordNeed);
  change('relate_need', 'Say that a user need asks for the same as another one, contradicts another need or a scenario, or is answered by a proposal that is not agreed yet.', {
    need: ref('user need'), other: ref('other user need, scenario, or proposal'), kind: z.enum(['similar', 'contradicts', 'answered_by']), why: text('Why'),
  }, (tx, event, i) => needs.relateNeed(tx, event, actor, i));
  change('ask_question', 'Ask about an open proposal, or about its version of a scenario. While the question is open, it holds up this proposal, and no other. What is in effect cannot be asked about: mark what looks wrong, record a need, or start a proposal.', {
    about: ref('proposal, or scenario in one'), proposal: ref('proposal whose version of the scenario you mean. Only a scenario that is not in effect yet can go without').optional(), question: text('The question'), to: ref('person or team who should answer').optional(),
  }, talk.askQuestion);
  change('answer_question', 'Answer an open question. It stays open until a person closes it, or a revised scenario settles it.', {
    question: z.int().describe('Number of the question'), answer: text('The answer'),
  }, talk.answerQuestion);
  change('give_opinion', 'Say what you think of a proposal, for example whether to approve it. It does not count as approval.', {
    proposal: ref('proposal'), scenario: ref('scenario in it, if the opinion is about this one only').optional(), opinion: text('The opinion and its reasons'),
  }, talk.giveOpinion);

  return server;
}

/** The agent says in the connection who it is and who it acts for. */
export function mcpHandler(pool: pg.Pool) {
  return toNodeHandler(createMcpHandler((context) => {
    const header = (name: string) => context.requestInfo?.headers.get(name)?.trim();
    // Without these, every tool answers that the agent acts for nobody.
    return buildServer(pool, { agent: header('x-loom-agent') || 'unnamed agent', actsFor: header('x-loom-for')?.toUpperCase() || 'nobody' });
  }));
}
