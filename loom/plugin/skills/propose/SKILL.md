---
name: propose
description: Turn a wish, problem, or idea into a Loom proposal that changes, adds, or retires scenarios. Use before building anything that changes what people experience.
---

# Propose a change

Goal: one proposal that people can decide on without asking what it means.

1. **The need.** If a stakeholder asked for it, record it with `record_user_need`, in their words, with the process it is `about`. Never identify a customer. If Loom names similar needs, connect them with `relate_need`.
2. **What counts now.** `find_scenarios`, then `read_scenario` for each that could be concerned. Look at open proposals for the same scenarios.
3. **The choice.** Discuss with the user what should happen, and at least one alternative. Doing nothing is one. Do not choose for them where the business result differs.
4. **The proposal.** `start_proposal` with kind "change": the reason, what was rejected and why, and `answers_needs` if there is a need.
5. **The scenarios.** `draft_scenario` with the whole scenario, or `propose_retiring`. Change only the statements that really change. Every statement of a change needs a proof: how someone will see that it is true.
6. **The contracts.** If modules promise each other something else, add it with `propose_contract_change`.
7. **The rollout.** If some people get it first, `plan_rollout`: who, in what order, and what ends it.
8. **The impact.** Follow /loom:impact for this proposal. Affected scenarios have to join it.
9. **Submit.** `read_proposal`, sort out what is in the way, then `submit_proposal`.

Keep it small. If parts could be agreed separately, make separate proposals, or use `split_proposal`.

A good proof can be run: "Return two of three items, and the refund is the price of two". "Test it" is not a proof.

Finish by telling the user what changes, in two or three sentences, who has to approve, and what is still unclear.
