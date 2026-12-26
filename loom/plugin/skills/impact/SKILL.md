---
name: impact
description: Find which business scenarios in Loom a code change, pull request, or proposal affects. Use when reviewing a change, or before submitting a proposal.
---

# Assess impact

Goal: for each scenario that could be concerned, an answer with a reason: affected, not affected, or cannot tell.

## 1. Read the change

- For code: read the whole diff and the code around it. If `sem` is installed, `sem diff` lists the methods that changed. It is a start, not the answer.
- For a proposal: `read_proposal` lists the scenarios Loom found through links.

Write down in one sentence each what people will notice. A change that looks technical can still be noticed: an amount in another currency, a button that works only once, another state, one email less.

## 2. Collect scenarios

Take the ones Loom lists. Then search with `find_scenarios` for each sentence from step 1, in business words. Effects outside the links are easy to miss.

## 3. Ask two questions for each

1. Is every statement still true?
2. Is there a new case in this situation? This is the more frequent one, and easier to miss.

If the same edit was made in several places, check the scenarios of every place.

| Answer | When |
| --- | --- |
| affected | A statement is no longer true, or there is a new case. Say which in the reason |
| not_affected | You can say why, from the change itself |
| cannot_tell | Any doubt |

Write a doubt down the moment you have it. Doubts kept for later get lost.

These do not affect a scenario: the same result reached in another way, more details sent to another system, and a new setting that is off, unless the scenario is about that setting.

## 4. Record

- **For a proposal:** `assess_impact`, when the drafts are finished. An affected scenario has to join with `draft_scenario`.
- **For code without a proposal:** answer the user with a table of scenario, answer, reason, and changed lines. If a scenario is affected, nobody agreed to this change yet. Say so, and offer /loom:propose.

- **For a new version of a module:** `record_module_version`, with the scenarios that you checked and that are not affected. The evidence of all others has to be renewed.

To settle a doubt, or to prove an effect, use /loom:prove.
