# MCP tools

What an agent can do in Loom. How to work with them is in the [skills](../loom/plugin/README.md). What is allowed is in the [rules](rules.md).

Answers are short, because agents pay for every word they read. `read_scenario` says once what holds for most of the sources and evidence, such as the version and the start of the links, and names only what differs. `find_scenarios` and `read_scenario` give the rest with `in_full`. For a second reader, `read_scenario` can leave out what happens with `only_situations`. The UI always shows everything.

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
| `list_untried` | What to try first: statements in effect that nobody has seen yet. Quantities come first, then what looks wrong |
| `list_needs` | What teams and customers asked for, and what became of it |
| `list_sources` | Which files the scenarios were taken from, and which files none of them cites |
| `list_tickets` | Tickets Loom has read from the work tracker |
| **Describe the company** | |
| `describe_organization` | Domains, people, roles, and teams, with their product owners, leads, and members |
| `describe_products` | Products, the teams that own them, what is sold together, and audiences |
| `describe_systems` | Systems, modules, contracts, and the teams behind them, for a version of the software |
| `describe_process` | A process, the larger one it is in, the team that owns it, stakeholders, the products it serves, and known parts without a scenario |
| `describe_contract` | Versions of a contract, and which modules use each |
| `link_items` | A team owns or delivers one particular thing, or has a stake in a process |
| `correct_item` | Correct a name or description, or end a wrong link |
| **Propose** | |
| `start_proposal` | Start a proposal, with the reason, rejected alternatives, and accepted drawbacks |
| `revise_proposal` | Correct its title, reason, alternatives, or drawbacks |
| `draft_scenario` | Add a scenario to a proposal, or send it again as a whole |
| `revise_statements` | Change, add, or remove single statements. The rest of the scenario stays as it is |
| `propose_retiring` | Add the retirement of a scenario to a proposal |
| `propose_joining` | One more process, or more of its products, expect a scenario as it is. Says whether the software does it there today |
| `propose_leaving` | A process, or some of its products, no longer expect it |
| `propose_moving` | Other modules deliver a scenario, which stays as it is |
| `propose_withdrawing` | Give up an agreed change, as far as not everyone has it |
| `drop_from_proposal` | Take a scenario or contract change out of a proposal |
| `propose_contract_change` | Add a new version of a contract, and what it means for the modules that use it |
| `split_proposal` | Move some scenarios into a proposal of their own |
| `submit_proposal` | Open it for approval |
| `withdraw_proposal` | Withdraw it, with the reason |
| `delete_draft` | Delete a proposal that was never submitted |
| `search_impact` | Search for scenarios that a change could affect without a link to it. Loom keeps the search for the approvers |
| `assess_impact` | Say which scenarios are affected, not affected, or unclear |
| **Prove, deliver, and talk** | |
| `record_evidence` | What was seen for a proof: in which processes, products, and module version, and for whom. `comes_from` says whether it was production or a testing environment, and then `why_not_production` says why, unless the proof does already. It can name a scenario that contradicts this one |
| `record_source` | More places in the code or a document that show a statement, such as those of a second reader. It is no evidence |
| `record_module_version` | A new version of a module: what it implements, and whether it is released |
| `record_switch` | An agreed change was switched on or off, for everyone or for one audience |
| `read_in_tickets` | Tell Loom about tickets |
| `mark_as_wrong` | Mark something the software does, but probably should not |
| `record_user_need` | Record what a team or customer asks for, in their words, and the processes it is about |
| `relate_need` | A need is similar to another, contradicts something, or is answered by a proposal that was there first |
| `ask_question` | Ask about an open proposal, or about its version of a scenario |
| `answer_question` | Answer a question |
| `give_opinion` | Give an opinion on a proposal |

Lists come 50 at a time, with the total. `skip` gets the next ones.

The describing tools can be repeated: an item with the same name is updated, not added twice.

`start_proposal` returns the kinds of cases to look for, and `draft_scenario` takes what was found for each in `checked`. For a small correction, `revise_statements` takes only what is different. Sources and marks of a changed statement stay unless they are named. Evidence from running it does not, because other words can mean something else. With a `source_base` on the proposal, sources are given as paths.

In `draft_scenario` and `revise_statements`, every variation says with `ends_here` whether the scenario ends there, and with `position` at which point it leaves the normal way. The outcome or a variation names the scenarios that can come next in `leads_to`. The answer lists the variations without a point, as those that can happen at any time, so that a forgotten one is noticed.

An answer from an agent does not close a question. A person closes it, or the agent revises the scenario with the answer and names the question it settles.
