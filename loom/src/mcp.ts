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
import { listPoints, listUntried } from './watch.ts';
import { listSources } from './sources.ts';
import { listTickets, readTickets } from './work.ts';

const instructions = `Loom holds what a company's software and people are expected to do, as scenarios that people approve.
You act for a person or a team, and everything you do is recorded with your name and theirs. You draft and propose; only people approve.

Order of work when describing something that exists: organization, products, systems and modules, processes, then scenarios with their sources.

- Refer to items by ID (SC-12) or by exact name. Look before you add: describing tools update an item that already has the same name.
- A scenario describes one business situation and its outcome in plain business language that every role understands. No class names, screens, or code.
- An outcome has one meaning, says one thing, and can be proven. Two people read it the same way, it cannot be partly true, and evidence either matches it or does not. Otherwise it is vague: split it or make it exact.
- Write down what the software does, also where it looks wrong. Mark it with "looks_wrong" instead of correcting it. Such a mark does not hold up the approval; ask a question only if people have to answer it first.
- A variation is a case in the same situation with a different outcome. Look for each kind of case that "checked" asks about.
- "V1", "V2", and so on are names for tools only. In every text that people read, say the case in words.
- Each behavior belongs in one scenario. Refer to another scenario instead of repeating it.
- Evidence comes from real use of the running software, or from the work of people. Reading code is a source, not evidence, and neither is a test where something made up plays a system. Only if production cannot show it, it comes from a testing environment, and you say why.
- A change builds on what was seen today, never on what you assume. Look at the running software first.
- If you are not sure, say so: ask a question, or answer "cannot_tell". Never leave a doubt out.
- Never enter production data or copy source code. Link to it.`;

const text = (about: string) => z.string().trim().min(1).describe(about);
const optional = (about: string) => text(about).optional();
const names = (about: string) => z.array(z.string().trim().min(1)).optional().describe(about);
const ref = (what: string) => text(`ID or exact name of the ${what}`);
const fictional = z.boolean().describe('True if these are invented and not real');

const skip = z.int().min(0).optional().describe('Lists come 50 at a time, with the total. Say how many to skip to see the next ones');

const inFull = (about: string) => z.boolean().optional().describe(`${about}. Rarely needed, and long`);

const comesFrom = z.enum(['production', 'testing_environment']);
const whyNot = optional('Required for a testing environment: why it cannot come from production. The people who approve see it');

const statement = {
  then: text('What happens, in business language'),
  proofs: z.array(z.strictObject({
    what: text('What proves it: something to be seen, such as "The refund is in the payment report"'), how: text('How to get it: which report, log, or trace shows it, or which test'),
    comes_from: comesFrom.describe('Where the evidence will come from. testing_environment only in rare cases, such as a failure that nobody can wait for'),
    why_not_production: whyNot, by_people: z.boolean().optional().describe('True if it shows work done by people, and not only what the software does'),
  })).optional().describe('What has to be seen to prove it. Every statement needs one before anyone can approve it'),
  looks_wrong: optional('Only if the software should probably not do this: why, and who is harmed. State in "then" what it really does'),
  sources: z.array(z.strictObject({
    reference: text('Link to the line or document this was taken from. Only the path, if the proposal has a source_base'),
    module: optional('ID or name of the module, if the scenario has several'),
    observed: optional('A short note on what it shows. No source code'),
  })).optional().describe('Required for existing behavior'),
  leads_to: names('Scenarios that can come next in the process after this. Their situation has to say when they apply. Not what it only depends on: that is refers_to. Leave it out to keep what is there. An empty list ends it'),
};
const place = {
  position: z.int().min(1).nullable().optional().describe('Point where it leaves the normal way: 1 for the first, and the same number for all that leave there. Null if it can happen at any time. Leave it out to keep what is there'),
  ends_here: z.boolean().describe('True if the expected outcome no longer happens then. False if it still does, together with this'),
};
const onlyFor = z.array(z.string().trim().min(1)).optional().describe('If only some of the products behave this way: which');
const inProcesses = z.array(z.strictObject({
  process: ref('process'), position: z.int().optional().describe('Place in the reading order'),
  products: names('The products of the process that it applies to. Leave it out for all of them'),
}));
const reason = text('Why');
const batch = z.int().min(1).optional().describe('Same number for changes that people have to get together, such as the parts of a scenario that was split');
const answersNeeds = names('IDs of the user needs this answers');

