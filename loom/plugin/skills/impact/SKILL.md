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

An affected scenario can be in any process, product, or module. Collect in three steps, from close to far:

1. **Listed by Loom, with a reason.** Each needs an answer.
2. **Loosely linked.** Loom only gives the names. Go through all of them, and take each one that the change could concern. The rest needs no answer.
3. **Without any link.** For a proposal, use `search_impact` when the drafts are finished. Loom keeps what you searched for, and approvers see it. For code, use `find_scenarios`. Search for each sentence from step 1, and for each way below that the change could take. Use the words of the people who would notice, and other words if little comes up.

| A change can reach others through | For example |
| --- | --- |
| Something they share | One order takes the machine, the last piece, or the money that another one needs |
| Something that is kept and read later | A total that was saved before the change, and is shown or paid after it |
| Time and order | It now happens earlier, later, twice, or not until somebody does something else |
| A default, a setting, or a right | Who said nothing gets something else than before |
| A message, a list, or a report | Someone in another team acts on what it says |
| People | They have more to do, or work around it |

A map of the calls in the code shows few of these. In a test with 72 real changes, the three effects that agents missed most depended on when something is saved or loaded.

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
