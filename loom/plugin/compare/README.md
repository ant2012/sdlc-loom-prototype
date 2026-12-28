# Compare statements

Runs business scenarios on two versions of a system, and says which statements in Loom come out differently. It uses no model.

The program is a part of Loom, and knows nothing about any system. What it has to know about one is in a [folder of that system](#add-a-system), and belongs to the company that runs it. The [invented company](https://github.com/ant2012/sdlc-loom-company) has one for each of its three.

## Why every system needs this

**Every company should work out a way to do this for each of its systems:** run the business scenarios before and after a change, and see which statements come out differently.

- **Reading the code is not enough.** For one tax change, agents who read it claimed effects on two scenarios. Running showed none. For another part of the same change, running showed the wrong totals: 120 instead of 110.
- **The answer is in words that the business has approved.** A product owner can decide whether "delivery is paid only for the rest" is wanted. A list of changed methods does not help them.
- **It matters more when agents write the code.** Changes come faster than people can read them.

The program is the same everywhere. The answers to these questions are not, and most of the work is in them:

| Question | Solidus | OpenLMIS | Axelor |
| --- | --- | --- | --- |
| How do two versions run? | Next to each other, built from their code | One after the other, as published | One after the other, as published |
| What does it need around it? | Only SQLite, inside the container | Six services, a database, a gateway | A database, a mail server |
| Where does the test data come from? | Invented for each case | Its demo data, new for each run | Its demo data, new for each run |
| How does a check use it? | API and staff pages | API | The calls of its screens and of its app |
| What is a version? | Any commit | A release of all services together | A release |

Test data never comes from production.

```mermaid
flowchart LR
  V["Two versions<br>of a system"] --> B["Build or start them<br>in containers"]
  C["A check for<br>each statement"] --> R
  B --> R["Run the old one twice<br>and the new one once"]
  R --> D["Leave out what already<br>differs between the old runs"]
  D --> A["For each statement:<br>same, different, or cannot tell"]
```

## Use it

It needs Docker, Git, and Node 24.6 or newer. There is nothing to install.

```sh
cd loom/plugin/compare
node main.ts ~/Projects/sdlc-loom-company/solidus/compare 90ee23276144f057d2ef126410f6790844914915 --check cancel
node main.ts ~/Projects/sdlc-loom-company/openlmis 3.19.2
```

The first compares a change of Solidus with the version just before it. The second compares a release of OpenLMIS with the one that the company runs. The first time takes some minutes, because libraries or images are downloaded. After that, the first example takes about a minute. A system that is started as a whole takes as long as starting it and running its checks three times.

| Option | Meaning |
| --- | --- |
| `--old <version>` | Compare with this version. Otherwise it is the one just before, or the one that the company runs |
| `--check <text>` | Only checks with this in their file name |
| `--words <address>` | Show what the statements say, and which statements of the same scenarios have no check. Takes a Loom that runs, such as `http://localhost:4100`, or `data/scenarios.json` of a copy |
| `--json <file>` | Also write the result as JSON |
| `--logs <folder>` | Where to keep everything the runs printed |
| `--jobs <number>` | How many runs at once, if versions are built from their code |

It ends with 0 if every statement has an answer, also if some are different: whether a difference is wanted is for people to decide. It ends with 1 if it cannot tell for some or a check broke off, and with 2 if it could not run.

## The answers

| Answer | When |
| --- | --- |
| Different | At least one case came out differently |
| Same | All cases ran in all three runs, and nothing differs |
| Cannot tell | Nothing differs, but a case is missing in one of the runs, or everything it saw changes by itself |

"Same" is only as good as the cases. A check that never touches the changed code also says "same".

**Much slower** is a list of its own, and never changes an answer. A case is on it if the new version took at least twice as long as the slower of the two old runs, and at least three seconds more. The program takes the time between the lines that a check prints. So a check has to print each line at once, and the time includes getting the case ready.

For OpenLMIS 3.18.0 and 3.19.2, it listed the four cases with a request for 1,003 products, one of them with 17 seconds before and 638 after. The answers of all four are the same, so without the times nobody would have noticed. No other case of the 84 statements was listed.

## Add a check

The [prove skill](../skills/prove/SKILL.md) lets an agent write the checks, run this program, and record the evidence in Loom.

A check is any program that prints one line for each case. Everything else it prints is ignored.

```
CHECK {"statement": "SC-143 V6", "case": "One of three pieces is cancelled", "saw": {"delivery_cost": "20.0"}}
```

- `statement` is the scenario and the statement in it, such as `SC-143 V6` or `SC-143 outcome`.
- `case` is unique for the statement.
- `saw` holds what a person could notice, such as amounts, states, and lines of an email. It can also be a single text.
- `holds` is optional. It is true if the check found what the statement says. If that changes between the versions, it counts as a difference.
- `"control": true` marks a case that should stay the same. If it differs, look at the check first.
- Go through the pages or the API, not through classes. Those change between versions.
- Use invented data only. For a system that is built from its code, checks have no network.

## Add a system

Each system has a folder with the checks and `project.json`. There are two ways.

**Built from its code.** Any two commits, next to each other. This fits a system that runs in one container. The folder also has a `Dockerfile` for the tools that both versions need. [Example](https://github.com/ant2012/sdlc-loom-company/blob/main/solidus/compare/project.json)

| In `project.json` | Meaning |
| --- | --- |
| `repository` | Address of the Git repository, or a folder that starts with `.` or `/` |
| `prepare` | Command that gets one version ready, in the folder with its code |
| `run` | Command that runs one check. `$CHECK` is its file |
| `checks` | The files, and the statements that each is about. If one breaks off, its statements are not forgotten |
| `settings` | Variables for each way to run the checks, if there are several |
| `cache` | Folder in the container for downloaded libraries. It is kept as a Docker volume named `compare-cache-…` |
| `timeout_seconds` | For one run of one check. Otherwise 300 |

**Started as a whole.** One version after the other, each with new data. This fits a system of several services, or one that is published ready to run. The same checks also work without this program, on a system that somebody started. [Example](https://github.com/ant2012/sdlc-loom-company/blob/main/openlmis/project.json)

| In `project.json` | Meaning |
| --- | --- |
| `version` | The version that the company runs. New ones are compared with it |
| `start` | Command that starts `$VERSION` with new data, and ends when it is ready |
| `stop` | Command that removes it, with its data |
| `run` | Command that runs one check. `$CHECK` is its file |
| `checks` | The files, in the order in which they run. `statements` is optional here |
| `new_every_time` | Patterns of texts that are new in each run, such as order numbers. They are made equal before comparing |
| `timeout_seconds` | For one run of one check. Otherwise 600 |

These commands run on your computer, in the folder of the system. They get a `$COMPOSE_PROJECT_NAME` of their own, so a system that you already run is never removed. If it holds the same ports, stop it first.

In both ways, use only software that you trust.

## Tried on Solidus

Five real changes. Each ran with the legacy promotions and without them.

| Change | Different | Same |
| --- | --- | --- |
| [c2cd061](https://github.com/solidusio/solidus/commit/c2cd0616dc), taxes | SC-90 V8, SC-97, SC-133: a tax that no longer applies stays in the total, or in the email | SC-81, SC-81 V1, SC-99 V5 |
| [6c76fc5](https://github.com/solidusio/solidus/commit/6c76fc5b7f), state of a shipment | SC-143 V3: a shipment with only cancelled pieces is ready, and no longer shipped | SC-143, V1, V6 |
| [90ee232](https://github.com/solidusio/solidus/commit/90ee232761), delivery cost | SC-143 V6: if some pieces are cancelled, delivery is paid only for the rest. If all are cancelled at once, the delivery cost still stays | SC-143, V1, V3 |
| [567b66f](https://github.com/solidusio/solidus/commit/567b66f5c6), refunds | SC-107 V6: a check that has not arrived can no longer be refunded | SC-107 V12 |
| [ca6bda4](https://github.com/solidusio/solidus/commit/ca6bda431c), cancelling pieces | None | SC-143, V1, V3, V6 |

- A number without V means the outcome of the scenario.
- The last change was a false alarm in an [earlier test](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/impact-test.md). The checks run the code it changed, and nothing came out differently.
- In c2cd061, running also decided between two readings: an agent had claimed that SC-81 changes, and it does not.
- **This is no test of how much it finds.** The changes were picked, and the checks written, with the expected effect already known. In a [fair test](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/prove-test.md), checks written without knowing the changes noticed 6 of 10, with 1 false alarm.
- The checks cover 12 statements of 7 scenarios, out of the 25 about the online shop.

## Limits

- The same checks run on both versions, so a version that renames a page or an API path gives "cannot tell".
- A system that is started as a whole is compared alone. What is connected to it does not run.
- Time is only noticed if it is much longer. Versions that are built from their code run next to each other, which makes their times less exact.
- The old version runs twice. Something that changes by itself only now and then can still look like a difference.
- Building both versions is the hard part. For Solidus it took fixed versions of Rails and of one library.

## Tests

They are among [those of Loom](../../README.md), in `loom/test/compare*.test.ts`. One needs Docker.