const checkedCases = z.strictObject(Object.fromEntries(Object.entries(proposals.cases).map(([k, about]) => [k, text(about)])) as Record<keyof typeof proposals.cases, z.ZodString>).optional()
  .describe('Go through these in the code before you send the scenario. Name the statements that cover each ("V2, V4"), or say why it cannot happen. Required for existing behavior before the proposal is submitted. On a revision, leave it out if nothing changed');

const itemKinds = ['domain', 'product', 'process', 'person', 'team', 'system', 'module', 'contract', 'scenario', 'need', 'proposal', 'audience'] as const;
const linkKinds = ['parent_of', 'member_of', 'leads', 'product_owner_in', 'owns', 'delivers', 'has_stake', 'serves', 'sold_with', 'depends_on', 'uses'] as const;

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
      (input: unknown) => answer(() => read(pool, actor.actsFor, async (tx) => {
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
    words: optional('Any words about the situation or outcome, or an ID'), process: ref('process, with those inside it').optional(), product: ref('product').optional(),
    module: ref('module').optional(), state: z.enum(['proposed', 'agreed', 'partly_in_effect', 'in_effect', 'switched_off', 'retired', 'withdrawn']).optional(),
    team: ref('team that delivers or carries it out, with those inside it').optional(),
    looks_wrong: z.boolean().optional().describe('True for only those with a statement that looks wrong'), skip,
    in_full: inFull('Also why each statement looks wrong, and the names of processes and modules'),
  }, async (tx, { in_full, ...filter }) => {
    const { total, found } = await scenarios.findScenarios(tx, { ...filter, ...(filter.words && { limit: BEST }) });
    return { total, found: in_full ? found : found.map(shortRow) };
  });
  look('read_item', 'Read one item with its links and messages. For scenarios and proposals use their own tools.', { item: ref('item') },
    (tx, i) => company.readItem(tx, i.item));
  look('read_scenario', 'Read one scenario: the version that counts now, its sources and evidence, earlier versions, and what was decided about it.', {
    scenario: ref('scenario'), in_full: inFull('Also the content of earlier versions, and who recorded each source and evidence and when'),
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
  look('list_points', `Everything Loom points out: drift, conflicts, changes that only some people get, tickets that do not match, needs without an answer, and more.
It blocks nothing. The answer counts each kind; name one to see only that.`, {
    concerns: ref('person or team who can do something about it').optional(), kind: optional('One of the kinds in the answer'), skip,
  }, listPoints);
  look('list_untried', `What to look at first in the running software: every statement in effect that nobody has seen to happen yet, only read in the code.
Those about quantities come first, because reading the code gets them wrong most easily. Then come those that look wrong.`, {
    process: ref('process, with those inside it').optional(), product: ref('product').optional(), module: ref('module').optional(), system: ref('system').optional(), team: ref('team, with those inside it').optional(), skip,
  }, listUntried);
  look('list_needs', 'What teams and customers asked for, and what became of it: unanswered, proposed, agreed, in effect, or declined and why.', {
    state: z.enum(['unanswered', 'answered']).optional(), concerns: ref('person or team').optional(), skip,
  }, needs.listNeeds);
  look('list_sources', `Which files the scenarios were taken from, and which scenarios cite each.
To find what is not described yet, give the paths of all files that matter: the answer names those that no scenario cites.`, {
    module: ref('module').optional(), words: optional('Part of the path or link'),
    which_are_missing: z.array(text('Path in the repository')).min(1).optional().describe('Paths to look up. The answer is only those that no scenario cites'), skip,
  }, listSources);
  look('list_tickets', 'Tickets Loom has read from the work tracker, and what they refer to.', { state: z.enum(['open', 'closed']).optional(), skip }, listTickets);

  // Describe the company
  change('describe_organization', 'Describe business domains, people, and teams. A domain is a business unit: a group of products, such as "Passenger cars" or "Financing" of a car maker. A company that sells one thing has one. It is never an area of the software or of the work, such as "Payments". Add people before or together with the teams they belong to.', {
    fictional,
    domains: z.array(z.strictObject({ name: text('Name'), description: optional('What it sells, and to whom') })).optional(),
    people: z.array(z.strictObject({ name: text('Name'), description: optional('What they do') })).optional(),
    roles: z.array(z.strictObject({ name: text('Name'), approves_for: z.enum(['owns', 'delivers']).optional().describe('What people with this role approve: what their team owns, or what it delivers') })).optional()
      .describe('Only if "Product owner", "Team lead", and "Member" are not enough'),
    teams: z.array(z.strictObject({
      name: text('Name'), description: optional('What it is responsible for'),
      type: z.enum(['dev', 'business_ops']).optional().describe('Dev teams build systems. Business ops teams carry out processes. A team that only owns products or processes has none'),
      part_of: ref('team it is a part of').optional(),
      lead: optional('The person who approves for what the team delivers'), product_owners: names('People who approve for the products and processes the team owns'), members: names('Other people in the team'),
      others: z.array(z.strictObject({ person: text('Name'), role: text('One of the roles') })).optional().describe('People with a role of your own'),
    })).optional(),
  }, (tx, _event, i) => company.describeOrganization(tx, i));
  change('describe_products', 'Describe products: what the company sells, such as a car model or a leasing plan, not the software behind it and not a part of it. Also audiences: users of a product who get a change before the others. Everyone is there already.', {
    fictional,
    products: z.array(z.strictObject({
      name: text('Name'), description: optional('What it offers and to whom'), domain: ref('domain. Required for a new product').optional(),
      owners: names('The team that owns it. Its product owners approve changes to what the product offers'),
      sold_with: names('Products that this one is only sold together with, such as the car for a service plan'),
    })).optional(),
    audiences: z.array(z.strictObject({ product: ref('product'), name: text('Name'), description: optional('Who belongs to it') })).optional(),
  }, (tx, _event, i) => company.describeProducts(tx, i));
  change('describe_systems', 'Describe systems and their modules, the teams behind them, and how modules depend on each other.', {
    systems: z.array(z.strictObject({
      name: text('Name'), description: optional('What it does'), team: optional('The dev team responsible for it'),
      version: optional('Version of the software you describe, such as a tag. What modules need is recorded for it. Required with depends_on or uses, unless there is a version already'),
      in_production: z.boolean().optional().describe('True if this version is in production'),
      modules: z.array(z.strictObject({
        name: text('Name'), description: optional('What it covers, and where its code is'),
        team: optional('Only if it differs from the team of the system'),
        depends_on: names('Modules it needs'),
        exposes: z.array(z.strictObject({ name: text('Name'), kind: z.enum(['api', 'event']), description: optional('What it promises') })).optional().describe('APIs and events it offers to other modules'),
        uses: names('Contracts of other modules it uses'),
        not_covered: names('Known behavior that no scenario describes. Added to earlier notes. correct_item removes one'),
      })).optional().describe('Leave out for a small system: it counts as one module'),
    })).min(1),
  }, (tx, _event, i) => company.describeSystems(tx, i));
  change('describe_process', 'Describe one business process: work done from start to finish, across systems and people. Most processes serve several products: describe such a process once, and name them all.', {
    fictional: z.boolean().describe('True if the process is invented. False if it is taken from what the software does'),
    name: text('Name'), description: optional('Where it starts, where it ends, who takes part'),
    part_of: ref('larger process it is a part of').optional(), position: z.int().optional().describe('Place in that process'),
    owners: names('The team that owns it. Its product owners approve the scenarios. Without one, the larger process counts'), stakeholders: names('Teams that depend on it'),
    carried_out_by: names('Business ops teams that do the work'), serves: names('Products it serves. They also say in which domains it is. For work inside the company, describe an internal product first, such as "Bookkeeping" in the domain "Internal services"'),
    not_covered: names('Known parts of it that no scenario describes. Added to earlier notes. correct_item removes one'),
  }, (tx, _event, i) => company.describeProcess(tx, i));
  change('describe_contract', 'Say which versions of a contract exist side by side, what each promises, and which modules use it. A contract is named first with describe_systems.', {
    contract: ref('contract'),
    versions: z.array(z.strictObject({
      number: z.int().min(1).optional().describe('Number of the version. A new one gets the next number'), promise: optional('What it promises. Required for a new version'),
      added_in: optional('Version of the module that offers it first'), used_by: names('Modules whose latest version uses it'),
      no_longer_used_by: names('Modules whose latest version does not use it any more'), dropped_in: optional('Version of the module that no longer offers it. Only possible when nobody uses it'),
    })).min(1),
  }, (tx, _event, i) => describeContract(tx, i));
  change('link_items', 'Say that a team is responsible for one particular thing, or has a stake in a process. Other links are made by the describing tools.', {
    from: ref('team'), to: ref('product, process, or module'), kind: z.enum(['owns', 'delivers', 'has_stake']).describe('owns: a product or process. delivers: a module, or a process that people carry out. has_stake: depends on a process'),
    ends: z.boolean().optional().describe('True to end it'),
  }, (tx, _event, i) => company.linkItems(tx, i));
  change('correct_item', 'Correct a name or description, end a wrong link, or remove a "not covered" note. Not for scenarios: those change through proposals.', {
    item: ref('item'), name: optional('New name'), description: z.string().optional().describe('New description'),
    end_links: z.array(z.strictObject({ kind: z.enum(linkKinds), other: ref('item at the other end') })).optional(),
    now_covered: names('"Not covered" notes to remove, word for word'),
  }, (tx, _event, i) => company.correctItem(tx, i));

  // Propose
  change('start_proposal', `Start a proposal. It is agreed as a whole, so keep together only what belongs together. Then add changes and submit it. Until then, only the person you act for sees it.`, {
    title: text('What it proposes, in a few words'),
    kind: z.enum(['existing', 'change']).describe('existing: this is how it works today. change: this is how it should work. A single scenario can differ'),
    why: text('The reason, for product owners and stakeholders: what it means for customers, staff, or the business. No code, file names, or links to code: those are sources of the statements. It becomes part of the decision'),
    rejected_alternatives: optional('What else was considered, and why not'),
    accepted_drawbacks: optional('Known downsides of the change that the people who approve accept, in business language. Leave it out if there are none'),
    source_base: optional('Start of the links to the software at one version, such as "https://github.com/o/r/blob/v1/". Sources can then be given as a path: "app/order.rb#L5"'),
  }, (tx, event, i) => proposals.startProposal(tx, event, actor, i));
  change('revise_proposal', 'Change what a proposal says about itself: its title, the reason, the alternatives, or the drawbacks. It also settles questions about the whole proposal.', {
    proposal: ref('proposal'), title: optional('New title'), why: optional('New reason, in business language and without code'), rejected_alternatives: optional('What else was considered, and why not'), accepted_drawbacks: optional('Known downsides of the change that the people who approve accept, in business language'), source_base: optional('New start of the links'),
    settles_questions: z.array(z.int()).optional().describe('Numbers of open questions that this answers'),
  }, (tx, event, i) => proposals.reviseProposal(tx, event, actor, i));
  change('draft_scenario', `Add a scenario to a proposal, change one, or revise it there. Always send the whole scenario. For single statements, use revise_statements.
Leave out "scenario" for a new one. The answer lists what still stands in the way of the proposal, for a change, which other scenarios to assess, and for a new scenario, the closest ones: read them and refer to one instead of repeating it.`, {
    proposal: ref('proposal'), scenario: ref('scenario to change or revise').optional(),
    kind: z.enum(['existing', 'change']).optional().describe('Only if it differs from the kind of the proposal'),
    title: text('A short sentence that says what happens'),
    situation: text('Who, and in what circumstances'),
    outcome: z.strictObject(statement).describe('What is expected normally'),
    variations: z.array(z.strictObject({ when: text('The case'), ...statement, ...place, only_for_products: onlyFor })).optional().describe('Cases where the outcome differs. They get the numbers V1, V2, and so on, as you send them'),
    processes: inProcesses.describe('Processes that expect it'),
    modules: z.array(z.string()).describe('Modules that deliver it'),
    refers_to: names('Scenarios it depends on'),
    reason: optional('Why this scenario, if the reason of the proposal does not say it'), batch, answers_needs: answersNeeds,
    questions: names('Anything unclear, or that looks unintended. It has to be settled before the scenario can be agreed. On a revision, name only new ones: earlier questions stay'),
    settles_questions: z.array(z.int()).optional().describe('Numbers of open questions that this text answers'),
    seen_on: optional('Version of the software the sources belong to'),
    checked: checkedCases,
  }, (tx, event, i) => proposals.draftScenario(tx, event, actor, i));
  change('revise_statements', `Change, add, or remove single statements of a scenario, in the proposal that adds it or in a new one. Everything you do not name stays as it is.
For a changed statement, what you leave out stays too, with its sources. If you name sources, they replace the earlier ones when the words change, and are added to them when the words stay. Evidence from running it does not stay when the words change: record it again.`, {
    proposal: ref('proposal'), scenario: ref('scenario'), title: optional('New title'), situation: optional('New situation'),
    change: z.array(z.strictObject({
      statement: text('"outcome", "V1", "V2", and so on'), when: optional('The case'), ...statement, then: optional('What happens, in business language'), ...place, ends_here: place.ends_here.optional(),
      looks_wrong: z.string().optional().describe('Why it looks wrong. It replaces an earlier mark of yours, and empty takes that back. Leave it out to keep it'),
      only_for_products: z.array(z.string().trim().min(1)).optional().describe('If only some of the products behave this way: which. An empty list takes it back'),
    })).optional(),
    add: z.array(z.strictObject({ when: text('The case'), ...statement, ...place, only_for_products: onlyFor })).optional().describe('New variations. They get the next free numbers'),
    remove: names('Statements that are not true or not needed, such as "V4"'),
    processes: inProcesses.optional().describe('Processes that expect it, if that changes. Always all of them'), modules: names('Modules that deliver it, if that changes. Always all of them'),
    refers_to: names('Scenarios it depends on, if that changes. Always all of them'), answers_needs: answersNeeds,
    questions: names('New open questions'), settles_questions: z.array(z.int()).optional().describe('Numbers of open questions that this answers'),
    seen_on: optional('Version of the software that new sources belong to'),
    checked: checkedCases,
  }, (tx, event, i) => proposals.reviseStatements(tx, event, actor, i));
  change('propose_retiring', 'Add to a proposal that a scenario is no longer wanted.', {
    proposal: ref('proposal'), scenario: ref('scenario'), reason, batch, answers_needs: answersNeeds,
  }, (tx, event, i) => proposals.proposeRetiring(tx, event, actor, i));
  change('propose_joining', 'Add to a proposal that one more process, or more products of a process, expect a scenario as it is. Its text stays, so only the owners of what joins approve, and the teams that have work with it.', {
    proposal: ref('proposal'), scenario: ref('scenario'), process: ref('process that joins, or whose products do'), products: names('Only these products of the process. Leave it out for all'),
    position: z.int().optional().describe('Place in the reading order'), behavior: z.enum(['existing', 'changed']).optional().describe('existing: the software does this there today, so it is in effect once agreed. changed: it still has to be delivered there. Only if it differs from the kind of the proposal'), reason, batch, answers_needs: answersNeeds,
  }, (tx, event, i) => proposals.proposeJoining(tx, event, actor, i));
  change('propose_leaving', 'Add to a proposal that a process, or some of its products, no longer expect a scenario. It stays as it is for the others.', {
    proposal: ref('proposal'), scenario: ref('scenario'), process: ref('process'), products: names('Only these products of the process. Leave it out for all'),
    behavior: z.enum(['existing', 'changed']).optional().describe('existing: it never applied there, and the description was wrong. changed: it still has to be switched off there. Only if it differs from the kind of the proposal'), reason, batch, answers_needs: answersNeeds,
  }, (tx, event, i) => proposals.proposeLeaving(tx, event, actor, i));
  change('propose_moving', 'Add to a proposal that other modules will deliver a scenario, which stays as it is. Only the leads of the old and new modules approve.', {
    proposal: ref('proposal'), scenario: ref('scenario'), modules: z.array(z.string().trim().min(1)).min(1).describe('All modules that deliver it from then on'), reason, batch,
  }, (tx, event, i) => proposals.proposeMoving(tx, event, actor, i));
  change('propose_withdrawing', 'Add to a new proposal that an agreed change is given up, as far as not everyone has got it. The product owners who agreed to it have to approve. What everyone has got stays: going back on that is a new change.', {
    proposal: ref('proposal, with nothing else in it'), withdraws: ref('agreed proposal to give up'), reason,
  }, (tx, event, i) => proposals.proposeWithdrawing(tx, event, actor, i));
  change('propose_contract_change', `Add a new version of a contract to a proposal. A change that affects no module that uses it needs no proposal: record it with describe_contract.
The leads behind affected modules approve. A module counts as affected until its lead confirms that it is not.`, {
    proposal: ref('proposal'), contract: ref('contract'), promise: text('What the new version promises'), why: optional('Why it changes'),
    effects: z.array(z.strictObject({
      module: ref('module that uses the contract'), answer: z.enum(['affected', 'not_affected', 'cannot_tell']), reason: text('What you based the answer on'),
    })).optional(),
  }, (tx, event, i) => proposeContractChange(tx, event, actor, i));
  change('split_proposal', 'Take some scenarios out into a proposal of their own, so that one part can be agreed sooner. Objections and requests to approve hold for both parts.', {
    proposal: ref('proposal'), scenarios: z.array(z.string()).min(1).describe('Those that move'), title: text('What the new proposal proposes'),
  }, (tx, event, i) => proposals.splitProposal(tx, event, actor, i));
  change('drop_from_proposal', 'Take a scenario or a contract change out of a proposal.', { proposal: ref('proposal'), scenario: ref('scenario').optional(), contract: ref('contract').optional() },
    (tx, event, i) => proposals.dropFromProposal(tx, event, actor, i));
  change('search_impact', `Search for scenarios that a proposed change could affect without any link to it, in every process, product, and module. Loom keeps the search, and approvers see it.
Say what people will notice, and what the change takes from others: things they share, such as stock, machines, money, or rights; the order and time of things; what is read later; messages; defaults.`, {
    proposal: ref('proposal'), effects: z.array(text('One effect in a sentence, in the words of the business, such as "A machine is taken longer by one order"')).min(1).max(20),
  }, (tx, _event, i) => proposals.searchImpact(tx, i));
  change('assess_impact', `Say how a proposed change affects other scenarios. Do it when the drafts are finished: a revision makes the answers outdated.
Read the change itself, not only names and links. For each scenario ask two things: is every statement still true, and is there a new case in its situation?
Loom lists scenarios that are closely linked, and wants an answer for each. Of loosely linked ones it gives only the names: read them, and answer for those that the change could concern.
An affected scenario can also have no link at all, in another process, product, or module. Look for it with search_impact, and answer for it here.`, {
    proposal: ref('proposal'),
    assessments: z.array(z.strictObject({
      scenario: ref('scenario'),
      answer: z.enum(['affected', 'not_affected', 'cannot_tell']).describe('Use cannot_tell for every doubt. It stays visible'),
      reason: text('What you based the answer on. If affected: which statement is no longer true, or what the new case is'),
    })).min(1),
  }, (tx, _event, i) => proposals.assessImpact(tx, i));
  change('submit_proposal', 'Open a proposal for approval. It can still have open questions for people to answer.', { proposal: ref('proposal') },
    (tx, event, i) => proposals.submitProposal(tx, event, actor, i.proposal));
  change('withdraw_proposal', 'Withdraw a proposal that is not agreed yet. It is kept with the reason.', { proposal: ref('proposal'), reason: text('Why') },
    (tx, event, i) => proposals.withdrawProposal(tx, event, actor, i));

  change('delete_draft', 'Delete a proposal that was never submitted, with everything in it.', { proposal: ref('proposal') },
    (tx, _event, i) => proposals.deleteProposal(tx, actor, i));

  // Prove and talk
  change('record_evidence', `Record what was seen in real use of the running software, or in the work of people, for a proof of a statement. Record what differs as well.
A scenario is "proven" once it is in effect, every proof was seen, and every process, product, and module of it had a part in that. The latest observation counts, and production goes before a testing environment. No evidence is what was only read in the code (use record_source), and what a mock, a fake, or anything else made up for a test answered in place of a system.`, {
    scenario: ref('scenario'), proposal: ref('proposal, if the evidence is for the version proposed there').optional(),
    evidence: z.array(z.strictObject({
      statement: text('"outcome", "V1", "V2", and so on'), proof: z.int().min(1).optional().describe('Which of its proofs, from 1, if it has several'),
      comes_from: comesFrom.describe('Where it really came from. In a testing environment, the real software of the company ran too, but not for real users, or somebody caused an error or changed data for it'),
      why_not_production: optional('For a testing environment: why it does not come from production. Leave it out if the proof says so already'),
      result: z.enum(['matches', 'differs']), reference: text('Where it was seen, so exactly that others can look at the same: the report or log and its time, or the link to the test in its exact version'), observed: optional('What happened. Required if it differs. No production data'),
      seen_at: z.iso.datetime({ offset: true }).optional().describe('When it was seen, if not just now'),
      module: optional('The module it was seen in, if the scenario has several'), seen_on: optional('Version of that module, as named in record_module_version. Leave it out only for work done by people'),
      processes: names('The processes it was seen in, if the scenario has several'), products: names('The products it was seen for, if it applies to several'), audience: ref('audience, if it was not seen for everyone').optional(),
      conflicts_with: ref('other scenario, if the software differs because it does what that one says. The two contradict each other').optional(),
    })).min(1),
  }, (tx, event, i) => scenarios.recordEvidence(tx, event, i));
  change('record_source', 'Add places in the code or a document that show a statement which is there already. If they show something else, ask a question or propose a correction instead. A source is no evidence.', {
    scenario: ref('scenario'), proposal: ref('proposal, if it is about the version proposed there').optional(),
    sources: z.array(z.strictObject({
      statement: text('"outcome", "V1", "V2", and so on'), module: optional('The module, if the scenario has several'), reference: text('Link to the line or document, at a fixed version'),
      observed: optional('What it shows. No source code'), seen_on: optional('Version of the module, as named in record_module_version. Another name is kept as text. Leave it out for a document'),
    })).min(1),
  }, async (tx, _event, i) => {
    const graph = await Graph.load(tx);
    const content = await scenarios.contentOf(tx, graph, i.scenario, i.proposal);
    await scenarios.addSources(tx, graph, content, i.sources);
    return { scenario: content.scenario_id, ...scenarios.showLevel((await scenarios.judge(tx, [content])).get(content.id)!) };
  });
  change('record_module_version', `Record a new version of a module: what it implements, and whether it is released.
Evidence stays, and says in which version it was seen.`, {
    module: ref('module'), version: text('Name of the version, such as a tag or commit'), changes: optional('What changed, in a sentence'),
    released: z.boolean().optional().describe('True once it is in production, also if switched off'), out_of_production: z.boolean().optional().describe('True once it is no longer in production'),
    implements: names('Scenarios whose agreed change it delivers. For a retired scenario: its code is gone'),
  }, (tx, _event, i) => delivery.recordModuleVersion(tx, i));
  change('record_switch', 'Record that people now get an agreed change, or no longer get it, as seen in production. Only agents tell Loom this, people cannot enter it. Loom never switches or blocks anything itself, and points out what only some have.', {
    proposal: ref('proposal that was agreed'), on: z.boolean(), audience: optional('ID or name of the audience, as "Product / Users". Leave it out for everyone'),
    scenarios: names('Only these scenarios of the proposal'), note: optional('Where this was seen'),
  }, delivery.recordSwitch);
  change('read_in_tickets', 'Tell Loom about tickets from the work tracker, so it can check that they match the scenarios. Send a ticket again when it changes. Nothing is changed in the tracker.', {
    tickets: z.array(z.strictObject({
      id: text('ID in the tracker'), title: text('Title'), url: optional('Link'), state: z.enum(['open', 'closed']), team: ref('team').optional(),
      refers_to: names('Scenarios it delivers or fixes, or the proposal if it changes no scenario'),
      differs: optional('If the ticket describes something else than its scenario: what'),
    })).min(1),
  }, (tx, _event, i) => readTickets(tx, i));
  change('mark_as_wrong', 'Mark a statement of a scenario that is there already: the software does this, but probably should not. The mark stays until the statement changes, or a person says it is meant to be so.', {
    scenario: ref('scenario'), statement: text('"outcome", "V1", "V2", and so on'), why: text('Why it looks wrong, and who is harmed. Say if it was seen to happen'),
  }, async (tx, _event, i) => {
    const content = await scenarios.contentOf(tx, await Graph.load(tx), i.scenario);
    await scenarios.markAsWrong(tx, content, i.statement, i.why);
    return { scenario: content.scenario_id, statement: i.statement, marked: true };
  });
  change('record_user_need', 'Record what a team or a customer asks for, in their own words. Never identify a customer.', {
    title: text('The need in a few words'), team: ref('team that needs it. Leave it out for a customer').optional(),
    words: text('What they said'), why: text('Why they need it'), processes: z.array(ref('process')).min(1).describe('The processes it is about. Their product owners answer it'),
  }, (tx, event, i) => needs.recordNeed(tx, event, actor, i));
  change('relate_need', 'Say that a user need asks for the same as another one, contradicts another need or a scenario, or is answered by a proposal that is not agreed yet.', {
    need: ref('user need'), other: ref('other user need, scenario, or proposal'), kind: z.enum(['similar', 'contradicts', 'answered_by']),
    scenario: ref('scenario in that proposal, for "answered_by". Leave it out if everything in it is needed').optional(), why: reason,
  }, (tx, event, i) => needs.relateNeed(tx, event, actor, i));
  change('ask_question', 'Ask about an open proposal, or about its version of a scenario. While the question is open, it holds up this proposal, and no other. What is in effect cannot be asked about: mark what looks wrong, record a need, or start a proposal.', {
    about: ref('proposal, or scenario in one'), proposal: ref('proposal whose version of the scenario you mean. Only a scenario that is not in effect yet can go without').optional(), question: text('The question'), to: ref('person or team who should answer').optional(),
  }, talk.askQuestion);
  change('answer_question', 'Answer an open question. It stays open until the author settles it with a revision, or someone who approves dismisses it.', {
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
