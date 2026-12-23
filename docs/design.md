# Design

Step 1 of the [build plan](plan.md): the data model and the MCP tools. The terms come from the [concept](https://github.com/ant2012/sdlc-loom/blob/concept-v1/docs/concept.md).

## Data model

```mermaid
erDiagram
    ITEM ||--o{ LINK : "from, to"
    ITEM ||--o{ MESSAGE : "is about"
    SCENARIO ||--|{ VERSION : has
    PROPOSAL ||--|{ PROPOSAL_ITEM : contains
    SCENARIO ||--o{ PROPOSAL_ITEM : "is changed by"
    PROPOSAL ||--o{ VERSION : drafts
    VERSION }o--|{ STATEMENT : states
    VERSION }o--o{ ITEM : "process, module, team, other scenario"
    STATEMENT ||--o{ EVIDENCE : "is supported by"
    PROPOSAL ||--o{ IMPACT : "is assessed for"
    SCENARIO ||--o{ IMPACT : "may be affected"
    PROPOSAL ||--o{ APPROVAL : gets
    PROPOSAL ||--o| DECISION : "ends in"
    EVENT ||--o{ ITEM : "records who and for whom"
```

| Object | What it holds |
| --- | --- |
| Item | Anything that can be linked or discussed: domain, product, process, person, team, system, module, contract, scenario, user need, proposal, decision. It has a readable ID such as `SC-12`. |
| Link | A relationship between two items, with its kind. An ended link is kept. |
| Version | The content of a scenario at one moment: situation, statements, processes, modules, business ops teams, and the scenarios it refers to. |
| Statement | One thing that can be proven: the expected outcome or one variation. It says when, then, how it is proven, and whether it is a manual step. |
| Evidence | A reference that supports or contradicts a statement, the module, and the software version it was seen on. |
| Proposal | Adds, changes, or retires scenarios. It is a proposal for existing behavior or for a change, never both. |
| Impact | For one proposal and one scenario: affected, not affected, or cannot tell, with the reason. |
| Approval | A person's approval of, or objection to, one revision of a proposal. |
| Decision | What was chosen, why, what was rejected, and when to revisit it. |
| Message | A question, answer, or opinion. |
| Event | One action: who did it, for whom, and when. Every row above points to the event that created it. |

### Links

| Kind | From | To |
| --- | --- | --- |
| parent of | domain | product, process |
| member of, leads | person | team |
| approves | person, team | product, process, system, module, scenario |
| delivers | team | process, system, module, scenario |
| has a stake | person, team | process |
| serves | process | product |
| built on, sold with | product | product |
| consists of | system | module |
| depends on | module | module |
| exposes, uses | module | contract |

A scenario's own links are part of its version, not of this table. They change only through a proposal, so the history shows what was linked when.

### History

Versions, statements, evidence, impact, approvals, decisions, messages, and events are only added. The database refuses to change or delete them. The state of a version is a list of states, and the last one counts.

## Rules

### Proposal

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Open: submitted
    Open --> Open: revised, approvals start again
    Open --> Agreed: last approval, nothing in the way
    Draft --> Withdrawn
    Open --> Withdrawn
```

- **Existing behavior** comes into effect when it is agreed. **A change** is agreed first, and comes into effect when a person records that it did.
- Every edit creates a new revision. An approval counts only for the revision the person read.
- When a proposal is agreed, other open proposals for the same scenarios get a new revision, so they have to be approved again.

### Who approves

| Case | Approve |
| --- | --- |
| Normally | Everyone who approves the processes, the products they serve, or the scenario itself. Leads of the teams that deliver the modules, and of the business ops teams named in the scenario |
| Only variations of certain products change | The same, but only the owners of those products |
| Only the modules change | Leads of the teams that deliver the old and new modules |

A module without a team belongs to the team of its system. All others who own, deliver, or have a stake are shown as notified.

### What stops an agreement

| Problem | Can a person set it aside? |
| --- | --- |
| An approval is missing, or there is an objection | no |
| Nobody can approve something the scenario depends on | no |
| A question about a scenario in the proposal is open | no, but it can be closed as "does not matter" |
| No process or no module | no |
| A manual step that no team carries out | no |
| A change does not say how a statement will be proven | no |
| A scenario that refers to a changed one is not cleared, see below | no |
| A possible overlap with another scenario | yes |

A scenario without variations is only pointed out.

Loom finds a possible overlap by comparing the wording. That catches near copies, but not the same behavior in other words. The agent therefore has to search before it drafts. The limit is set just above the most alike pair of the 15 [existing scenarios](../scenarios/returns-and-refunds/README.md), which do not overlap.

### Impact

Loom lists the scenarios to look at. The agent reads the change and assesses them. File links are not used, because the [impact test](../scenarios/returns-and-refunds/impact-test.md) showed that they flag nearly everything and still miss changes.

| Found because | Until it is cleared |
| --- | --- |
| It refers to a scenario in the proposal | The proposal cannot be agreed |
| It shares a module with one | It is only shown |
| The agent named it | It is only shown, unless the agent says it is affected |

- **Affected** means the scenario has to join the proposal. The agent says how: a statement is no longer true, or there is a new case.
- **Not affected** is a suggestion until everyone who would approve that scenario confirms it. It stays marked as having no evidence.
- **Cannot tell** is stored and shown like the other answers. So is "not assessed yet". Neither can be mistaken for "not affected".
- Proposals for existing behavior have no impact, because nothing changes.

### Evidence

| Level | Meaning |
| --- | --- |
| None | A statement has no evidence |
| From source | Every statement has a reference to the code or document it was taken from |
| Full | Every statement was seen to happen in a test, a run, or a trace, and every module of the scenario is covered |
| Contradicted | The latest evidence for a statement does not match |

A source shows what the code says, not that it happens. That is why it is a level of its own. "Cannot tell" is a possible result here too, and does not count as a match.

### Agents

- An agent always acts for a person or a team. Every event records both.
- An agent cannot approve, object, confirm, set aside, or put into effect. It has no tools for these, and the rules refuse them.
- An agent can withdraw only proposals made for the same person or team.
- Loom refuses text that looks like production data: email addresses and payment card numbers.

## MCP tools

| Tool | Purpose |
| --- | --- |
| **Look** | |
| `get_overview` | What Loom knows, what is missing, and who the agent acts for |
| `find_items` | Find people, teams, products, processes, systems, modules, and so on |
| `find_scenarios` | Find scenarios by words, process, product, or module |
| `read_item` | One item with its links and messages |
| `read_scenario` | One scenario with its versions, evidence, and open questions |
| `read_proposal` | A proposal with its content, impact, problems, and approvals |
| `list_attention` | What waits for the person or team the agent acts for |
| **Describe the company** | |
| `describe_organization` | Domains, teams, their leads and members |
| `describe_products` | Products, their owners, and how they relate |
| `describe_systems` | Systems, modules, contracts, and the teams behind them |
| `describe_process` | A process, its owners, stakeholders, the products it serves, and known parts without a scenario |
| `correct_item` | Correct a name or description, or end a wrong link |
| **Propose** | |
| `start_proposal` | Start a proposal, with the reason and rejected alternatives |
| `draft_scenario` | Add a scenario to a proposal, or revise it there |
| `propose_retiring` | Add the retirement of a scenario to a proposal |
| `drop_from_proposal` | Take a scenario out of a proposal |
| `submit_proposal` | Open it for approval |
| `withdraw_proposal` | Withdraw it, with the reason |
| `assess_impact` | Say which scenarios are affected, not affected, or unclear |
| **Prove and talk** | |
| `record_evidence` | Add evidence to statements of a scenario |
| `record_user_need` | Record what a stakeholder asks for, in their words |
| `ask_question` | Ask about anything in the model |
| `answer_question` | Answer a question |
| `give_opinion` | Give an opinion on a proposal |

The describing tools can be repeated: an item with the same name is updated, not added twice.

An answer from an agent does not close a question. A person closes it, or the agent revises the scenario with the answer and names the question it settles.

## Choices

| Choice | Reason |
| --- | --- |
| One table for all items | Messages and links can point to anything, as the concept asks |
| MCP over HTTP, not started by the agent | The agent gets an address, and never the database password |
| The agent's name and who it acts for are sent with the connection | The agent does not repeat them in every call, and cannot change them halfway |
| API and MCP on separate ports | An agent can be given one without the other. There is no login, so this is not protection |
| Setup creates the first person | An agent has to act for someone, and at the start there is nobody |
| Organization, products, systems, and processes are described without approval | The concept asks for approval only for scenarios and contracts |

## Narrower than the concept

- There is one audience: everyone. There are no pilots or partial rollouts.
- Contracts are described, but not changed through proposals.
- Approval cannot be delegated, and nobody can be asked to approve in addition.
- Personal adjustments can add responsibility, but not narrow it.
- User needs are open or answered by a proposal. They are not declined.
- Evidence names the software version it was seen on, but Loom does not follow new versions of the software.
