# Rules

How a proposal becomes agreed, how it is delivered, and what agents may do. The objects are explained in the [model](model.md).

## Proposal

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> [*]: deleted
    Draft --> Open: submitted
    Open --> Open: revised, approvals start again
    Open --> Agreed: last approval, nothing in the way
    Draft --> Withdrawn
    Open --> Withdrawn
    Agreed --> Withdrawn: given up by its product owners
    Agreed --> Open: what it builds on was given up
```

- **Existing behavior** comes into effect when it is agreed. **A change** is agreed first, and comes into effect when it is recorded as [switched on](#delivery).
- **A draft** is seen only by its author, and by agents that act for them.
- Every edit creates a new revision. An approval counts only for the revision the person read.
- When a proposal is agreed, other open proposals for the same scenarios get a new revision, so they have to be approved again.
- The author can split a proposal, so that one part is agreed sooner. Changes with the same batch number stay together. Whoever was asked to approve is asked for both parts. An objection holds in both, wherever that person has to approve, until it is taken back there.

## Who approves

| Case | Approve |
| --- | --- |
| Normally | Product owners in the teams that own the processes and the products they serve. Leads of the teams that deliver the modules, and of the business ops teams that carry out the processes |
| Only variations of certain products change | The same, but only the owners of those products |
| Only the modules change | Leads of the teams that deliver the old and new modules |
| Only a process or product joins or leaves | The owners of that process and its products, and the leads who get or lose work. The others who share the scenario are notified |
| A contract changes | The lead behind it, and the leads of modules that use it, until they confirm that their module is not affected |
| An agreed change is given up | The product owners who agreed to it |

A process without a team of its own belongs to the team of the larger process. A company can add roles, and say what each one approves. All others who own, deliver, or have a stake are notified.

- **Delegating.** Someone who approves can let another person approve for them, about one thing or everything in a team. They stay accountable and can take it back. What the other person has approved still counts.
- **Asking.** A product owner or team lead can ask anyone to approve as well, or for an opinion. When the request is taken back, an objection from that person no longer counts.
- **Leaving.** A successor takes over links, approvals already given, and open objections. Without a successor there is a gap, and an objection becomes an open question.

## What stops an agreement

| Problem | Can someone who approves dismiss it? |
| --- | --- |
| An approval is missing, or there is an objection | no |
| Nobody can approve something the scenario depends on | no |
| No process or no module | no |
| A step done by people that no team carries out | no |
| A statement does not say how it will be proven, for a change and for existing behavior | no |
| A change starts from something that nobody has seen to happen, see below | yes, with the reason |
| A scenario that refers to a changed one is not cleared, see below | no |
| A question is open about the proposal, or about its version of a scenario | yes, with the reason. Or its author says that it is settled, which is a new revision |
| A possible overlap with another scenario | yes, with the reason. It counts for both proposals |
| No variations, or vague words such as "correctly" | yes, with the reason |

An outcome is vague unless it has one meaning, says one thing, and can be proven. Loom itself finds only vague words. The rest is up to agents, who are told these three rules, and to the people who approve.

A proposal can name the drawbacks that people accept with it. Adding or changing them later is a new revision, so it has to be approved again. The decision keeps them.

More than 15 variations are no problem. Loom only suggests to look whether they are really several scenarios, and nobody has to answer.

**A change builds on what was seen.** Loom looks at every statement in effect that a change words differently or drops, and at every scenario that it refers to. If nobody has seen one of them to happen, or what was seen differs, that is in the way. It goes away as soon as evidence is recorded. If nobody can look, someone who approves can dismiss it. A change on top of an agreed one that people do not have yet has nothing to look at. If the earlier one then turns out different, the later one has to be approved again.

The proposal shows what it builds on, and which of its own proofs will not come from production, with the reasons. So people can suggest a better source before they approve.

What was dismissed is not raised again, as long as the text stays. The proposal keeps who dismissed it, and why.

For existing behavior, an agent cannot submit a proposal before it has said, for every scenario, what it found for each kind of case: refused, failed, repeated, too early, too late, in another order, partly, more or less than expected, replaced by something else, who, settings, and afterwards. The approvers see these answers. Scenarios from before Loom asked for all of them stay as they are, and say for which kinds nobody answered. Loom asks for this itself, because an agent forgets a skill when its conversation is summarized. That happened in the [second run](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/ingestion.md#how-the-second-run-went).

Loom finds a possible overlap by comparing the wording. That catches near copies, but not the same behavior in other words. So Loom also names the three closest scenarios for every new draft, and the agent has to read them. The limit is set just above the most alike pair of 15 [scenarios drafted earlier](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/ingestion.md#three-drafts), which do not overlap.

## Impact

Loom lists the scenarios to look at. The agent reads the change and assesses them. File links are not used, because the [impact test](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/impact-test.md) showed that they flag nearly everything and still miss changes.

| Found because | Until it is cleared |
| --- | --- |
| It refers to a scenario in the proposal | The proposal cannot be agreed |
| It shares a module and a process with one | It is only shown |
| It is linked loosely: it shares only a module, its module needs a changed one or uses its contracts, or it comes right before or after a changed scenario | Nobody has to answer for it. Loom only names it, grouped by process |
| The agent named it | It is only shown, unless the agent says it is affected |

- **An affected scenario can be in any process, product, or module.** Links do not find them all. So the agent also searches for the effects in the words of the business. Loom does the search itself and keeps what it gave. Approvers see it, and also if nobody searched. That holds nothing up.
- **The list can miss effects, and the page says so.** The approvers can name what is missing. If something is missed all the same, evidence from production shows that the scenario differs.
- **Shared modules are a weak hint, but not a useless one.** In the [replay](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/replay.md) of real changes they named up to 14 of 23 scenarios. Of the four affected scenarios that were found with Loom so far, three were found only through one. Nobody knows how many were missed.
- **Tried on the 12 changes proposed for the company:** 66 scenarios need an answer, where sharing a module alone used to ask for 105. Another 85 are only named, 17 at most for one change. For PP-494, two searches in business words gave both scenarios that it really affects, without using any link.
- **Tested with eight invented changes on 28 December 2026.** Two agents read each change, with only Loom and the skill. Before that, 20 affected scenarios were written down, 15 of them in another process. One reader called all 20 affected, the other one 19, and could not tell for one. Both also found the same 10 that nobody had written down. Of these 30, Loom asked about 12, only named 11, and had no link to 7. A search with nothing but the words of the change gave all 7, among 14 to 21 scenarios for each change.
- **The readers show how well agents judge, not how well they find.** There were only about 60 scenarios, and the readers read nearly all of them. The changes and the answers also came from the same agent that built the search.
- **The search was tried with more scenarios, on a copy.** The table says how many of the 7 without a link were among the eight closest of any search. The readers knew the scenarios when they chose their words, so new readers may find less.

  | Added to our 61 | Words of the change only | Words of the readers |
  | --- | --- | --- |
  | Nothing | 7 | 7 and 7 |
  | 4,903 texts of a public manual for business software | 6 | 7 and 7 |
  | Our scenarios for 40 invented businesses, with every important noun replaced | 7 | 7 and 7 |
  | The same, with half of these nouns replaced | 4 | 5 and 5 |

  So the size alone does little harm. Many scenarios in nearly the same words do. Giving rare words more weight made the last case worse, so the search stays as it is.
- **Affected** means the scenario has to join the proposal. The reason says how: a statement is no longer true, or there is a new case.
- **Not affected** is a suggestion until everyone who would approve that scenario confirms it. It stays marked as having no evidence, until people have the change and the scenario is seen as described after that. If the evidence then shows that the software does what the other scenario says, the two are in conflict.
- **Cannot tell** is stored and shown like the other answers. So is "not assessed yet". Neither can be mistaken for "not affected".
- An agent can clear the last problem after everyone has approved, but that decides nothing. One of those who approved has to approve once more. The proposal says so.
- Proposals for existing behavior have no impact, because nothing changes.

## Delivery

An agreed version waits next to the one in effect.

| | How Loom knows |
| --- | --- |
| Implemented, released | A version of the module was recorded that contains it |
| In effect | An agent recorded that everyone has it |
| Partly in effect | Only some audiences have it, or it is not yet in every process and product |

- **People see this, but do not enter it.** An agent looks at production and records it. The page shows since when people have a change, and who reported it.
- **None of this is a condition.** Loom does not say whether a version is ready, and blocks no release. Whether a version in effect is proven is shown [next to it](model.md#evidence).
- **Who gets a change first is not planned in Loom.** The teams decide it, and Loom records what was switched on, for whom. It points out what only some people have, until everyone has it or it is given up.
- **An audience has one version at a time in each process.** Switching on a newer version for it ends the older one there.
- **Switching off** needs no approval. The earlier version is in effect again, and Loom keeps pointing it out.
- **Giving up** an agreed change is a proposal of its own. It is possible until the change is in effect for everyone, or a newer version has taken its place. What everyone has already stays. The user needs it answered are unanswered again, and what was built on it has to be approved again.

## User needs

A need comes from a team, or from a customer who is never named. It is about one or more processes, and their product owners answer it. What became of it follows from the changes that answer it. If there are several, the one furthest behind counts. One owner can take it up or name a scenario that answers it already. Declining it needs all owners, with a reason. A need without an answer is never forgotten: it stays on the list.

## What Loom points out

One list shows everything that does not fit together, with the people who can do something about it. It blocks nothing.

| About | What is pointed out |
| --- | --- |
| Evidence | What was seen differs. "Not affected" that people confirmed and nothing proves, once for each change. Answers that nobody had to confirm are only marked on the page of the scenario. A change that the software did already, such as better words, has nothing to prove. Scenarios in conflict, until newer evidence shows no conflict |
| Delivery | In effect only for some, or switched off. Changes of a batch that people do not have together |
| Leftovers | Code of a retired scenario, contract versions that nobody uses |
| User needs | Without an answer, or contradicting something |
| Tickets | None for an agreed version. One that describes something else, or an outdated version. All closed and in effect, but not proven. One without a scenario, until the team lead decides |
| Responsibility | Anything nobody is responsible for |

## Products

A process often serves several products. What a scenario says then holds for all of them, unless it names some:

- **A variation** can be only for some products. Changing only such variations needs only the owners of those products.
- **A whole scenario** can be only for some products of a process. The owners of the other products are told, but not asked.
- Naming a product changes no words, so what was seen running still counts.
- "Another program does this" is no reason by itself. Name a product only if the others cannot get into this case.

## Order

A scenario says in what order its variations come up, whether each ends it early, and which scenario can come next.

- **Each variation leaves the normal way at a point**, a number counted from the start. Variations with the same number come up at the same moment. One that can happen at any time has no point.
- **It ends there, or it goes on.** Every variation says which. One that takes the user back to try again goes on.
- **The outcome or a variation can lead to other scenarios.** The link has no condition of its own: the situation of the next scenario says when it applies. A scenario cannot lead to itself.
- Points and links belong to the version, so they are approved with the scenario. For a change, a new order needs the same people as new statements.
- What was seen running still counts when only the order or the links change. It no longer counts when the situation changes, or whether a variation ends there, because then something else would have to be seen.
- A variation keeps its number, such as V3, for good. The number says nothing about the order, and the number of a removed one is not used again in that version.

## What looks wrong

A scenario describes what the software does, also when that is a mistake. So a statement can be marked as looking wrong, with the reason.

- The mark does not hold up an approval. People approve that the description is right, not that the behavior is good.
- It stays until the statement changes, or a person says that it is meant to be like this. Until people have agreed to the statement, its author can also reword the mark or take it back.
- Agents and people see all marks with a filter on scenarios. The company page counts them.

## Agents

- An agent always acts for a person or a team. Every event records both.
- An agent cannot approve, object, confirm, dismiss, delegate, decline a need, or give up an agreed change. It can record facts: what is released, switched on, or in the tracker. It has no tools for these, and the rules refuse them.
- An agent can withdraw only proposals made for the same person or team.
- Loom refuses text that looks like production data: email addresses and payment card numbers.
