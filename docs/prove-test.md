# Test of the checks

The [comparison program](../compare/README.md) gave the right answers for five changes, but the checks were written by someone who knew the effects. This test asks what happens when nobody knows them.

## Result

**Checks written beforehand are quiet but not complete.** They noticed 6 of the 10 changes with a known effect. That is below the 7 that were set as the bar, and above the 4 below which they would not be worth the work.

| | Count |
| --- | --: |
| Changes with a known effect, found | 6 of 10 |
| Pairs of change and scenario with an effect, found | 9 of 16 |
| False alarms | 1 of 80 pairs without an effect |

- **They complement reading, and do not replace it.** An agent that reads the change found 14 of 17 in the [impact test](impact-test.md), but with 6 false alarms. Checks raise few false alarms and show the exact amounts, but only for cases that somebody thought of.
- **One old answer was wrong.** [a315770](https://github.com/solidusio/solidus/commit/a3157705ff) counted as a false alarm in the impact test. The checks saw that a hand-made request can no longer change the amount of a refund, and both the judge and the statement (SC-107 V15) agree. It is not counted among the 10, because the list was fixed before.

## Found and missed

| Change | Scenarios found | Missed |
| --- | --- | --- |
| [f1267d2](https://github.com/solidusio/solidus/commit/f1267d2a31) | SC-107 | |
| [593d11a](https://github.com/solidusio/solidus/commit/593d11a3fa) | SC-143 | SC-142 |
| [86202cf](https://github.com/solidusio/solidus/commit/86202cf3a2) | SC-143 | SC-142 |
| [5979f25](https://github.com/solidusio/solidus/commit/5979f25c2a) | SC-111, SC-143 | |
| [6e9a0c7](https://github.com/solidusio/solidus/commit/6e9a0c7608) | SC-148 | |
| [a35d77f](https://github.com/solidusio/solidus/commit/a35d77f4fb) | SC-145, SC-146. SC-144 was the false alarm: a refusal in a later step has another wording | |
| [c7a6d88](https://github.com/solidusio/solidus/commit/c7a6d88d56) | | SC-107 |
| [6279146](https://github.com/solidusio/solidus/commit/62791463e7) | | SC-107 |
| [0474f23](https://github.com/solidusio/solidus/commit/0474f23f13) | | SC-142 |
| [d9c756d](https://github.com/solidusio/solidus/commit/d9c756d31d) | | The effect is on changing a payment, not on refunding it. The second judge does not count it for SC-107, and the scenarios about payments had no checks |
| [b3b5e56](https://github.com/solidusio/solidus/commit/b3b5e566d9), was a false alarm | | SC-111 and SC-142, only with a setting that is off by default |
| [a315770](https://github.com/solidusio/solidus/commit/a3157705ff), was a false alarm | SC-107 | |

No pair was missed because a statement had no check. Of 120 statements, 119 had one. The reasons for the 7 missed pairs:

| Reason | Pairs |
| --- | --: |
| The check lacks the case: staff with fewer rights, or a shipment whose pieces were all cancelled before | 3 |
| The effect needs a setting that is off by default, or that the change brings with it | 4 |

## What this means

The first two points are now in the [prove skill](../loom/plugin/skills/prove/SKILL.md).

- **After reading a change, add the cases it raises.** Checks from before cannot know a new setting.
- **Try the same steps with fewer rights, and after another scenario has happened.** Three of the misses are of this kind.
- **Write checks first for what is costly.** Four agents needed 10 to 17 minutes each and nearly a million tokens together, for eight of 101 scenarios.
- **Checks need care later.** After [a35d77f](https://github.com/solidusio/solidus/commit/a35d77f4fb), some cases for SC-145 and SC-146 could not run any more, because the software now refuses their first step. The program said so.
- **Old versions need old libraries.** The one from April 2025 did not work with the newest `state_machines`, so it was fixed to an earlier version.

## Limits

- Twelve changes are few. With 6 of 10, the true share could be anywhere between about a quarter and nine tenths.
- Seven of the eight scenarios are about returns, refunds, cancelling, and moving pieces. Only one is about something else.
- Right answers for disputed pairs come from reading. All agents are the same model, Claude Opus 5.6, may share a mistake, and may know Solidus from its training.
- An effect that neither the judge nor the checks named is not counted.
- Only the setting with the legacy promotions was run.
- Payments were by check, and the database was SQLite.
- The person who ran the test knew the earlier results. The agents who wrote the checks did not, and their logs show that they opened neither the changes nor the answers.
- The checks are not kept in this repository.

## Plan

Written on 27 December 2026, before any check was written.

### Question

An agent writes checks for a scenario without seeing the change. Do they notice real effects, and do they stay quiet otherwise?

### Changes

All changes named in the [impact test](impact-test.md) or in the [harder one](hard-impact-test.md) that fit these rules. So none is picked by hand:

- The answer is known: a scenario is affected, or an agent named one and it was a false alarm.
- Both versions run with Rails 7.2, so the change is from November 2024 or later.
- It was not used to build the program, and its effect is about statements in the public copy of Loom.
- It is not about the installer.

This gives 12: ten with an effect ([f1267d2](https://github.com/solidusio/solidus/commit/f1267d2a31), [593d11a](https://github.com/solidusio/solidus/commit/593d11a3fa), [86202cf](https://github.com/solidusio/solidus/commit/86202cf3a2), [5979f25](https://github.com/solidusio/solidus/commit/5979f25c2a), [6e9a0c7](https://github.com/solidusio/solidus/commit/6e9a0c7608), [c7a6d88](https://github.com/solidusio/solidus/commit/c7a6d88d56), [6279146](https://github.com/solidusio/solidus/commit/62791463e7), [a35d77f](https://github.com/solidusio/solidus/commit/a35d77f4fb), [0474f23](https://github.com/solidusio/solidus/commit/0474f23f13), [d9c756d](https://github.com/solidusio/solidus/commit/d9c756d31d)) and two false alarms ([b3b5e56](https://github.com/solidusio/solidus/commit/b3b5e566d9), [a315770](https://github.com/solidusio/solidus/commit/a3157705ff)).

### Writing the checks

- The eight scenarios that were named for these changes get checks: SC-107, SC-111, SC-142, SC-143, SC-144, SC-145, SC-146, SC-148. Four agents write them, two scenarios each.
- They get the statements and the code from just before the first of the 12 changes, without its history. They know neither the changes nor that this is a test of changes already made.
- They follow the [prove skill](../loom/plugin/skills/prove/SKILL.md), and may run their checks on that one version.
- The checks are not changed after that.

### Right answers

1. A judge reads each change with its description and tests, and names the affected statements of the eight scenarios. It does not see the checks or their results.
2. All checks run on all 12 changes, 96 pairs of change and scenario.
3. A second judge decides every pair where the two disagree, from the change and from what the checks saw.

### Counting

- For each pair: found, missed, false alarm, or cannot tell. For each change with an effect: found if at least one of its affected scenarios comes out different.
- For each miss: was there no check for the statement, no fitting case in the check, or did it not look at the right thing?
- The approach is worth using as it is if it finds at least 7 of the 10 changes with an effect, with at most 2 false alarms in all pairs. Below 4 found, it is not worth the work of writing checks beforehand.
