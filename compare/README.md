# Compare statements

Runs business scenarios on two versions of a system, and says which statements of [Loom](../loom/README.md) come out differently. It uses no model.

It is set up for Solidus, the online shop of the [invented company](../company/README.md). It is not a product. What matters is the [strategy behind it](#why-every-system-needs-this).

## Why every system needs this

**Every company should work out a way to do this for each of its systems:** run the business scenarios before and after a change, and see which statements come out differently.

- **Reading the code is not enough.** For one tax change, agents who read it claimed effects on two scenarios. Running showed none. For another part of the same change, running showed the wrong totals: 120 instead of 110.
- **The answer is in words that the business has approved.** A product owner can decide whether "delivery is paid only for the rest" is wanted. A list of changed methods does not help them.
- **It matters more when agents write the code.** Changes come faster than people can read them.

The strategy is the same everywhere, but the way to do it is not. For each system, a company has to answer:

| Question | For Solidus |
| --- | --- |
| How do two versions run next to each other? | In containers, with fixed versions of some libraries |
| What does the system need around it, such as a database or other services? | Only SQLite, inside the container |
| Where does the test data come from? | Invented for each case, never from production |
| How does a check use the system? | Through the API and the staff pages |
| What changes by itself? | Found by running the old version twice |
| Which statements get a check first? | Those about money: tax, refunds, cancelled pieces |
| Who writes the checks? | An agent |

Most of the work is in these answers, not in the program that compares.

```mermaid
flowchart LR
  V["Two versions<br>of the code"] --> B["Build both<br>in containers"]
  C["A check for<br>each statement"] --> R
  B --> R["Run the old one twice<br>and the new one once"]
  R --> D["Leave out what already<br>differs between the old runs"]
  D --> A["For each statement:<br>same, different, or cannot tell"]
```

## Use it

It needs Docker, Git, and Node 24 or newer. There is nothing to install.

```sh
cd compare
node src/main.ts solidus 90ee23276144f057d2ef126410f6790844914915 --check cancel
```

This compares a change of Solidus with the version just before it. The first time takes some minutes, because the libraries are downloaded. After that it is about a minute.

| Option | Meaning |
| --- | --- |
| `--old <version>` | Compare with this version instead of the one just before |
| `--check <text>` | Only checks with this in their file name |
| `--words <address>` | Show what the statements say, and which statements of the same scenarios have no check. Takes a Loom that runs, such as `http://localhost:4100`, or `data/scenarios.json` of a copy |
| `--json <file>` | Also write the result as JSON |
| `--logs <folder>` | Where to keep everything the runs printed |
| `--jobs <number>` | How many runs at once |

It ends with 0 if every statement has an answer, also if some are different: whether a difference is wanted is for people to decide. It ends with 1 if it cannot tell for some or a check broke off, and with 2 if it could not run.

## The answers

| Answer | When |
| --- | --- |
| Different | At least one case came out differently |
| Same | All cases ran in all three runs, and nothing differs |
| Cannot tell | Nothing differs, but a case is missing in one of the runs, or everything it saw changes by itself |

"Same" is only as good as the cases. A check that never touches the changed code also says "same".

## Add a check

The [prove skill](../loom/plugin/skills/prove/SKILL.md) lets an agent write the checks, run this program, and record the evidence in Loom.

A check is any program that prints one line for each case. Everything else it prints is ignored.

```
CHECK {"statement": "SC-143 V6", "case": "One of three pieces is cancelled", "saw": {"delivery_cost": "20.0"}}
```

- `statement` is the scenario and the statement in it, such as `SC-143 V6` or `SC-143 outcome`.
- `case` is unique for the statement.
- `saw` holds what a person could notice, such as amounts, states, and lines of an email. The check does not judge it.
- `"control": true` marks a case that should stay the same. If it differs, look at the check first.
- Go through the pages or the API, not through classes. Those change between versions.
- Use invented data only. Checks have no network.

## Add a project

A project is a folder with a `Dockerfile` for the tools that both versions need, the checks, and `project.json`. [solidus](solidus/project.json) is an example.

| In `project.json` | Meaning |
| --- | --- |
| `repository` | Address of the Git repository, or a folder that starts with `.` or `/` |
| `prepare` | Command that gets one version ready, in the folder with its code |
| `run` | Command that runs one check. `$CHECK` is its file |
| `checks` | The files, and the statements that each is about. If one breaks off, its statements are not forgotten |
| `settings` | Variables for each way to run the checks, if there are several |
| `cache` | Folder in the container for downloaded libraries. It is kept as a Docker volume named `compare-cache-…` |
| `timeout_seconds` | For one run of one check. Otherwise 300 |

The commands run in containers, but `prepare` has the network. Use only repositories that you trust.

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
- The old version runs twice. Something that changes by itself only now and then can still look like a difference.
- Building both versions is the hard part. For Solidus it took fixed versions of Rails and of one library.

## Tests

```sh
npm ci --prefix ../loom   # for the type check
npm run check
npm test                  # needs Docker
```
