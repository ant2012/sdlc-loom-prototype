# Model

What Loom knows and how it is connected. The terms come from the [concept](https://github.com/ant2012/sdlc-loom/blob/concept-v1/docs/concept.md). For tables and columns, see the [database](database.md).

## The company

```mermaid
erDiagram
    PERSON }o--o{ TEAM : "member of, leads"
    PERSON }o--o{ PRODUCT : approves
    PERSON }o--o{ PROCESS : approves
    TEAM ||--o{ SYSTEM : delivers
    TEAM |o--o{ MODULE : delivers
    TEAM }o--o{ PROCESS : "carries out"
    DOMAIN |o--o{ PRODUCT : "parent of"
    PROCESS }o--o{ PRODUCT : serves
    SYSTEM ||--o{ MODULE : "consists of"
    MODULE }o--o{ CONTRACT : "exposes, uses"
```

## Scenarios and proposals

```mermaid
erDiagram
    PROCESS }|--o{ SCENARIO : expects
    MODULE }|--o{ SCENARIO : delivers
    SCENARIO }o--o{ SCENARIO : "refers to"
    SCENARIO ||--|{ VERSION : has
    VERSION }o--|{ STATEMENT : states
    VERSION ||--o{ STEP : "goes through"
    VERSION }o--o{ SCENARIO : "leads to"
    STATEMENT ||--o{ EVIDENCE : "is supported by"
    PROPOSAL ||--o{ VERSION : drafts
    PROPOSAL ||--o{ IMPACT : "is assessed for"
    SCENARIO ||--o{ IMPACT : "may be affected"
    PERSON ||--o{ APPROVAL : gives
    PROPOSAL ||--o{ APPROVAL : gets
    PROPOSAL ||--o| DECISION : "ends in"
    PROPOSAL }o--o{ NEED : answers
    PERSON ||--o{ NEED : has
```

Messages are about proposals, or about their versions of scenarios. Events record who did what, and for whom.

## Objects

| Object | What it holds |
| --- | --- |
| Item | Anything that can be linked or discussed: domain, product, process, person, team, system, module, contract, scenario, user need, proposal, decision, audience. It has a readable ID such as `SC-12`. |
| Link | A relationship between two items, with its kind. An ended link is kept. |
| Version | The content of a scenario at one moment: situation, statements, processes, modules, business ops teams, and the scenarios it refers to. |
| Step | One part of the normal way to the outcome: who does what, for whom. It belongs to a version. The version also says where each variation leaves the steps, and which scenarios come next. |
| Statement | One thing that can be proven: the expected outcome or one variation. It says when, then, how it is proven, and whether it is a manual step. |
| Evidence | A reference that supports or contradicts a statement, the module, and the software version it was seen on. |
| Proposal | Adds, changes, or retires scenarios. It is a proposal for existing behavior or for a change, never both. |
| Impact | For one proposal and one scenario: affected, not affected, or cannot tell, with the reason. |
| Approval | A person's approval of, or objection to, one revision of a proposal. |
| Decision | What was chosen, why, what was rejected, and when to revisit it. |
| User need | What a stakeholder asked for, in their own words. What became of it is worked out from the proposals that answer it. |
| Audience | A group that gets the same behavior during a rollout. |
| Rollout | Which audiences get a change, in what order, and what ends it. |
| Switch | A version was switched on or off, for an audience or for everyone. |
| Module version | A version of a module: which scenarios it implements and affects, and whether it is released. |
| Contract version | What a module promises, and which modules use that version. |
| Ticket | What Loom has read from the work tracker, and which scenarios it refers to. |
| Message | A question, answer, or opinion about an open proposal. It can name a scenario: then it is about the scenario as this proposal would change it. It ends with the proposal. |
| Notification | What Loom told a person. |
| Event | One action: who did it, for whom, and when. Every row above points to the event that created it. |

## Domains, products, and processes

These are the view of the business, not of the software. A car maker shows it best:

| Item | What it is | At a car maker |
| --- | --- | --- |
| Domain | A business unit that groups products | Passenger cars, Trucks, Financing |
| Product | What the company sells | A car model, a leasing plan |
| Process | How work gets done | Order a car, Build it, Deliver it, Handle a recall |
| Scenario | One situation in a process | A customer changes the color after ordering |
| System | The software behind it | Configurator, Factory planning, Dealer portal |

- **A process can serve many products.** Every car model is ordered, built, and delivered in mostly the same way. That is one process, not one for each model. Where a model differs, that is a variation.
- **A process is in a domain only through its products.** A recall of cars and trucks is in both domains. A process that serves no product of a domain is not in it.
- **Work inside the company serves an internal product**, such as "Bookkeeping" in the domain "Internal services". So every process has a place.
- **An area of work, such as payments, is not a domain.** It is a group of processes, or a module.
- **A domain is optional.** A company that sells one thing needs none.

The concept leaves open what a product is, and only calls a domain an optional parent. This says it more exactly. In the version of the concept that is linked here, a process is still the child of a domain. That was corrected afterwards.

## Links

| Kind | From | To |
| --- | --- | --- |
| parent of | domain, a business unit | product |
| member of, leads | person | team |
| approves | person, team | product, process, system, module, scenario, contract, decision |
| delivers | team | process, system, module, scenario |
| has a stake | person, team | process |
| serves | process | product |
| built on, sold with | product | product |
| consists of | system | module |
| depends on | module | module |
| exposes, uses | module | contract |
| does not take part | person | anything their team is responsible for |
| a company's own | anything | anything. Loom only shows it |

A scenario's own links are part of its version, not of this table. They change only through a proposal, so the history shows what was linked when.

## History

Versions, statements, evidence, impact, approvals, decisions, switches, messages, and events are only added. The database refuses to change or delete them. The state of a version is a list of states, and the last one counts.

## Evidence

| Level | Meaning |
| --- | --- |
| None | A statement has no evidence |
| From source | Every statement has a reference to the code or document it was taken from |
| Full | Every statement was seen to happen in a test, a run, or a trace, and every module, process, and product of the scenario is covered |
| To be proven again | It was full, but a module has a newer version that may affect the scenario, or the traces of a manual step are due to be checked |
| Contradicted | The latest evidence for a statement does not match |

A source shows what the code says, not that it happens. That is why it is a level of its own. "Cannot tell" is a possible result here too, and does not count as a match.

- **A new version of a module** affects a scenario unless someone says that it does not.
- **A process that joins later** needs its own evidence. That of the others stays valid.
- **Statements that stay the same** in a new version of a scenario keep their evidence.
- **Evidence that can come only after the start** has a date. Until then it is not missing.
