# MCP tools

What an agent can do in Loom. How to work with them is in the [skills](../loom/plugin/README.md). What is allowed is in the [rules](rules.md).

Answers are short, because agents pay for every word they read. `read_scenario` says once what holds for most of the evidence, such as the version and the start of the links, and names only what differs. `find_scenarios` and `read_scenario` give the rest with `in_full`. For a second reader, `read_scenario` can leave out what happens with `only_situations`. The UI always shows everything.

| Tool | Purpose |
| --- | --- |
| **Look** | |
| `get_overview` | What Loom knows, what is missing, and who the agent acts for |
| `find_items` | Find people, teams, products, processes, systems, modules, and so on, and how well they are covered |
| `find_scenarios` | Find scenarios by words, process, product, module, team, or state. With words, the ten best matches. "Proposed" lists every version in an open proposal |
| `read_item` | One item with its links |
| `read_scenario` | One scenario with its evidence and open questions |
| `read_proposal` | A proposal with its impact, problems, and approvals, or one of its scenarios in full |
| `list_attention` | What waits for the person or team the agent acts for |
| `list_points` | Everything Loom points out, by kind |
| `list_needs` | What stakeholders asked for, and what became of it |
| `list_sources` | Which files the scenarios were taken from, and which files none of them cites |
| `list_tickets` | Tickets Loom has read from the work tracker |
| **Describe the company** | |
| `describe_organization` | Domains, teams, their leads and members |
| `describe_products` | Products, their owners, how they relate, and audiences |
| `describe_systems` | Systems, modules, contracts, and the teams behind them |
| `describe_process` | A process, its owners, stakeholders, the products it serves, and known parts without a scenario |
| `describe_contract` | Versions of a contract, and which modules use each |
| `link_items` | Who is responsible for one particular thing, or a link of the company's own kind |
| `correct_item` | Correct a name or description, or end a wrong link |
| **Propose** | |
| `start_proposal` | Start a proposal, with the reason and rejected alternatives |
| `draft_scenario` | Add a scenario to a proposal, or send it again as a whole |
| `revise_statements` | Change, add, or remove single statements. The rest of the scenario stays as it is |
| `describe_steps` | Say in what order things happen, where variations leave that order, and which scenario comes next |
| `propose_retiring` | Add the retirement of a scenario to a proposal |
| `drop_from_proposal` | Take a scenario or contract change out of a proposal |
| `plan_rollout` | Who gets a change first, and what ends the rollout. For an agreed change, propose to go further |
| `propose_contract_change` | Add a new version of a contract, and what it means for the modules that use it |
| `split_proposal` | Move some scenarios into a proposal of their own |
| `submit_proposal` | Open it for approval |
| `withdraw_proposal` | Withdraw it, with the reason |
| `assess_impact` | Say which scenarios are affected, not affected, or unclear |
| **Prove, deliver, and talk** | |
| `record_evidence` | Add evidence to statements of a scenario. The answer names those that nobody has seen running yet |
| `record_module_version` | A new version of a module: what it contains, whether it is released, and what it affects |
| `record_switch` | An agreed change was switched on or off |
| `report_conflict` | Two scenarios cannot both be true |
| `read_in_tickets` | Tell Loom about tickets |
| `mark_as_wrong` | Mark something the software does, but probably should not |
| `record_user_need` | Record what a stakeholder asks for, in their words |
| `relate_need` | A need is similar to another, contradicts something, or is answered by a proposal that was there first |
| `ask_question` | Ask about an open proposal, or about its version of a scenario |
| `answer_question` | Answer a question |
| `give_opinion` | Give an opinion on a proposal |

Lists come 50 at a time, with the total. `skip` gets the next ones.

The describing tools can be repeated: an item with the same name is updated, not added twice.

`start_proposal` returns the kinds of cases to look for, and `draft_scenario` takes what was found for each in `checked`. For a small correction, `revise_statements` takes only what is different. Sources and marks of a changed statement stay unless they are named. Evidence from running it does not, because other words can mean something else. With a `source_base` on the proposal, sources are given as paths.

`describe_steps` replaces the whole order of a scenario and leaves its statements alone. Later edits keep the order, and a variation that gets another number keeps its place. The answer names the variations without a place, and the names already used for those who take part, so that "Shop" does not become "Store" in the next scenario.

An answer from an agent does not close a question. A person closes it, or the agent revises the scenario with the answer and names the question it settles.
