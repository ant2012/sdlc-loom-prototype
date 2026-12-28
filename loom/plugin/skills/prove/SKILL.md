---
name: prove
description: Look at what software really does, in production or, in rare cases, in a testing environment, and record it as evidence in Loom. Also runs the same check before and after a change. Use to settle doubts, confirm impact, find out what a change starts from, or prove it once people have it.
---

# Prove what really happens

Goal: evidence that someone else can look at too. Reading code shows what it says. Only real use shows what happens.

## What is evidence

| Evidence | No evidence |
| --- | --- |
| What production really did: its reports, logs, and what people saw | Code that someone read. That is a source: `record_source` |
| What the real software did in a testing environment, if production cannot show it | A test in which something made up plays a system, such as a mock or an answer written by hand. It shows what its author believes |
| The trace that people's work leaves | A closed ticket, or someone saying that it works |

Loom never blocks a release and connects to nothing. You look, and tell Loom what you saw.

## In production

1. Choose the statements. `list_untried` names all that nobody has seen to happen yet, with quantities at the top: reading the code gets those wrong most easily. Take what a change will start from first, then doubtful ones, then those about money or that cannot be undone. Then `read_scenario`: each proof says what has to be seen, and where.
2. Look only. Read reports, logs, and dashboards that the user gives you access to. Never change anything in production, never cause an error there, and never act as a customer.
3. Find a case that really happened, and compare all of it with the statement: what came before, and what people got.
4. Record the behavior, never the data: no names, numbers of orders, or amounts of a real customer. Say in `reference` which report or log it was, and of what time, so that someone with access finds the same thing.

If no case has happened yet, there is no evidence yet. That is no problem: say so, and look again later.

## In a testing environment

Only if production cannot show it: a failure that is too rare or too harmful to wait for, or something nobody may see there. The proof says why, or you say it in `why_not_production`. As soon as somebody causes an error or changes data by hand to see something, it is a testing environment.

1. Write one small check for each statement. It sets up the situation, does what the person does, and prints what they would get, as one line for each case:
   `CHECK {"statement": "SC-12 V3", "case": "paid order", "holds": true, "saw": {"total": "110.0"}}`. `holds` says whether the statement is true. A case that should stay the same also has `"control": true`.
2. Run the real software of every system that takes part, with invented data. To see a rare failure, put the error in between two real systems.
3. Enter the way people do: through the screen's or API's own path, not an inner method. An inner method can skip a check or a rollback, and then gives a wrong answer.
4. Add a control: the same steps without the doubtful part. Only the difference between the two shows what the doubtful part causes.
5. Run it. What the testing environment decides, such as another database, is not what the software does. Do not record that part as seen.

Use containers if the project has them. Ask before installing anything. Keep the checks in the repository, so the evidence has something to link to. Ask the user where.

## Before and after a change

This finds effects before a release. It is for the team, and is no evidence in Loom.

1. Look for checks from earlier changes: a folder with a `project.json` that lists them. Use those that fit, and add to them.
2. Write the missing checks from the scenarios, not from the change. Include some statements that should stay the same.
3. Then read the change, and add the cases it raises. Checks written without it [miss these most](https://github.com/ant2012/sdlc-loom-prototype/blob/2e026184b770cf0a6d671085626d833a6d931091/docs/prove-test.md):
   - **Settings** that the change brings or reads: run the case with each value that matters, also if it is off by default.
   - **Rights:** the same steps by someone who may do less.
   - **What happened before:** the same steps after another scenario, such as moving pieces of a shipment that was cancelled.
4. Let the [comparison program](../../compare/README.md) of this plugin do the running. It needs a folder with a `project.json` for the system. If there is none, [add one](../../compare/README.md#add-a-system) with the user: how two versions run is different for each system. It runs the old version twice to leave out what changes by itself, and compares:

   ```sh
   node "${CLAUDE_PLUGIN_ROOT}/compare/main.ts" <folder with project.json> <new version> --words http://127.0.0.1:4100 --json <file>
   ```

   A system is either built from its code, for any two commits, or started as a whole in one release after the other. `--old` says what to compare with. `--words` is the address where people open Loom.
5. Read what the checks saw, not only the answer. For "same", make sure that the check reaches the changed code. If the program says that a check broke off, cases are missing: repair the check or say so.

If the program cannot be used, do the same by hand: two separate copies of the code, never switching versions in the user's folder, the old one run twice, the new one once.

| Old and new | Means |
| --- | --- |
| Different | The change affects this statement |
| The same | No effect in this case. It does not prove that there is none anywhere |
| A check does not run | Cannot tell. Never count it as the same |

## Record

If what you see disagrees with the scenario, look for a mistake in your check first. Then record what was seen. Do not bend the check until it agrees. If the description is wrong, correct it with `revise_statements`: on its open proposal, or on a new one. If the software does something it probably should not, use `mark_as_wrong`.

First `record_module_version`, if Loom does not know the version you saw. Use the same name in `seen_on`.

If a check prints `holds` for each case, let the [recording program](../../record/README.md) do it. It runs the check and records what it saw, with a link to the exact commit, so the check has to be committed and pushed. Say where it ran, and look at it with `--dry-run` first:

```sh
node "${CLAUDE_PLUGIN_ROOT}/record/main.ts" <file of the check> --version <module>=<version> --testing-environment "<why not production>" --dry-run
```

For what it leaves out, and for everything else, use `record_evidence`: the statement, which of its proofs it is, the reference, the version, what was seen, and in `comes_from` where. If it was not seen just now, say when in `seen_at`. If the scenario has several processes, products, or modules, name those you saw it in: the others are still to be seen. Record what differs as well, and say in `observed` what happened instead. For a version that is only proposed, name the proposal.

A statement without a proof takes no evidence. Propose the proof first, with `revise_statements`.

If the software differs because it does what another scenario says, the two cannot both be true. Name the other one in `conflicts_with`.

If this settled a doubt about impact, update it with `assess_impact`.
