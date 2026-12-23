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

## The working Loom

[Run it](loom/README.md), then read:

| To understand | Read |
| --- | --- |
| How it is built, and why | [Architecture](docs/architecture.md) |
| What it knows | [Model](docs/model.md), and in detail the [database](docs/database.md) |
| How something gets agreed | [Rules](docs/rules.md) |
| What agents can do | [MCP tools](docs/mcp-tools.md) and [skills](loom/plugin/README.md) |

What was tried with it:

- A second agent [described returns and refunds](docs/ingestion.md) without seeing the scenarios here. It found nearly all of them, and more.
- Three real changes were [replayed](docs/replay.md) as proposals.
- Open-source [tools](docs/tools.md) were compared.

## Rules for a fair test

- Scenarios are drafted without reading the tests, the documentation, the changelog, or any later version. They are compared with those only afterwards.
- The agent may still know Solidus from its training, so good results here do not prove the same for private code.
- Source code of Solidus is linked, not copied.

## Using it elsewhere

This is a prototype. **It has no login:** anyone who can reach it can act as anyone, also approve. It answers only on the computer it runs on. Keep it that way, or put a login in front of it.

It is under the [MIT license](LICENSE), and so is the [concept](https://github.com/ant2012/sdlc-loom). Solidus and all libraries keep their own licenses. None of them is copied here.

## Changes

`main` changes only through pull requests that pass [CI](.github/workflows/ci.yml): types, tests, links, and diagrams. After a merge, CI does not run again for files that the pull request has tested. The speed test, `npm run test:big`, runs only by hand, because shared machines are too uneven for its time limit.
