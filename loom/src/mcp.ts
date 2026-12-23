// The MCP server: a thin layer over the rules, for agents. It has no tool to approve anything.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import type pg from 'pg';
import { z } from 'zod';
import * as company from './company.ts';
import { act, LoomError, read, requireActor, type Actor, type Tx } from './db.ts';
import { Graph } from './graph.ts';
import * as proposals from './proposals.ts';
import * as scenarios from './scenarios.ts';
import * as talk from './talk.ts';

const instructions = `Loom holds what a company's software and people are expected to do, as scenarios that people approve.
You act for a person or a team, and everything you do is recorded with your name and theirs. You draft and propose; only people approve.

Order of work when describing something that exists: organization, products, systems and modules, processes, then scenarios with their sources.

- Refer to items by ID (SC-12) or by exact name. Look before you add: describing tools update an item that already has the same name.
- A scenario describes one business situation and its outcome in plain business language that every role understands. No class names, screens, or code.
- Write down what the software does, also where it looks wrong. Ask a question about it instead of correcting it.
- A variation is a case in the same situation with a different outcome. Look for refusals, failures, repeated attempts, and settings.
- Each behavior belongs in one scenario. Refer to another scenario instead of repeating it.
- If you are not sure, say so: ask a question, or answer "cannot_tell". Never leave a doubt out.
- Never enter production data or copy source code. Link to it.`;

const text = (about: string) => z.string().trim().min(1).describe(about);
const optional = (about: string) => text(about).optional();
const names = (about: string) => z.array(z.string().trim().min(1)).optional().describe(about);
const ref = (what: string) => text(`ID or exact name of the ${what}`);
const fictional = z.boolean().describe('True if these are invented and not real');

const statement = {
  then: text('What happens, in business language'),
  proof: optional('How this will be proven. Required for a change'),
  manual: z.boolean().optional().describe('True if people carry this out. "proof" then names the trace it leaves'),
  recheck: optional('For a manual step: how often its traces are checked again'),
  sources: z.array(z.strictObject({
    reference: text('Link to the line or document this was taken from'),
    module: optional('ID or name of the module, if the scenario has several'),
    observed: optional('A short note on what it shows. No source code'),
  })).optional().describe('Required for existing behavior'),
};

const itemKinds = ['domain', 'product', 'process', 'person', 'team', 'system', 'module', 'contract', 'scenario', 'need', 'proposal', 'decision'] as const;
const linkKinds = ['parent_of', 'member_of', 'leads', 'approves', 'delivers', 'has_stake', 'serves', 'built_on', 'sold_with',
  'consists_of', 'depends_on', 'exposes', 'uses'] as const;

