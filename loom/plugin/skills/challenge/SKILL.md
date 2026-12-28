---
name: challenge
description: Let a second reader check serious claims in Loom without knowing the first reader's reasons, and settle what they disagree on. Use after describing a process, or before people approve something about money, goods, or access.
---

# Challenge what was written

Goal: find claims that are wrong before people approve them. A reader who sees the first one's reasons tends to agree, so work out your own answer first.

Do this in a fresh context, not in the conversation that wrote the scenarios.

## Choose

1. `find_scenarios` of the process. It names the statements that look wrong, but not why. Take some from every process you were asked about.
2. `read_scenario` with `only_situations` for each. It leaves out what happens, so that you do not see the first answer. Read the whole scenario only when you compare.
3. Take the statements that would do most harm if they were wrong: money, goods, access to other people's data, and what cannot be undone. Take a few without a mark too, above all those that say something is refused, stopped, or fails with a message. A missing fault is harder to see than a wrong one.

## Answer it yourself

For each statement:

1. Turn it into a question that does not give the answer away: "What happens when a payment that was already refunded is refunded again?"
2. Answer from the code. Start at the page or the API, not at the line that Loom names, and follow callbacks and jobs to the end. Look for where an error is swallowed or a check is skipped.
3. Write your answer down, with the lines. Only then compare it with the statement and its sources.

## Compare

| Your answer | Do |
| --- | --- |
| The same | `record_source` with your lines, and "Second reader" in `observed` |
| Different, and the code settles it | Correct the statement, as below. A source that shows something else does not belong to it |
| Partly the same | Correct the part that is wrong |
| The code does not settle it | `ask_question` on the open proposal, with what is unclear. If the scenario is in effect, note it as not covered |

A statement that you cannot call right or wrong is vague: it has several meanings, says several things, or cannot be proven. Make it exact, or split it.

Compare also where each variation leaves the normal way, and whether the scenario ends there, with the way you followed. Correct `position` and `ends_here` with `revise_statements`, or ask the author.

## Settle

Run what differs or stays unclear with /loom:prove, if the software can be run. Running decides, not the number of readers.

What was only read is a source, not evidence. Evidence comes from real use of the running software.

Correct a wrong statement with `revise_statements`, if its proposal is open and yours to change, and record the evidence for the corrected version. If its proposal is open but not yours, `ask_question` there. If it is in effect, `mark_as_wrong`, or start a proposal. If a fault is missing, add it.

Finish by telling the user what you checked, what was wrong, what is still open, and which statements nobody has challenged.
