# Harder impact test

The [impact test](impact-test.md) had 17 affecting changes, all about returns and refunds, and one agent did everything. This test covers the whole shop, with changes that are harder to judge, and other agents check the answers.

## Questions

1. Does an agent still find the affected scenarios when it has to choose among all of them?
2. Does it find more with a code map: with [sem](https://github.com/Ataraxy-Labs/sem), or with [CodeGraph](https://github.com/colbymchenry/codegraph)?

## Result

**Yes, it still finds nearly all of them. Code maps do not help.** Of 72 changes, 29 affect a scenario, in 54 pairs of change and scenario.

| | Changes found, of 29 | False alarms | Pairs found, of 54 | False alarms | Cost |
| --- | --- | --- | --- | --- | --- |
| Alone | 28 | 5 | 49 | 9 | 11.21 USD |
| Alone, again | 26 | 4 | 44 | 9 | 11.49 USD |
| With sem | 27 | 1 | 46 | 6 | 11.31 USD |
| With CodeGraph | 26 | 3 | 42 | 7 | 12.02 USD |

- **No difference is larger than chance.** The same agent without a tool found 49 pairs once and 44 the other time. Both tools are within that range or below it. The sign test that was planned gives 0.23 or more for every two ways. Counting only the affected pairs, the clearest result is 0.065, and it is against CodeGraph.
- **The rule set before says: neither map is worth using.** They found no more, and cost the same.
- **A second reading helps more than a map could.** The two runs alone together found 51 of 54 pairs, with 10 false alarms. This was noticed afterwards, not planned.
- **"Cannot tell" has to be shown.** Of the 56 doubts in all four runs, 35 were right. Without them, 14 to 24 of the 54 pairs would be missed instead of 5 to 12.
- **Harder changes affect more.** 22 of the 48 wide and indirect changes affect a scenario, and 7 of the other 24.

## One judge is not enough

| | Pairs called affected | Right | Missed |
| --- | --- | --- | --- |
| First judge, with description and tests | 36 | 35 | 19 |
| Second judge, asked about each pair | 56 | 54 | 0, but it saw only pairs that somebody had named |

The first judge was careful and incomplete. If it had been the only one, 19 right answers would have counted as false alarms. The [first test](impact-test.md) had only one judge, so it may have missed effects as well.

32 of the 65 named pairs were disputed. The 24 that could be run were settled that way: the second judge was right about 22, and wrong about 2.

## What was hard

| Change | Effect | Found by |
| --- | --- | --- |
| [c2cd061](https://github.com/solidusio/solidus/commit/c2cd0616dc) | A tax that no longer applies stays in the total of a placed order until it is worked out once more. After a change of address, the customer owes 120 instead of 110. | None of the four in this scenario, although all found the change in another one |
| [77a2aab](https://github.com/solidusio/solidus/commit/77a2aab823) | A shop's own rule for choosing discounts is silently replaced by the default. The discount is 20 instead of 5. | One, as a doubt |
| [5979f25](https://github.com/solidusio/solidus/commit/5979f25c2a) | A delivery tax changed by hand is no longer corrected in the list, although the total is right. | Two |
| [0474f23](https://github.com/solidusio/solidus/commit/0474f23f13) | Staff without rights for products cannot move a piece whose product is no longer sold. | Two |
| [d339e84](https://github.com/solidusio/solidus/commit/d339e8413c) | A file in the wrong folder: in production, the shop does not start. | All, as a doubt. One missed it in one of two scenarios |

The first three have one thing in common: the result depends on when something is saved or loaded, not on what calls it. A map of calls does not show that.

The false alarms have a pattern too. Six of the 31 are about [installing the shop](https://github.com/solidusio/solidus/blob/v3.2.0/core/lib/generators/solidus/install/install_generator.rb), where agents named changes that lead to the same result.

## What this means for Loom

- **Agents read changes without a code map.** sem is now optional. See [tools](tools.md).
- **Doubts stay in the answer**, as the [impact skill](../loom/plugin/skills/impact/SKILL.md) already demands.
- **For a change that matters, let a second agent read it**, and put both lists together. The [impact skill](../loom/plugin/skills/impact/SKILL.md) says when and how. The step was tried on one change, c2cd061: the second reader turned two answers from "not affected" to "affected", and one from "affected" to "cannot tell". The change was then run before and after, with and without the old promotions package. That confirmed the wrong totals and the reason for the "cannot tell". But the two answers that became "affected" were wrong: that package works the total out twice when an item is removed, which corrects it, and both readers had overlooked this. So one of the three corrections was right. How often the step helps was not measured.

## Done differently

- The sample was drawn twice. The first script gave another sample each time it ran. Nobody had read a change by then.
- A pilot with three changes of the first test came before. After it, the instructions for both tools said more clearly how to call them.
- Not only pairs that are affected were run, but all disputed ones, also those that the second judge had rejected.
- The runs were interrupted by a usage limit. Those that had not finished were started again from the beginning, with the same input.
- 8 disputed pairs were not run, because they are about the installer or a date field in the browser: [042ea36](https://github.com/solidusio/solidus/commit/042ea366f6), [7c74da3](https://github.com/solidusio/solidus/commit/7c74da3b4b), [e760610](https://github.com/solidusio/solidus/commit/e760610bba), [56d7a0f](https://github.com/solidusio/solidus/commit/56d7a0f9c5), [aaa136f](https://github.com/solidusio/solidus/commit/aaa136f111), [17647e5](https://github.com/solidusio/solidus/commit/17647e5afa), [38ea67f](https://github.com/solidusio/solidus/commit/38ea67fbec), [ea0254b](https://github.com/solidusio/solidus/commit/ea0254b13a).

## Limits

- All agents, also the judges, are the same model, Claude Opus 5.6. They can share a mistake, and may know Solidus from its training.
- An effect that nobody named is not counted. So the shares found are upper limits.
- 35 of the 54 pairs were judged by reading only.
- Each way ran once, except the one without a tool. A small advantage of a map could stay unseen.
- Agents chose when to use a tool: sem for 37 of the 72 changes, CodeGraph for 45.
- For [a52c467](https://github.com/solidusio/solidus/commit/a52c46703e) the result depends on the reading. It repairs cancelling for payment methods of extensions that lack a function. The scenario does not mention them, so it counts as not affected.
- The names of database changes contain dates, and one change is about the version number, so the time of a few changes could be guessed.

All counted runs together cost 75 USD at list prices and 1.8 hours of agents' work, much of it at the same time. The scripts and answers are not kept in this repository.

## Plan

Written on 24 December 2026, before the sample was drawn.

### Sample

72 changes to the product code of Solidus after 3.2.0, up to 23 December 2026. A script draws them by fixed rules, so nobody chooses by reading:

| Group | Rule | Changes |
| --- | --- | --: |
| Undone | A later change takes it back, or it takes back an earlier one | up to 12 |
| Wide | Its files are cited by scenarios of at least three processes. Files that more than eight processes cite do not count | 24 |
| Indirect | Its changed lines contain a callback, a state change, an event, or a setting | 24 |
| Other | Any other change | the rest |

- A change belongs to the first group that fits.
- Wide and indirect changes are spread evenly over promotions, taxes, stock, payments, and everything else, as far as there are enough.
- Left out: the 108 changes of the first test, changes of more than 800 lines, and the new promotions and administration, which 3.2.0 does not have.

### Predicting

Each agent gets 12 changes, all 114 scenarios in effect, and the code before and after each change. It does not get the description, the tests, the date, or the number of the change. It cannot use the internet. The instructions follow the [impact skill](../loom/plugin/skills/impact/SKILL.md).

| Way | The agent has |
| --- | --- |
| Alone | Reading and searching files |
| Alone, again | The same. The difference between these two is chance |
| With sem | Also sem |
| With CodeGraph | Also CodeGraph |

### Judging

1. **First judge.** Another agent gets the same changes with descriptions and tests, and lists the affected scenarios. It does not know that predictions exist.
2. **Second judge.** A third agent decides every pair of change and scenario that the first judge or any prediction named. It is not told who named it.
3. **Running it.** Where the ways disagree about an affected scenario, a check is run on the code before and after the change, as far as that version can be built.

A scenario is affected if a statement is no longer true, or if its situation gets a new case. This is the rule of the first test.

### Counting

- Changes and pairs of change and scenario are counted: right, false alarm, missed.
- "Cannot tell" counts as named, and is also shown separately.
- Two ways differ only if an exact sign test on the pairs where one is right and the other wrong gives less than 0.05, and the difference is larger than between the two runs alone.
- A code map is worth using only if it finds more in this sense, or finds as much for clearly less cost.
