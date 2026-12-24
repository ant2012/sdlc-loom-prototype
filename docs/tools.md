# Open-source tools for Loom

Looked up and tried on 23 December 2026. sem and CodeGraph were tried again on 24 December, in the [harder impact test](hard-impact-test.md).

## Decided

| Tool | Decision | Why |
| --- | --- | --- |
| [sem](https://github.com/Ataraxy-Labs/sem) | Optional | Shows which methods changed. Fast, and in Homebrew. But agents find the affected scenarios just as well without it |
| [CodeGraph](https://github.com/colbymchenry/codegraph) | Not now | Agents with it found no more than without |
| [Graphify](https://github.com/Graphify-Labs/graphify), community version | Not now | Its calls found nothing that the method comparison alone did not find |
| [pgvector](https://github.com/pgvector/pgvector) | Not now | Word search already finds nearly everything at this size |

## Code maps and impact

For all 108 changes of the [impact test](impact-test.md): which scenarios does each way flag, compared with the 17 changes that really affected one?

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

Calls were followed two steps back, on the code just before each change. The [scripts](https://github.com/ant2012/sdlc-loom-prototype/tree/79854239aa5a7213a2a54258189fec100a788b55/probes/tool-comparison) repeat the measurement. How much a map helps an agent explore code for drafting was not measured.

This table compares the maps alone. In the [harder impact test](hard-impact-test.md), agents read 72 other changes with and without them, for the whole shop. Of 54 effects, they found 49 and 44 without a map, 46 with sem, and 42 with CodeGraph. The differences are hardly larger than between two runs of the same agent.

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

## A possible independent project

**A tool that runs business scenarios on two versions of a system, and says which statements come out differently.**

- **Input:** scenarios in plain text, a small check for each statement, and two versions of the code.
- **It does:** build both versions in containers, run the old one twice to find what changes by itself, run the new one, and compare.
- **Output:** for each statement the same, different, or did not run. For people and as JSON, so it works in a pull request.
- **What is a tool and what is not:** building, running, and comparing always work the same way, without a model. Writing the checks is work for an agent or a developer.
- **Any language:** a check only has to print what it observed. The [probes for Solidus](ingestion.md#checked-by-running) worked much like this.
- **What is new:** the tools above report methods. This reports statements that a product owner has approved.

| Risk | Answer |
| --- | --- |
| Building two versions is hard in real projects. For Solidus it took fixed library versions | Start with projects that already have a container |
| A wrong check gives a wrong answer | Show the check and its output next to every result |
| RealDiff or a larger product adds the same | Stay with business statements, and accept their results as input |
| Behavior without a check stays unseen | Say which statements have none |

The 108 changes of the impact test can serve as its benchmark, once someone else has checked the answers.
