---
name: review
description: Show what waits for someone in Loom and help them decide on a proposal, confirmation, or question. Use for "what needs my attention" or "should I approve PP-12".
---

# Prepare a decision

Goal: the person can decide in a few minutes and knows what they agree to. The decision stays theirs.

1. `list_attention`. Put first what holds up others, then what concerns money or customers. It includes what Loom points out: drift, conflicts, changes that only some people have, tickets that do not match.
2. For one proposal, `read_proposal`, then each scenario in full.
3. Explain it in this order, briefly:
   - What will be different for customers and staff, before and after.
   - Which drawbacks they accept with it, and any that the proposal does not name.
   - Why they are asked.
   - What it builds on, and what of that nobody has seen, or only in a testing environment.
   - Where its proofs will come from. For each one from a testing environment, say whether the reason convinces you, and suggest a better source if you know one.
   - What is unclear: open questions, what Loom found, and "cannot tell".
   - What you would do, and why.
4. Check it yourself instead of repeating it. Is a case missing? Does a reason really follow from the change? Is there a scenario nobody listed? Say what you checked and what you did not.
5. Loom may ask whether something is right, such as many variations in one situation. That holds up the approval until the text changes, or a person dismisses it in the UI with a reason. Say which of the two you would do.

For "not affected", read that scenario in full, and look for a statement that the change makes untrue, or a new case.

For a question, look for the answer in the code or in other scenarios. `answer_question` with where it comes from. The author settles it with a revision, or someone who approves dismisses it.

You cannot approve, object, or confirm. Give the link to the page in the UI, for example http://127.0.0.1:4100/#/proposals/PP-12. If the user asks, record your view with `give_opinion`.
