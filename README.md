# SDLC Loom Prototype

Tries out the [SDLC Loom concept](https://github.com/ant2012/sdlc-loom/blob/main/docs/concept.md) on a real system.

The system is [Solidus](https://github.com/solidusio/solidus), an open-source online shop, at version 3.2.0. An agent described all 28 of its business processes from the code.

## What this tests

1. Can an agent draft useful scenarios from code alone?
2. Can it tell which scenarios a change affects? Changes made to Solidus after 3.2.0 are the test set.

## Results so far

| Question | Result |
| --- | --- |
| Can an agent draft useful scenarios from code alone? | Mostly yes. It described the whole shop in 101 scenarios. Of 24 serious faults it claimed, 22 were confirmed by running the software. A wide look misses details that a narrow one finds. See [ingestion](docs/ingestion.md). |
| Can it tell which scenarios a change affects? | Mostly yes. It found 14 of 17 affecting changes, with 6 false alarms, in a sample of 108. See the [impact test](docs/impact-test.md). In a [harder test](docs/hard-impact-test.md) for the whole shop, two runs found 28 and 26 of 29, with 5 and 4 false alarms. |

## The working Loom

[Run it](loom/README.md), then read:

| To understand | Read |
| --- | --- |
| How it is built, and why | [Architecture](docs/architecture.md) |
| What it knows | [Model](docs/model.md), and in detail the [database](docs/database.md). Both follow the [data model of the concept](https://github.com/ant2012/sdlc-loom/blob/main/docs/model.md) |
| How something gets agreed | [Rules](docs/rules.md) |
| What agents can do | [MCP tools](docs/mcp-tools.md) and [skills](loom/plugin/README.md) |

What was tried with it:

- An agent [described all of Solidus](docs/ingestion.md), and the result was compared with two earlier drafts.
- All scenarios were [brought into effect](docs/ingestion.md#in-effect-with-changes-on-the-way), and 64 later changes of Solidus wait as proposals. The approvals are invented.
- 34 needs and 17 tickets were [read in](docs/ingestion.md#needs-and-tickets) from the public issues of Solidus.
- Three real changes were [replayed](docs/replay.md) as proposals.
- Open-source [tools](docs/tools.md) were compared.
- The scenarios were [run on two versions](compare/README.md) of Solidus, for five changes, to see which statements come out differently. In a [fair test](docs/prove-test.md), checks written beforehand noticed 6 of 10 changes. **Every company should [work out a way to do this](compare/README.md#why-every-system-needs-this) for each of its systems.**
- An [invented company](company/README.md) with three independent systems was described, two of them in Java. A connection between them, with Kafka, was agreed in Loom, then built and checked on the running systems.

## Rules for a fair test

- Scenarios are drafted without reading the tests, the documentation, the changelog, or any later version. They are compared with those only afterwards.
- The agent may still know Solidus from its training, so good results here do not prove the same for private code.
- Source code of Solidus is linked, not copied.

## Using it elsewhere

This is a prototype. **It has no login:** anyone who can reach it can act as anyone, also approve. It answers only on the computer it runs on. Keep it that way, or put a login in front of it.

It is under the [MIT license](LICENSE), and so is the [concept](https://github.com/ant2012/sdlc-loom). Solidus, OpenLMIS, Axelor, and all libraries keep their own licenses. None of them is copied here.

## Changes

`main` changes only through pull requests that pass [CI](.github/workflows/ci.yml): types, tests, links, and diagrams. After a merge, CI does not run again for files that the pull request has tested. The speed test, `npm run test:big`, runs only by hand, because shared machines are too uneven for its time limit.
