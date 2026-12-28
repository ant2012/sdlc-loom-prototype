# Open-source tools for Loom

Looked up and tried on 23 December 2026. sem and CodeGraph were tried again on 24 December, in a [harder impact test](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/hard-impact-test.md). The tests used an earlier Loom, which described all of Solidus.

## Decided

| Tool | Decision | Why |
| --- | --- | --- |
| [sem](https://github.com/Ataraxy-Labs/sem) | Optional | Shows which methods changed. Fast, and in Homebrew. But agents find the affected scenarios just as well without it |
| [CodeGraph](https://github.com/colbymchenry/codegraph) | Not now | Agents with it found no more than without |
| [Graphify](https://github.com/Graphify-Labs/graphify), community version | Not now | Its calls found nothing that the method comparison alone did not find |
| [pgvector](https://github.com/pgvector/pgvector) | Not now | Word search already finds nearly everything at this size |

## Code maps and impact

For all 108 changes of the [impact test](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/impact-test.md): which scenarios does each way flag, compared with the 17 changes that really affected one?

| | Changes flagged | Right | False alarms | Missed | Scenarios flagged |
| --- | --- | --- | --- | --- | --- |
| A linked file was changed | 83 | 13 | 70 | 4 | 274 |
| A linked method was changed | 55 | 12 | 43 | 5 | 96 |
| The same, and what calls it: sem | 57 | 13 | 44 | 4 | 113 |
| The same, and what calls it: CodeGraph | 65 | 13 | 52 | 4 | 131 |
| The same, and what calls it: Graphify | 59 | 12 | 47 | 5 | 108 |
| **An agent reads the change** | **20** | **14** | **6** | **3** | |

- **Comparing methods instead of files helps.** It flags a third of the scenarios. It also finds fewer of the 22 that were really affected: 10 instead of 14.
- **Following the calls helps little.** Rails connects much of its code by convention, and all three tools see only part of it: 1,400 to 1,900 calls between 2,300 methods.
- **No map replaces reading the change.**
- **A map cannot show most indirect effects**, such as one order taking the machine that another one needs. So the [impact skill](../loom/plugin/skills/impact/SKILL.md) lists the ways a change can reach others, and the agent searches for them in business words.

Calls were followed two steps back, on the code just before each change. The [scripts](https://github.com/ant2012/sdlc-loom-prototype/tree/79854239aa5a7213a2a54258189fec100a788b55/probes/tool-comparison) repeat the measurement. How much a map helps an agent explore code for drafting was not measured.

This table compares the maps alone. In the [harder impact test](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/hard-impact-test.md), agents read 72 other changes with and without them, for the whole shop. Of 54 effects, they found 49 and 44 without a map, 46 with sem, and 42 with CodeGraph. The differences are hardly larger than between two runs of the same agent.

## Finding the same scenario in other words

The 15 first scenarios were used to search the 24 in Loom.

| Search | Counterpart comes first | Among the first three |
| --- | --- | --- |
| Loom's word search | 14 | 15 |
| Meaning, best of three small models | 15 | 15 |

No limit on likeness separates real overlaps from neighbors, neither by wording nor by meaning: with the best limit that raises no false alarm, at most 6 of 15 counterparts are noticed. So Loom now names the three closest scenarios for every new draft, and the agent reads them. Meaning may matter with thousands of scenarios.

## Comparing behavior before and after

[Testora](https://github.com/michaelpradel/Testora) writes tests for a change, runs them before and after, and reports what behaves differently. In the impact test this was done by hand and proved 12 of 17 effects. The method is now in the [prove skill](../loom/plugin/skills/prove/SKILL.md).

A second search found tools that do the running and comparing. None was tried. What follows is from their own pages:

| Tool | Compares | Languages | State |
| --- | --- | --- | --- |
| [RealDiff](https://github.com/issacnitin/RealDiff) | Arguments and results of every method the existing tests run | .NET, Java, Node, Go, Rust, Python | Early preview, 35 stars |
| [BeTell](https://github.com/smythi93/BeTell) | Behavior outside the lines that were changed | Python | New, no stars |
| [TwinRun](https://github.com/lakshanmuruganandam/twinrun) | Results of changed functions on generated inputs | Python | New, no stars |
| [TraceDelta](https://github.com/ArinF1/TraceDelta) | Two OpenTelemetry recordings of the same request | Any that records them | Version 1.0, no stars |

- None covers Ruby directly, so none fits Solidus as it is.
- All compare methods or calls. None says which business statement is different.

For Ruby, [AppMap](https://github.com/getappmap/appmap-ruby) records which code really runs. That could show what the code maps above cannot see: which code belongs to a scenario. Its license was not checked. [Crystalball](https://github.com/pluff/crystalball) links tests to code in a similar way, but was last changed in 2023.

## Close to Loom

- [OpenSpec](https://github.com/Fission-AI/OpenSpec) and [Spec Kit](https://github.com/github/spec-kit) guide agents from a specification to code. They serve developers of one repository, not owners across products.
- [StrictDoc](https://github.com/strictdoc-project/strictdoc), [Doorstop](https://github.com/doorstop-dev/doorstop), and [OpenFastTrace](https://github.com/itsallcode/openfasttrace) link requirements to code and tests. People maintain the links.
- [Mneme](https://github.com/MnemeHQ/mneme) and [RoBrain](https://github.com/adelinamart/robrain) keep technical decisions for agents.

## Comparing statements

None of the tools above says which business statements come out differently. So Loom has [a program](../loom/plugin/compare/README.md) that does. It gave the expected answer for five real changes of Solidus, which were picked with their effects known.

**Decided:** the program is a part of Loom, because it answers a question about statements. How to start a system in two versions, and the checks, belong to the company: they are most of the work, and different for each system. [The invented company](https://github.com/ant2012/sdlc-loom-company) has them for all three of its systems. Before, the program was seen as a tool for Solidus, and lay with the company.

**Every company should [work this out](../loom/plugin/compare/README.md#why-every-system-needs-this) for each of its systems.**
