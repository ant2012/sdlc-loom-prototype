# SDLC Loom Prototype

Tries out the [SDLC Loom concept](https://github.com/ant2012/sdlc-loom/blob/main/docs/concept.md) on an invented company with real systems.

The company makes supplies for giving injections, and sells them to clinics and in an online shop. It runs three independent systems, all of them open source: OpenLMIS for the clinics, Axelor for production, and Solidus for the online shop. [The company](https://github.com/ant2012/sdlc-loom-company) has a repository of its own, with its connectors and the checks of its systems. Here is only Loom.

## What this tests

1. Can an agent describe the work of a company from the code of its systems?
2. Can departments use this to agree on a change that crosses systems?
3. Can an agent then build what was agreed, and prove it?

## Results

| Question | Result |
| --- | --- |
| Can an agent describe the work of a company? | Yes. Loom holds 57 scenarios in 11 processes, and some [examples](https://github.com/ant2012/sdlc-loom-company/blob/main/README.md#examples) of everything else it can hold. Faults that the agent claimed in OpenLMIS and Axelor were tried on the running systems: 24 of 31, and all 24 are real. |
| Can departments agree on a change in Loom? | The rules work. A connection between the three systems was proposed, and Loom named the six people who had to approve. They are invented, so this does not show that real people would agree. |
| Can an agent build and prove it? | Yes. Three small [connectors](https://github.com/ant2012/sdlc-loom-company/blob/main/connect/README.md) with Kafka between them do what was agreed. Every statement was seen on the running systems or in an automatic test. |

## The working Loom

[Run it](loom/README.md), then read:

| To understand | Read |
| --- | --- |
| The company, its products and systems | [Company](https://github.com/ant2012/sdlc-loom-company) |
| What the company showed about Loom | [Results](docs/results.md) |
| How Loom is built, and why | [Architecture](docs/architecture.md) |
| What it knows | [Model](docs/model.md), and in detail the [database](docs/database.md). Both follow the [data model of the concept](https://github.com/ant2012/sdlc-loom/blob/main/docs/model.md) |
| How something gets agreed | [Rules](docs/rules.md) |
| What agents can do | [MCP tools](docs/mcp-tools.md) and [skills](loom/plugin/README.md) |
| Which open-source tools were looked at | [Tools](docs/tools.md) |
| How to see what a new version changes | [Compare statements](https://github.com/ant2012/sdlc-loom-company/blob/main/compare/README.md). **Every company should [work out a way to do this](https://github.com/ant2012/sdlc-loom-company/blob/main/compare/README.md#why-every-system-needs-this) for each of its systems** |

## Rules for a fair test

- Scenarios are drafted without reading the tests, the documentation, the changelog, or any later version.
- The agent may still know the systems from its training, so good results here do not prove the same for private code.
- The source code of the systems is linked, not copied.

## Using it elsewhere

This is a prototype. **It has no login:** anyone who can reach it can act as anyone, also approve. It answers only on the computer it runs on. Keep it that way, or put a login in front of it.

It is under the [MIT license](LICENSE), and so is the [concept](https://github.com/ant2012/sdlc-loom). Solidus, OpenLMIS, Axelor, and all libraries keep their own licenses. None of them is copied here.

## Changes

`main` changes only through pull requests that pass [CI](.github/workflows/ci.yml): types, tests, links, and diagrams. After a merge, CI does not run again for files that the pull request has tested. The speed test, `npm run test:big`, runs only by hand, because shared machines are too uneven for its time limit.

The prototype first described only the online shop, with everything Solidus can do. Its reports are in the [history](https://github.com/ant2012/sdlc-loom-prototype/tree/2e026184b770cf0a6d671085626d833a6d931091/docs).
