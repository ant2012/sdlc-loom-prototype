---
name: propose
description: Turn a wish, problem, or idea into a Loom proposal that changes, adds, or retires scenarios. Use before building anything that changes what people experience.
---

# Propose a change

Goal: one proposal that people can decide on without asking what it means.

1. **The need.** If a stakeholder asked for it, record it with `record_user_need`, in their words, with the `processes` it is about, and the `team` that asks. Leave the team out for a customer, and never identify one. If Loom names similar needs, connect them with `relate_need`.
2. **What counts now.** `find_scenarios`, then `read_scenario` for each that could be concerned. Look at open proposals for the same scenarios. Then look at what the software really does today, in every place the change will talk about: the screen, list, message, or report itself, with its order, colors, and limits. Look at the running software with /loom:prove, and record what you see: Loom holds up a change until every statement in effect that it changes, and every scenario that it refers to, was seen to happen. Do this for systems that are not changed, too: a promise about them can be wrong from the start. What you could not look at is no fact: ask about it with `ask_question`. A change on top of an agreed one that nobody has yet has nothing to look at.
3. **The choice.** Discuss with the user what should happen, and at least one alternative. Doing nothing is one. Do not choose for them where the business result differs.
4. **The proposal.** `start_proposal` with kind "change": the reason, what was rejected and why, and in `accepted_drawbacks` the known downsides. Ask the user about them: what gets worse, for whom, and what it costs. Do not invent any. Product owners and stakeholders read all three, so say what it means for customers, staff, or the business. No code or links to code: they belong to the sources of the statements.
5. **The scenarios.** `draft_scenario` with the whole scenario, or one of the tools below. Name the need in `answers_needs` of the scenario that answers it. Change only the statements that really change. A new variation says in `position` where it leaves the normal way, and in `ends_here` whether the expected outcome still happens. If you change the situation, every outcome has to be proven again. Each outcome has one meaning, says one thing, and can be proven. Every statement needs `proofs`, as below.
6. **The contracts.** If modules promise each other something else, add it with `propose_contract_change`.
7. **The impact.** Follow /loom:impact for this proposal. Affected scenarios have to join it.
8. **Submit.** `read_proposal`, sort out what is in the way, then `submit_proposal`.

| What changes | Tool |
| --- | --- |
| What happens | `draft_scenario`, or `revise_statements` for single statements |
| It is no longer wanted | `propose_retiring` |
| One more process or product expects it as it is | `propose_joining` |
| A process or product no longer expects it | `propose_leaving` |
| Other modules deliver it, and people notice nothing | `propose_moving` |
| An agreed change is given up before everyone has it | `propose_withdrawing`, in a proposal of its own |

Give changes that people have to get together the same `batch`, such as the parts of a scenario that was split. Who gets a change first is not part of the proposal: Loom sees that when it is switched on.

Keep it small. If parts could be agreed separately, make separate proposals, or use `split_proposal`.

## Proofs

A proof says what has to be seen once people use it, and which report, log, or trace shows it: "The refund is the price of two", in "the payment report of the day". "Test it" is not a proof.

- Evidence `comes_from` `production`. Think about what production already records before you give up on it.
- Only if production cannot show it, it comes from a `testing_environment`, such as an end-to-end test of the real software. Say in `why_not_production` why, in words that the people who approve can judge. "It is easier" is no reason. "The provider fails once a year, and nobody can wait for that" is one.
- For work that people do, name the trace it leaves, and set `by_people`. If it leaves none, the change has to add one.

`delete_draft` removes a proposal that was never submitted. After that, `withdraw_proposal` keeps it with the reason.

Finish by telling the user what changes, in two or three sentences, who has to approve, and what is still unclear.