export function buildServer(pool: pg.Pool, actor: Actor) {
  const server = new McpServer({ name: 'loom', version: '1.0.0' }, { instructions });

  const answer = async (run: () => Promise<unknown>) => {
    try {
      return { content: [{ type: 'text' as const, text: JSON.stringify(await run(), null, 1) }] };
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
  look('find_items', 'Find people, teams, products, processes, systems, modules, and other items.', {
    kind: z.enum(itemKinds).optional(), words: optional('All of these words appear in the name or description'),
  }, company.findItems);
  look('find_scenarios', 'Find scenarios. With words, the best matches come first. Use it before drafting, to avoid describing a behavior twice.', {
    words: optional('Any words about the situation or outcome'), process: ref('process').optional(), product: ref('product').optional(),
    module: ref('module').optional(), state: z.enum(['proposed', 'agreed', 'in_effect', 'retired', 'withdrawn']).optional(),
  }, scenarios.findScenarios);
  look('read_item', 'Read one item with its links and messages. For scenarios and proposals use their own tools.', { item: ref('item') },
    (tx, i) => company.readItem(tx, i.item));
  look('read_scenario', 'Read one scenario: the version that counts now, evidence, open questions, earlier versions, and decisions.', { scenario: ref('scenario') },
    (tx, i) => scenarios.readScenario(tx, i.scenario));
  look('read_proposal', 'Read a proposal: its scenarios next to what counts now, the impact on others, what is in the way, and who has approved.', { proposal: ref('proposal') },
    (tx, i) => proposals.readProposal(tx, i.proposal));
  look('list_attention', 'What waits for the person or team you act for: approvals, confirmations, objections, questions.', {},
    (tx) => talk.attention(tx, actor.actsFor));

  // Describe the company
  change('describe_organization', 'Describe business domains, people, and teams. Add people before or together with the teams they belong to.', {
    fictional,
    domains: z.array(z.strictObject({ name: text('Name'), description: optional('What it covers') })).optional(),
    people: z.array(z.strictObject({ name: text('Name'), description: optional('What they do') })).optional(),
    teams: z.array(z.strictObject({
      name: text('Name'), description: optional('What it is responsible for'),
      type: z.enum(['dev', 'business_ops']).describe('Dev teams build systems. Business ops teams carry out processes'),
      lead: optional('The person who approves for the team'), members: names('Other people in the team'),
    })).optional(),
  }, company.describeOrganization);
  change('describe_products', 'Describe products: what customers or the company get, not the software behind it.', {
    fictional,
    products: z.array(z.strictObject({
      name: text('Name'), description: optional('What it offers and to whom'), domain: ref('domain').optional(),
      owners: names('People who approve changes to what the product offers'),
      built_on: names('Products it relies on'), sold_with: names('Products it is offered together with'),
    })).min(1),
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
        not_covered: names('Known behavior that no scenario describes'),
      })).optional().describe('Leave out for a small system: it counts as one module'),
    })).min(1),
  }, company.describeSystems);
  change('describe_process', 'Describe one business process: work done from start to finish, across systems and people.', {
    fictional: z.boolean().describe('True if the process is invented. False if it is taken from what the software does'),
    name: text('Name'), description: optional('Where it starts, where it ends, who takes part'), domain: ref('domain').optional(),
    owners: names('Product owners, who approve its scenarios'), stakeholders: names('People or teams who depend on it'),
    carried_out_by: names('Business ops teams that do the work'), serves: names('Products it serves. None if it serves the company itself'),
    not_covered: names('Known parts of it that no scenario describes'),
  }, company.describeProcess);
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
    revisit: optional('When to look at the decision again: a date or a condition'),
    answers_needs: names('IDs of the user needs it answers'),
  }, proposals.startProposal);
  change('draft_scenario', `Add a scenario to a proposal, change one, or revise it there. Always send the whole scenario.
Leave out "scenario" for a new one. The answer lists what still stands in the way of the proposal, and for a change, which other scenarios to assess.`, {
    proposal: ref('proposal'), scenario: ref('scenario to change or revise').optional(),
    title: text('A short sentence that says what happens'),
    situation: text('Who, and in what circumstances'),
    outcome: z.strictObject(statement).describe('What is expected normally'),
    variations: z.array(z.strictObject({
      when: text('The case'), ...statement, only_for_product: optional('If only one product behaves this way'),
    })).optional().describe('Cases where the outcome differs'),
    processes: z.array(z.strictObject({ process: ref('process'), position: z.int().optional().describe('Place in the reading order') })).describe('Processes that expect it'),
    modules: z.array(z.string()).describe('Modules that deliver it'),
    teams: names('Business ops teams that carry out its manual steps'),
    refers_to: names('Scenarios it depends on'),
    questions: names('Anything unclear, or that looks unintended. It has to be settled before the scenario can be agreed'),
    settles_questions: z.array(z.int()).optional().describe('Numbers of open questions that this text answers'),
    seen_on: optional('Version of the software the sources belong to'),
  }, (tx, event, i) => proposals.draftScenario(tx, event, actor, i));
  change('propose_retiring', 'Add to a proposal that a scenario is no longer wanted.', {
    proposal: ref('proposal'), scenario: ref('scenario'), reason: text('Why'),
  }, (tx, event, i) => proposals.proposeRetiring(tx, event, actor, i));
  change('drop_from_proposal', 'Take a scenario out of a proposal.', { proposal: ref('proposal'), scenario: ref('scenario') },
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
    (tx, _event, i) => proposals.submitProposal(tx, actor, i.proposal));
  change('withdraw_proposal', 'Withdraw a proposal that is not agreed yet. It is kept with the reason.', { proposal: ref('proposal'), reason: text('Why') },
    (tx, _event, i) => proposals.withdrawProposal(tx, actor, i));

  // Prove and talk
  change('record_evidence', 'Record what shows that statements of a scenario are true, or not. Record what differs as well.', {
    scenario: ref('scenario'), proposal: ref('proposal, if the evidence is for the version proposed there').optional(),
    evidence: z.array(z.strictObject({
      statement: text('"outcome", "V1", "V2", and so on'), module: optional('The module it was seen in, if the scenario has several'),
      kind: z.enum(['source', 'test', 'run', 'trace']).describe('source: read in code or a document. test: an automated test that passes. run: someone tried it. trace: what a manual step leaves behind'),
      reference: text('Link or name, so others can find it'), result: z.enum(['matches', 'differs', 'cannot_tell']),
      observed: optional('What was seen. No production data'), seen_on: text('Version of the software'),
    })).min(1),
  }, async (tx, event, i) => {
    const graph = await Graph.load(tx);
    const { id } = graph.find(i.scenario, 'scenario');
    const [content] = i.proposal
      ? await scenarios.contents(tx, 'select * from version_now where scenario_id = $1 and proposal_id = $2 order by id desc limit 1', [id, graph.find(i.proposal, 'proposal').id])
      : await scenarios.contents(tx, 'select * from scenario_now where scenario_id = $1', [id]);
    if (!content) throw new LoomError(`${id} has no version there.`);
    await scenarios.addEvidence(tx, event, graph, content, i.evidence);
    return { scenario: id, evidence_level: (await scenarios.evidenceLevels(tx, [content])).get(content.id) };
  });
  change('record_user_need', 'Record what a stakeholder asks for, in their own words. Never identify a customer.', {
    title: text('The need in a few words'), stakeholder: ref('person or team who needs it, or who records it for customers'),
    words: text('What they said'), why: text('Why they need it'),
  }, talk.recordNeed);
  change('ask_question', 'Ask about any item. An open question about a scenario or its proposal holds up the agreement.', {
    about: ref('item'), question: text('The question'), to: ref('person or team who should answer').optional(),
  }, talk.askQuestion);
  change('answer_question', 'Answer an open question. It stays open until a person closes it, or a revised scenario settles it.', {
    question: z.int().describe('Number of the question'), answer: text('The answer'),
  }, talk.answerQuestion);
  change('give_opinion', 'Say what you think of a proposal, for example whether to approve it. It does not count as approval.', {
    proposal: ref('proposal'), opinion: text('The opinion and its reasons'),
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
