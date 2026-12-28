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

Take the ones Loom lists with a reason. Each needs an answer.

For other processes that use the same modules, Loom only gives the names of the scenarios. Go through all the names, and take each one that the change could concern. Do not skip this: effects in another process are the ones that people do not expect. The rest needs no answer.

Then search with `find_scenarios` for each sentence from step 1, in business words. Effects outside the links are easy to miss.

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

If a scenario's own rule still holds, but it now works with a wrong amount or state from another one, the other one is affected. Answer not_affected here, and name the other scenario in the reason.

## 4. Let a second reader answer too, if the change matters

One reader misses some effects, and another one misses others. Ask for a second reader if the change is about money, goods, or access, if it cannot be undone, or if it touches several processes. For a small change, one is enough.

1. **Before you record anything.** `read_proposal` shows recorded answers, and a reader who sees them tends to agree.
2. **In a fresh context.** Start a subagent, if the user agrees. Otherwise ask the user to start a new session. The task is: "Follow steps 1 to 3 of /loom:impact for …. Record nothing. Report each scenario with answer, reason, and changed lines, and every doubt." Name the change or the proposal, and nothing you found. Add what a fresh reader lacks: where the code and this skill are, how to reach Loom, and any limits you were given.
3. **Put both lists together.** Keep every scenario that either of you named.

| The two answers | Do |
| --- | --- |
| The same | Keep it, with the better reason |
| Different, or only one of you named the scenario | If the software can be run, settle it with /loom:prove. If not, read the change and the scenario again, for this one question, and follow the action to its end: a later step can correct what an earlier one got wrong. If that does not settle it, the answer is cannot_tell |

Never drop an answer because only one reader has it: that is what the second reader is for. Before you go on, count: every scenario from either list is in the final one, also those that are not affected.

If a change matters and had only one reader, tell the user.

## 5. Record

- **For a proposal:** `assess_impact`, when the drafts are finished. If there were two readers, send only the list you put together: a later answer for the same scenario replaces the earlier one. An affected scenario has to join with `draft_scenario`.
- **For code without a proposal:** answer the user with a table of scenario, answer, reason, and changed lines. If a scenario is affected, nobody agreed to this change yet. Say so, and offer /loom:propose.

- **For a new version of a module:** record it with `record_module_version`, and give the user the whole table, with every affected and cannot_tell answer and its reason. Loom does not keep the table. Evidence from before stays, so say which scenarios to look at first once people use the new version: a newer observation shows if something changed.

To settle a doubt, or to prove an effect, use /loom:prove.
