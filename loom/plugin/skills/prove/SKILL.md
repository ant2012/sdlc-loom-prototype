---
name: prove
description: Prove what software does by running it, or what a change does by running the same check before and after it, and record the result as evidence in Loom. Use to settle doubts, confirm impact, or finish a change.
---

# Prove it by running

Goal: evidence that anyone can repeat. Reading code shows what it says. Only running shows what happens.

## One version

1. Choose the statements to prove. `list_untried` names all that were never seen on the real systems, with quantities at the top: reading the code gets those wrong most easily. Take doubtful ones first, then those about money or that cannot be undone. Then `read_scenario`.
2. Write one small check for each statement. It sets up the situation, does what the person does, and prints what they would get, as one line for each case:
   `CHECK {"statement": "SC-12 V3", "case": "paid order", "holds": true, "saw": {"total": "110.0"}}`. `holds` says whether the statement is true. A case that should stay the same also has `"control": true`.
3. Enter the way people do: through the screen's or API's own path, not an inner method. An inner method can skip a check or a rollback, and then gives a wrong answer.
4. Add a control: the same steps without the doubtful part. Only the difference between the two shows what the doubtful part causes.
5. Run it.

## Before and after a change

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

## Rules

- Use a test environment with invented data. Never production, never real customers.
- Use containers if the project has them. Ask before installing anything.
- If a check disagrees with the scenario, look for a mistake in the check first. Then record what was seen. Do not bend the check until it agrees.
- What the test environment decides, such as another database or a fake payment provider, may differ in production. Do not record that part as seen: say in `observed` what the test environment decided, or ask a question.
- Run it on the real systems. Something made for the test that answers in place of a system or module of the company is a stand-in, such as a made-up shop or an answer written by hand. It shows what you think that system does, so it does not prove the statement. To see a rare failure, put the error in between two real systems. If only a stand-in is possible, record it as one: Loom lists what still has to be seen.
- A check that prints is a run. It becomes a test once it says what must come out and fails otherwise. Do that for those worth repeating with every version.
- Keep the checks in the repository, so the evidence has something to link to. Ask the user where.

## Record

If running shows that a scenario is wrong or incomplete, correct it first with `revise_statements`: on its open proposal, or on a new one. Then record the evidence for the corrected version, because evidence belongs to one version.

First `record_module_version`, if Loom does not know the version you ran.

If the check prints `holds` for each case, let the [recording program](../../record/README.md) do it. It runs the check and records what it saw, with a link to the exact commit, so the check has to be committed and pushed. Look at it with `--dry-run` first:

```sh
node "${CLAUDE_PLUGIN_ROOT}/record/main.ts" <file of the check> --version <module>=<version> --dry-run
```

For what it leaves out, and for everything else, use `record_evidence`, with the statement, which of its proofs it is, the reference, the version, what was seen, and in `seen_with` whether it was `real` or a `stand_in`. If the statement does not say yet what proves it, say so in `new_proof`. That needs no proposal. With a stand-in, say in `observed` what stood in for what. If the scenario has several processes, products, or modules, name those you ran it in: the others are still to be proved. Record what differs as well, and say in `observed` what happened instead. If the software does something it probably should not, use `mark_as_wrong`. For a version that is only proposed, name the proposal.

If the software differs because it does what another scenario says, the two cannot both be true. Name the other one in `conflicts_with`.

Use the version name that was given to `record_module_version`. `list_points` shows which evidence has to be renewed.

If running settled a doubt about impact, update it with `assess_impact`.
