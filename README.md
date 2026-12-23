# SDLC Loom Prototype

Tries out the [SDLC Loom concept](https://github.com/ant2012/sdlc-loom/blob/concept-v1/docs/concept.md) on a real system.

The system is [Solidus](https://github.com/solidusio/solidus), an open-source online shop, at version 3.2.0. The first business process is [returns and refunds](scenarios/returns-and-refunds/README.md).

## What this tests

1. Can an agent draft useful scenarios from code alone?
2. Can it tell which scenarios a change affects? Changes made to Solidus after 3.2.0 are the test set.

## Results so far

| Question | Result |
| --- | --- |
| Can an agent draft useful scenarios from code alone? | Mostly yes. The tests contradicted no expected outcome, but ten variations were missed. See the [comparison](scenarios/returns-and-refunds/comparison.md). |
| Can it tell which scenarios a change affects? | Mostly yes. It found 14 of 17 affecting changes, with 6 false alarms, in a sample of 108. See the [impact test](scenarios/returns-and-refunds/impact-test.md). |

## Building Loom

A working Loom is being built to continue the test. See the [plan](docs/plan.md), the [design](docs/design.md), and [how to run it](loom/README.md).

## Rules for a fair test

- Scenarios are drafted without reading the tests, the documentation, the changelog, or any later version. They are compared with those only afterwards.
- The agent may still know Solidus from its training, so good results here do not prove the same for private code.
- Source code of Solidus is linked, not copied.
