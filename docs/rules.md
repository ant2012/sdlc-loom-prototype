# Rules

How a proposal becomes agreed, how it is delivered, and what agents may do. The objects are explained in the [model](model.md).

## Proposal

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Open: submitted
    Open --> Open: revised, approvals start again
    Open --> Agreed: last approval, nothing in the way
    Draft --> Withdrawn
    Open --> Withdrawn
    Agreed --> Withdrawn: given up by its product owners
    Agreed --> Open: what it builds on was given up
```

- **Existing behavior** comes into effect when it is agreed. **A change** is agreed first, and comes into effect when it is recorded as [switched on](#delivery).
- Every edit creates a new revision. An approval counts only for the revision the person read.
- When a proposal is agreed, other open proposals for the same scenarios get a new revision, so they have to be approved again.
- The author can split a proposal, so that one part is agreed sooner. A batch stays together.

## Who approves

| Case | Approve |
| --- | --- |
| Normally | Everyone who approves the processes, the products they serve, or the scenario itself. Leads of the teams that deliver the modules, and of the business ops teams named in the scenario |
| Only variations of certain products change | The same, but only the owners of those products |
| Only the modules change | Leads of the teams that deliver the old and new modules |
| Only a process joins or leaves | The owners of that process and its products, and the leads. The others who share the scenario are notified |
| A contract changes | The lead behind it, and the leads of modules that use it, until they confirm that their module is not affected |
| A rollout goes further than was approved | The same people as for the change |

A module without a team belongs to the team of its system. All others who own, deliver, or have a stake are notified.

- **Delegating.** Someone who approves can let another person approve for them, about one thing. They stay accountable and can take it back. What the other person has approved still counts.
- **Asking.** A product owner or team lead can ask anyone to approve as well, or for an opinion. When the request is taken back, an objection from that person no longer counts.
- **Leaving.** A successor takes over links, approvals already given, and open objections. Without a successor there is a gap, and an objection becomes an open question.
- **Not taking part.** A member can be excused from something their team is responsible for. If nobody is left for it, Loom shows a gap. Proposals go on, because the lead can still approve.

## What stops an agreement

| Problem | Can a person set it aside? |
| --- | --- |
| An approval is missing, or there is an objection | no |
| Nobody can approve something the scenario depends on | no |
| A question is open about the proposal, about a scenario in it, or about its version of one | no, but it can be closed as "does not matter" |
| No process or no module | no |
| A manual step that no team carries out | no |
| A change does not say how a statement will be proven | no |
| A scenario that refers to a changed one is not cleared, see below | no |
| A rollout in parts without anything that ends it | no |
| An earlier version is still being rolled out, and the change does not say what happens to it | no |
| A possible overlap with another scenario | yes |

Missing variations and vague words such as "correctly" are only pointed out. The people approving can set them aside, and Loom does not raise them again.

For existing behavior, an agent cannot submit a proposal before it has said, for every scenario, what it found for each kind of case: refused, failed, repeated, late, partly, who, settings, and afterwards. The approvers see these answers. Loom asks for this itself, because an agent forgets a skill when its conversation is summarized. That happened in the [second run](ingestion.md#how-the-second-run-went).

Loom finds a possible overlap by comparing the wording. That catches near copies, but not the same behavior in other words. So Loom also names the three closest scenarios for every new draft, and the agent has to read them. The limit is set just above the most alike pair of the 15 [scenarios drafted first](ingestion.md#three-drafts), which do not overlap.

## Impact

Loom lists the scenarios to look at. The agent reads the change and assesses them. File links are not used, because the [impact test](impact-test.md) showed that they flag nearly everything and still miss changes.

| Found because | Until it is cleared |
| --- | --- |
| It refers to a scenario in the proposal | The proposal cannot be agreed |
| It shares a module with one. This is a weak hint: in the [replay](replay.md) it named up to 14 of 23 scenarios | It is only shown |
| The agent named it | It is only shown, unless the agent says it is affected |

- **Affected** means the scenario has to join the proposal. The agent says how: a statement is no longer true, or there is a new case.
- **Not affected** is a suggestion until everyone who would approve that scenario confirms it. It stays marked as having no evidence, until the change is built and the scenario is proven again. If it then turns out to be untrue, the two scenarios are in conflict.
- **Cannot tell** is stored and shown like the other answers. So is "not assessed yet". Neither can be mistaken for "not affected".
- Proposals for existing behavior have no impact, because nothing changes.

## Delivery

An agreed version waits next to the one in effect.

| | How Loom knows |
| --- | --- |
| Implemented, released | A version of the module was recorded that contains it |
| Verified | Everything that can be proven before the start is proven on that version |
| Adopted | The lead of the business ops team confirmed it |
| Ready | Every module is verified and released, and every team has adopted it |
| In effect | It was recorded as switched on, for everyone or for one audience |

- **Loom records what was switched on, also when it was not agreed,** and points out what goes beyond the approved rollout.
- **An audience has one version at a time.** Switching on a newer version for it ends the older one there.
- **Switching off** needs no approval. The earlier version is in effect again, and Loom keeps pointing it out.
- **Giving up** an agreed change needs all product owners who approve it. It is possible until the change is in effect for everyone. The user needs it answered are unanswered again, and what was built on it has to be approved again.

## User needs

What became of a need follows from the proposals that answer it. One owner can take it up or name a scenario that answers it already. Declining it needs all owners, with a reason. A need without an answer is never forgotten: it stays on the list.

## What Loom points out

One list shows everything that does not fit together, with the people who can do something about it. It blocks nothing.

| About | What is pointed out |
| --- | --- |
| Evidence | The software differs. Evidence has to be renewed, or was promised and has not come. "Not affected" that nothing proves. Scenarios in conflict |
| Rollout | In effect before it is ready, beyond the approved rollout, past its end, switched off, or a batch that is apart |
| Leftovers | Code of a retired scenario, contract versions that nobody uses |
| Decisions | Due to be looked at again |
| User needs | Without an answer, or contradicting something |
| Tickets | None for an agreed version. One that describes something else, or an outdated version. All closed, but not proven. One without a scenario, until the team lead decides |
| Responsibility | Anything nobody is responsible for |

## Products

A process often serves several products. What a scenario says then holds for all of them, unless it names one:

- **A variation** can be only for one product. Changing only such variations needs only the owners of that product.
- **A whole scenario** can be only about one product. Its outcome says so. The owners of the other products are told, but not asked.
- Naming a product changes no words, so what was seen running still counts.
- "Another program does this" is no reason by itself. Name a product only if the others cannot get into this case.

## Steps

A scenario can say in what order things happen: who does what, for whom, where each variation leaves that order, and which scenario comes next.

- The order belongs to the version, so it is approved with the scenario. For a change, a new order needs the same people as new statements.
- For existing behavior, every step needs a source, like every statement.
- Loom refuses an order that cannot be: a place at a step that does not exist, a way back that leads forward, or a scenario that leads to itself.
- A variation goes on with the next step, goes back to an earlier one, or ends there. One that belongs to no single step has no place.
- Steps are optional. A scenario without them is shown as before.

## What looks wrong

A scenario describes what the software does, also when that is a mistake. So a statement can be marked as looking wrong, with the reason.

- The mark does not hold up an approval. People approve that the description is right, not that the behavior is good.
- It stays until the statement changes, or a person says that it is meant to be like this. Until people have agreed to the statement, its author can also reword the mark or take it back.
- Agents and people see all marks with a filter on scenarios. The company page counts them.

## Agents

- An agent always acts for a person or a team. Every event records both.
- An agent cannot approve, object, confirm, set aside, delegate, decline a need, adopt, or give up an agreed change. It can record facts: what is released, switched on, or in the tracker. It has no tools for these, and the rules refuse them.
- An agent can withdraw only proposals made for the same person or team.
- Loom refuses text that looks like production data: email addresses and payment card numbers.
