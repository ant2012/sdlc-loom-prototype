# Model

What Loom knows and how it is connected. It follows the [concept](https://github.com/ant2012/sdlc-loom/blob/main/docs/concept.md) and its [data model](https://github.com/ant2012/sdlc-loom/blob/main/docs/model.md). For tables and columns, and for what Loom adds, see the [database](database.md) and the [architecture](architecture.md#how-it-differs-from-the-concept).

## The company

```mermaid
erDiagram
    TEAM ||--o{ MEMBER : has
    PERSON ||--o{ MEMBER : is
    ROLE ||--o{ MEMBER : "says what they approve"
    TEAM |o--o{ TEAM : "part of"
    TEAM }o--o{ PRODUCT : owns
    TEAM }o--o{ PROCESS : "owns, carries out, has a stake"
    TEAM }o--o{ MODULE : delivers
    DOMAIN ||--o{ PRODUCT : groups
    PROCESS |o--o{ PROCESS : "part of"
    PROCESS }o--o{ PRODUCT : serves
    SYSTEM ||--o{ MODULE : "consists of"
    MODULE ||--o{ MODULE_VERSION : has
    MODULE ||--o{ CONTRACT : exposes
    CONTRACT ||--o{ CONTRACT_VERSION : has
    MODULE_VERSION }o--o{ CONTRACT_VERSION : uses
```

A team owns or delivers, never a single person. The role of a person in the team says what they approve: product owners what the team owns, leads what it delivers.

## Scenarios

```mermaid
erDiagram
    PROCESS }o--o{ SCENARIO : "expects, for some products"
    SCENARIO ||--|{ VERSION : has
    VERSION }o--|{ STATEMENT : states
    VERSION }o--o{ MODULE : "is delivered by"
    VERSION }o--o{ SCENARIO : "refers to"
    STATEMENT }o--o{ SCENARIO : "leads to"
    STATEMENT ||--o{ SOURCE : "was read in"
    STATEMENT ||--o{ DOUBT : "looks wrong"
    STATEMENT ||--o{ PROOF : "is proven by"
    PROOF ||--o{ EVIDENCE : "was seen in"
    VERSION ||--o{ IN_EFFECT : is
    AUDIENCE ||--o{ IN_EFFECT : gets
    PROCESS ||--o{ IN_EFFECT : in
```

## Proposals

```mermaid
erDiagram
    PROPOSAL ||--|{ CHANGE : contains
    CHANGE |o--o| VERSION : "adds a scenario version"
    CHANGE |o--o| CONTRACT_VERSION : "or a contract version"
    CHANGE }o--o{ NEED : answers
    PROPOSAL ||--o{ IMPACT : "is assessed for"
    SCENARIO ||--o{ IMPACT : "may be affected"
    PROPOSAL ||--o{ FINDING : "has to settle"
    PROPOSAL ||--o{ APPROVAL : gets
    PROPOSAL ||--o{ MESSAGE : "is discussed in"
    FINDING |o--o| MESSAGE : "can be a question"
    NEED }o--|{ PROCESS : "is about"
```

## Objects

| Object | What it holds |
| --- | --- |
| Item | Anything with a readable ID such as `SC-12`: domain, product, process, person, team, system, module, contract, scenario, user need, proposal, audience. Each kind has its own table. |
| Scenario | One situation in the business. Processes expect it, each for all of its products or only for some. |
| Version | The content of a scenario at one moment: situation, statements, modules, and the scenarios it refers to. It gets its number when people agree to it. |
| Statement | One thing that can be proven: the expected outcome or one variation. It says when, then, and for which products. The same statement can be in several versions. |
| Proof | What has to be seen to show that a statement is true, how to get it, and whether it comes from production. If not, why not. It also says if it shows work done by people. |
| Evidence | What was seen for a proof: whether it matches, in which process and module version, for which audience, when, and whether in production or in a testing environment. |
| Source | Where a statement was read: a line of code or a document. It is no evidence. |
| Doubt | Why a statement looks wrong. |
| Order | For each variation of a version: the point where it leaves the normal way, or none if it can happen at any time, and whether the scenario ends there. The outcome and the variations also say which scenarios can come next. See the [rules](rules.md#order). |
| Proposal | One or more changes that are agreed together, with the reason, the rejected alternatives, and the drawbacks that people accept. An agreed proposal is the decision. |
| Change | One part of a proposal, see [below](#changes). Changes with the same batch number have to reach people together. |
| Impact | For one proposal and one scenario: affected, not affected, or cannot tell, with the reason. |
| Finding | Something that holds up a proposal until it is settled: a possible overlap, something that seems incomplete, or a question. |
| Approval | A person's approval of, or objection to, one revision of a proposal, for each thing they are accountable for. |
| User need | What a team or a customer asked for, in their own words, and the processes it is about. What became of it is worked out from the changes that answer it. |
| Audience | A group of users of one product. Everyone is one too. |
| In effect | From when until when an audience got a version in a process. |
| Module version | A version of a module, and whether it is in production. |
| Contract version | What a module promises, and which module versions use it. |
| Ticket | What Loom has read from the work tracker, and which scenarios or changes it refers to. |
| Message | A question, answer, or opinion about a proposal, or about a scenario as this proposal would change it. It ends with the proposal. |
| Notification | What Loom told a person. |
| Event | One action: who did it, for whom, and when. Every row above points to the event that created it. |

## Changes

| Change | What it does | New version of the scenario |
| --- | --- | --- |
| Add, change | A scenario begins, or says something else | yes |
| Retire | A scenario is no longer wanted | no |
| Join, leave | A process or product expects a scenario as it is, or no longer does | no |
| Move | Other modules deliver it. People notice nothing | no |
| Contract | A contract gets a new version | no |
| Withdraw | An agreed proposal is given up, as far as not everyone has it | no |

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
- **Every product has a domain.** A company that sells one thing has one domain.
- **A process can be part of a larger one.** What nobody is named for in the smaller one, the team of the larger one is responsible for.

## History

What was agreed, seen, or said is only added, and the database refuses to change it: agreed versions with their statements, evidence, sources, messages, and events. A draft can be edited until people agree to it. The state of a version is not stored. It follows from its proposal and from who gets it.

## Evidence

Evidence comes from real use, after people have the behavior. Loom never asks for tests before a release. It connects to nothing: agents look at reports and logs, and tell Loom what they saw.

| Next to "in effect" | Meaning |
| --- | --- |
| Not proven yet | Nobody has seen any of it as described |
| 3 of 5 proven | Every proof of three statements was seen as described |
| Proven | All statements were, and every module, process, and product of the scenario had a part in it |
| Differs | What was seen last of a statement is not as described |

A version that is not in effect shows none of these. Evidence can exist before, for example because an earlier version says the same, and counts once the version is in effect.

| Comes from | When |
| --- | --- |
| Production | Normally |
| A testing environment | Only if production cannot show it. The proof says why, and the approvers see it. The real software of the company still has to run |
| Nowhere, so it is no evidence | Code that someone read. A test in which something made up plays a system, or a function gets an answer written by hand |

What was read in the code is a source. It names the version of the module, and Loom says when a newer one is released. A second reader adds sources that show the same. If they show something else, that is a question or a correction, not a source.

- **The place is always shown,** such as "proven in production" or "proven, partly in testing environment".
- **Production goes before a testing environment.** Otherwise the latest observation counts.
- **Evidence does not run out.** Loom shows when and in which version a statement was last seen. A newer observation corrects it.
- **What nobody has seen yet** is listed on the page of each domain, product, process, system, module, and team. Agents get the same list with `list_untried`, with quantities first, because reading the code gets those wrong most easily.
- **A process that joins later** needs its own evidence. That of the others stays valid.
- **Statements that stay the same** in a new version of a scenario keep their evidence.

**The company of the prototype is invented, so its production is played.** The systems that run for it in Docker count as its production, with invented data. Where somebody caused an error on purpose or changed data by hand, the evidence says "testing environment" and why.
